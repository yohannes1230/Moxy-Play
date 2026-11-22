export interface PlayerPresence {
  userId: string;
  socketId: string;
  status: 'ONLINE' | 'DISCONNECTED';
  connectedAt: Date;
  disconnectedAt?: Date;
  graceExpiresAt?: Date;
}

export interface IPresenceService {
  registerConnection(userId: string, socketId: string): Promise<void>;
  registerDisconnection(
    userId: string,
    socketId: string,
    onGracePeriodExpired?: (userId: string) => void | Promise<void>
  ): Promise<void>;
  isPlayerOnline(userId: string): Promise<boolean>;
  getPlayerPresence(userId: string): Promise<PlayerPresence | null>;
  clear(): void;
}

export const GRACE_PERIOD_MS = 60000; // 60 seconds grace period for network dropouts

export class InMemoryPresenceService implements IPresenceService {
  private readonly presence = new Map<string, PlayerPresence>();
  private readonly graceTimers = new Map<string, NodeJS.Timeout>();

  public async registerConnection(userId: string, socketId: string): Promise<void> {
    // If a grace period timer is active for this player, cancel it immediately (player reconnected)
    const existingTimer = this.graceTimers.get(userId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.graceTimers.delete(userId);
    }

    const record: PlayerPresence = {
      userId,
      socketId,
      status: 'ONLINE',
      connectedAt: new Date(),
    };
    this.presence.set(userId, record);
  }

  public async registerDisconnection(
    userId: string,
    socketId: string,
    onGracePeriodExpired?: (userId: string) => void | Promise<void>
  ): Promise<void> {
    const existing = this.presence.get(userId);
    if (!existing || existing.socketId !== socketId) {
      return; // Ignore if another socket took over or record not found
    }

    const now = new Date();
    const graceExpiresAt = new Date(now.getTime() + GRACE_PERIOD_MS);

    existing.status = 'DISCONNECTED';
    existing.disconnectedAt = now;
    existing.graceExpiresAt = graceExpiresAt;

    // Start 60-second grace period timer
    const timer = setTimeout(async () => {
      this.graceTimers.delete(userId);
      const current = this.presence.get(userId);
      if (current && current.status === 'DISCONNECTED') {
        this.presence.delete(userId);
        if (onGracePeriodExpired) {
          try {
            await onGracePeriodExpired(userId);
          } catch (err) {
            console.error(`[Presence] Error in onGracePeriodExpired for user ${userId}:`, err);
          }
        }
      }
    }, GRACE_PERIOD_MS);

    this.graceTimers.set(userId, timer);
  }

  public async isPlayerOnline(userId: string): Promise<boolean> {
    const record = this.presence.get(userId);
    return record?.status === 'ONLINE';
  }

  public async getPlayerPresence(userId: string): Promise<PlayerPresence | null> {
    return this.presence.get(userId) || null;
  }

  public clear(): void {
    for (const timer of this.graceTimers.values()) {
      clearTimeout(timer);
    }
    this.graceTimers.clear();
    this.presence.clear();
  }
}
