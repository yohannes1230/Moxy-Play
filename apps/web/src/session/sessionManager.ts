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
  retryDelaysMs?: readonly number[];
  jitterRatio?: number;
}

const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;
const PERMANENT_AUTH_ERROR_PATTERN =
  /\b(AUTH_SESSION_REVOKED|AUTH_REFRESH_REUSE_DETECTED|AUTH_REFRESH_EXPIRED|AUTH_INVALID_CREDENTIALS|INIT_DATA_EXPIRED|VALIDATION_ERROR|UNAUTHORIZED|FORBIDDEN)\b/;

export function isPermanentAuthError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: unknown; code?: unknown; message?: unknown };
  if (candidate.status === 401 || candidate.status === 403 || candidate.status === 400) {
    return true;
  }
  if (typeof candidate.code === 'string' && PERMANENT_AUTH_ERROR_PATTERN.test(candidate.code)) {
    return true;
  }
  if (
    typeof candidate.message === 'string' &&
    PERMANENT_AUTH_ERROR_PATTERN.test(candidate.message)
  ) {
    return true;
  }
  return false;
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
  private readonly retryDelaysMs: readonly number[];
  private readonly jitterRatio: number;
  private lastRefreshHadTransientFailure = false;

  private readonly handleVisibilityOrOnline = () => {
    if (this.disposed || !this.accessToken) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const remainingMs = this.expiresAtMs - Date.now();
    if (remainingMs <= 30_000 || this.lastRefreshHadTransientFailure) {
      void this.refreshNow();
    }
  };

  constructor(options: SessionManagerOptions) {
    this.refreshFn = options.refreshFn;
    this.reauthTelegramFn = options.reauthTelegramFn;
    this.onTokenRefreshed = options.onTokenRefreshed;
    this.onSessionExpired = options.onSessionExpired;
    this.onReconnecting = options.onReconnecting;
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.jitterRatio = options.jitterRatio ?? 0.2;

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

  private sleepWithJitter(baseMs: number): Promise<void> {
    const jitter = baseMs * this.jitterRatio * Math.random();
    const delayMs = Math.max(0, Math.round(baseMs + jitter));
    return new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  public async refreshNow(): Promise<string | null> {
    if (this.disposed) return null;
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    const task = (async () => {
      this.onReconnecting?.();
      let sawPermanentError = false;

      if (this.refreshToken) {
        const maxAttempts = 1 + this.retryDelaysMs.length;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (this.disposed) return null;
          try {
            const next = await this.refreshFn(this.refreshToken);
            this.lastRefreshHadTransientFailure = false;
            this.setSession(next);
            this.onTokenRefreshed(next.token, next.expiresIn);
            return next.token;
          } catch (err) {
            if (isPermanentAuthError(err)) {
              sawPermanentError = true;
              break;
            }
            this.lastRefreshHadTransientFailure = true;
            if (attempt < this.retryDelaysMs.length) {
              await this.sleepWithJitter(this.retryDelaysMs[attempt]!);
            }
          }
        }
      }

      if (this.reauthTelegramFn && (sawPermanentError || this.expiresAtMs <= Date.now())) {
        try {
          const reauthed = await this.reauthTelegramFn();
          if (reauthed) {
            this.lastRefreshHadTransientFailure = false;
            this.setSession(reauthed);
            this.onTokenRefreshed(reauthed.token, reauthed.expiresIn);
            return reauthed.token;
          }
        } catch (err) {
          if (isPermanentAuthError(err)) {
            sawPermanentError = true;
          }
        }
      }

      // If only transient network failures occurred and the access token is still valid,
      // preserve the session and schedule a quick retry instead of forcing re-login.
      if (!sawPermanentError && this.accessToken && this.expiresAtMs > Date.now()) {
        this.scheduleNextRefresh(Math.min(5_000, Math.max(1_000, this.expiresAtMs - Date.now())));
        return this.accessToken;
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
