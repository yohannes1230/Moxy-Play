export interface SessionTokens {
  token: string;
  refreshToken: string;
  expiresIn: number;
}

export interface SessionManagerOptions {
  refreshFn: (refreshToken: string) => Promise<SessionTokens>;
  reauthTelegramFn?: () => Promise<SessionTokens | null>;
  onTokenRefreshed: (token: string, expiresIn: number) => void;
  onSessionExpired: () => void;
  onReconnecting?: () => void;
}

/**
 * In-memory client session manager:
 * - Never writes tokens to localStorage or sessionStorage.
 * - Schedules proactive refresh at ~80% of expiresIn.
 * - Serializes concurrent refreshes via a single in-flight promise.
 * - Refreshes on visibilitychange / online events when approaching expiry.
 * - Falls back to fresh Telegram initData re-login, or triggers expired UI.
 */
export class SessionManager {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private expiresAtMs = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightRefresh: Promise<string | null> | null = null;
  private disposed = false;

  private readonly refreshFn: SessionManagerOptions['refreshFn'];
  private readonly reauthTelegramFn?: SessionManagerOptions['reauthTelegramFn'];
  private readonly onTokenRefreshed: SessionManagerOptions['onTokenRefreshed'];
  private readonly onSessionExpired: SessionManagerOptions['onSessionExpired'];
  private readonly onReconnecting?: SessionManagerOptions['onReconnecting'];

  private readonly handleVisibilityOrOnline = () => {
    if (this.disposed || !this.accessToken) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const remainingMs = this.expiresAtMs - Date.now();
    if (remainingMs <= 30_000) {
      void this.refreshNow();
    }
  };

  constructor(options: SessionManagerOptions) {
    this.refreshFn = options.refreshFn;
    this.reauthTelegramFn = options.reauthTelegramFn;
    this.onTokenRefreshed = options.onTokenRefreshed;
    this.onSessionExpired = options.onSessionExpired;
    this.onReconnecting = options.onReconnecting;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityOrOnline);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleVisibilityOrOnline);
    }
  }

  public setSession(tokens: SessionTokens): void {
    this.accessToken = tokens.token;
    this.refreshToken = tokens.refreshToken;
    const ttlMs = Math.max(1000, tokens.expiresIn * 1000);
    this.expiresAtMs = Date.now() + ttlMs;
    this.scheduleNextRefresh(ttlMs);
  }

  public getAccessToken(): string | null {
    return this.accessToken;
  }

  private scheduleNextRefresh(ttlMs: number): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.disposed) return;
    const delayMs = Math.max(250, Math.floor(ttlMs * 0.8));
    this.refreshTimer = setTimeout(() => {
      void this.refreshNow();
    }, delayMs);
  }

  public async refreshNow(): Promise<string | null> {
    if (this.disposed) return null;
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    const task = (async () => {
      this.onReconnecting?.();
      try {
        if (this.refreshToken) {
          const next = await this.refreshFn(this.refreshToken);
          this.setSession(next);
          this.onTokenRefreshed(next.token, next.expiresIn);
          return next.token;
        }
      } catch {
        // Fall through to Telegram initData re-auth fallback
      }

      if (this.reauthTelegramFn) {
        try {
          const reauthed = await this.reauthTelegramFn();
          if (reauthed) {
            this.setSession(reauthed);
            this.onTokenRefreshed(reauthed.token, reauthed.expiresIn);
            return reauthed.token;
          }
        } catch {
          // Re-auth also failed -> session expired
        }
      }

      this.accessToken = null;
      this.refreshToken = null;
      this.onSessionExpired();
      return null;
    })();

    this.inFlightRefresh = task;
    try {
      return await task;
    } finally {
      this.inFlightRefresh = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityOrOnline);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleVisibilityOrOnline);
    }
  }
}
