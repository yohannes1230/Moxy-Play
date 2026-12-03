import crypto from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { userStats } from './schema.js';
import {
  type UserStatus,
  type PlayerProfileDto,
  type PublicPlayerProfileDto,
  type PlayerStatsAggregate,
  ACTIVE_TERMS_POLICY_VERSION,
} from '../types/index.js';

export { ACTIVE_TERMS_POLICY_VERSION };

export interface PlayerRecord {
  id: string; // UUID
  telegramUserId: number; // Internal only - strictly excluded from external DTOs
  telegramUsername: string | null;
  displayName: string;
  avatarUrl: string | null;
  status: UserStatus;
  locale: string;
  createdAt: Date;
  updatedAt: Date;
  lastSeenAt: Date;
  deletionRequestedAt?: Date | null;
  deletionScheduledAt?: Date | null;
  deletionReason?: string | null;
}

export function toPlayerProfileDto(
  player: PlayerRecord,
  stats?: PlayerStatsAggregate
): PlayerProfileDto {
  return {
    id: player.id,
    telegramUsername: player.telegramUsername,
    displayName: player.displayName,
    avatarUrl: player.avatarUrl,
    status: player.status,
    locale: player.locale,
    createdAt: player.createdAt,
    lastSeenAt: player.lastSeenAt,
    deletionRequestedAt: player.deletionRequestedAt ?? null,
    deletionScheduledAt: player.deletionScheduledAt ?? null,
    stats,
  };
}

export interface AcceptTermsResult {
  success: boolean;
  player?: PlayerRecord;
  error?: {
    code: string;
    message: string;
  };
}

export interface IPlayerRepository {
  bootstrapPlayer(telegramUser: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
  }): Promise<{ player: PlayerRecord; isNew: boolean }>;

  findById(id: string): Promise<PlayerRecord | null>;
  findByTelegramId(telegramUserId: number): Promise<PlayerRecord | null>;
  updateProfile(
    id: string,
    data: { displayName?: string; locale?: string }
  ): Promise<PlayerRecord | null>;
  acceptTerms(id: string, policyVersion?: string): Promise<AcceptTermsResult>;
  requestDeletion(id: string, reason?: string): Promise<PlayerRecord | null>;
  cancelDeletion(id: string): Promise<PlayerRecord | null>;
  purgeExpiredDeletionPendingUsers?(now?: Date): Promise<number>;
  getPlayerStats(id: string): Promise<PlayerStatsAggregate>;
  getPublicProfile(id: string): Promise<PublicPlayerProfileDto | null>;
  close?(): Promise<void>;
}

export class PostgresPlayerRepository implements IPlayerRepository {
  private readonly client: ReturnType<typeof postgres>;
  private readonly db: ReturnType<typeof drizzle>;
  private readonly ownsClient: boolean;

  constructor(clientOrUrl: ReturnType<typeof postgres> | string) {
    if (typeof clientOrUrl === 'string') {
      this.client = postgres(clientOrUrl, { max: 5 });
      this.ownsClient = true;
    } else {
      this.client = clientOrUrl;
      this.ownsClient = false;
    }
    this.db = drizzle(this.client);
  }

  public async bootstrapPlayer(telegramUser: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
  }): Promise<{ player: PlayerRecord; isNew: boolean }> {
    const defaultDisplayName =
      [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ').trim() ||
      `Player_${telegramUser.id}`;

    // Concurrency-safe atomic upsert:
    // 1. If user does not exist, insert with status 'NEW' and default display name.
    // 2. If user exists, conflict on telegram_user_id updates telegramUsername, avatarUrl, lastSeenAt.
    // 3. Existing custom displayName is explicitly PRESERVED on conflict.
    // 4. (xmax = 0) evaluates to true if and only if newly inserted.
    const rows = await this.client`
      INSERT INTO users (
        telegram_user_id,
        display_name,
        telegram_username,
        avatar_url,
        status,
        last_seen_at
      )
      VALUES (
        ${telegramUser.id},
        ${defaultDisplayName},
        ${telegramUser.username || null},
        ${telegramUser.photo_url || null},
        'NEW',
        NOW()
      )
      ON CONFLICT (telegram_user_id) DO UPDATE SET
        telegram_username = COALESCE(EXCLUDED.telegram_username, users.telegram_username),
        avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url),
        last_seen_at = NOW(),
        updated_at = NOW()
      RETURNING *, (xmax = 0) AS is_new;
    `;

    const row = rows[0];
    if (!row) {
      throw new Error('Failed to bootstrap player account');
    }

    return {
      player: this.mapRow(row),
      isNew: Boolean(row.is_new),
    };
  }

  public async findById(id: string): Promise<PlayerRecord | null> {
    const rows = await this.client`
      SELECT * FROM users WHERE id = ${id} LIMIT 1;
    `;
    if (rows.length === 0 || !rows[0]) return null;
    return this.mapRow(rows[0]);
  }

  public async findByTelegramId(telegramUserId: number): Promise<PlayerRecord | null> {
    const rows = await this.client`
      SELECT * FROM users WHERE telegram_user_id = ${telegramUserId} LIMIT 1;
    `;
    if (rows.length === 0 || !rows[0]) return null;
    return this.mapRow(rows[0]);
  }

  public async updateProfile(
    id: string,
    data: { displayName?: string; locale?: string }
  ): Promise<PlayerRecord | null> {
    if (data.displayName === undefined && data.locale === undefined) {
      return this.findById(id);
    }

    const rows = await this.client`
      UPDATE users
      SET
        display_name = COALESCE(${data.displayName ?? null}, display_name),
        locale = COALESCE(${data.locale ?? null}, locale),
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *;
    `;

    if (rows.length === 0 || !rows[0]) return null;
    return this.mapRow(rows[0]);
  }

  public async acceptTerms(
    id: string,
    policyVersion = ACTIVE_TERMS_POLICY_VERSION
  ): Promise<AcceptTermsResult> {
    // 1. Strict server-controlled policy version validation
    if (policyVersion !== ACTIVE_TERMS_POLICY_VERSION) {
      return {
        success: false,
        error: {
          code: 'INVALID_POLICY_VERSION',
          message: `Policy version must match active server policy ${ACTIVE_TERMS_POLICY_VERSION}`,
        },
      };
    }

    const current = await this.findById(id);
    if (!current) {
      return {
        success: false,
        error: {
          code: 'USER_NOT_FOUND',
          message: 'Player account not found',
        },
      };
    }

    // 2. Reject activation for invalid states
    if (['SUSPENDED', 'DELETION_PENDING', 'DELETED'].includes(current.status)) {
      return {
        success: false,
        error: {
          code: 'ACCOUNT_STATUS_INVALID',
          message: `Cannot activate account while in ${current.status} status`,
        },
      };
    }

    // 3. Atomic transaction: log both terms & privacy consents and activate user
    let updatedRow: Record<string, unknown> | undefined;
    await this.client.begin(async (sqlTx) => {
      await sqlTx`
        INSERT INTO user_consents (user_id, consent_type, policy_version)
        VALUES 
          (${id}, 'TERMS_OF_SERVICE', ${ACTIVE_TERMS_POLICY_VERSION}),
          (${id}, 'PRIVACY_POLICY', ${ACTIVE_TERMS_POLICY_VERSION});
      `;

      const rows = await sqlTx`
        UPDATE users
        SET status = 'ACTIVE', updated_at = NOW()
        WHERE id = ${id}
        RETURNING *;
      `;
      updatedRow = rows[0];
    });

    if (!updatedRow) {
      return {
        success: false,
        error: {
          code: 'UPDATE_FAILED',
          message: 'Failed to activate player account',
        },
      };
    }

    return {
      success: true,
      player: this.mapRow(updatedRow),
    };
  }

  public async requestDeletion(id: string, reason?: string): Promise<PlayerRecord | null> {
    const current = await this.findById(id);
    if (!current) return null;

    const scheduledDays = 30;

    const rows = await this.client`
      UPDATE users
      SET
        status = 'DELETION_PENDING',
        deletion_requested_at = NOW(),
        deletion_scheduled_at = NOW() + (${scheduledDays} * interval '1 day'),
        deletion_reason = ${reason ?? null},
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *;
    `;

    if (rows.length === 0 || !rows[0]) return null;
    return this.mapRow(rows[0]);
  }

  public async cancelDeletion(id: string): Promise<PlayerRecord | null> {
    const current = await this.findById(id);
    if (!current || current.status !== 'DELETION_PENDING') return null;

    const rows = await this.client`
      UPDATE users
      SET
        status = 'ACTIVE',
        deletion_requested_at = NULL,
        deletion_scheduled_at = NULL,
        deletion_reason = NULL,
        updated_at = NOW()
      WHERE id = ${id} AND status = 'DELETION_PENDING'
      RETURNING *;
    `;

    if (rows.length === 0 || !rows[0]) return null;
    return this.mapRow(rows[0]);
  }

  public async purgeExpiredDeletionPendingUsers(now = new Date()): Promise<number> {
    const cutoffIso = now.toISOString();
    return await this.client.begin(async (tx) => {
      const dueUsers = await tx<{ id: string }[]>`
        SELECT id
        FROM users
        WHERE status = 'DELETION_PENDING'
          AND deletion_scheduled_at IS NOT NULL
          AND deletion_scheduled_at <= ${cutoffIso}::timestamptz
        FOR UPDATE;
      `;

      if (dueUsers.length === 0) {
        return 0;
      }

      for (const u of dueUsers) {
        await tx`DELETE FROM auth_sessions WHERE user_id = ${u.id};`;
        await tx`DELETE FROM user_consents WHERE user_id = ${u.id};`;
        await tx`
          UPDATE users
          SET
            status = 'DELETED',
            display_name = 'Deleted User',
            telegram_username = NULL,
            avatar_url = NULL,
            telegram_user_id = -ABS(('x' || substr(md5(id::text), 1, 12))::bit(48)::bigint) - 1000000000000,
            deletion_reason = NULL,
            updated_at = NOW()
          WHERE id = ${u.id}
            AND status = 'DELETION_PENDING';
        `;
      }

      return dueUsers.length;
    });
  }

  public async getPlayerStats(id: string): Promise<PlayerStatsAggregate> {
    const rows = await this.db.select().from(userStats).where(eq(userStats.userId, id));
    if (rows.length === 0) {
      return { gamesPlayed: 0, wins: 0, losses: 0, draws: 0 };
    }

    return rows.reduce(
      (acc, r) => ({
        gamesPlayed: acc.gamesPlayed + r.gamesPlayed,
        wins: acc.wins + r.wins,
        losses: acc.losses + r.losses,
        draws: acc.draws + r.draws,
      }),
      { gamesPlayed: 0, wins: 0, losses: 0, draws: 0 }
    );
  }

  public async getPublicProfile(id: string): Promise<PublicPlayerProfileDto | null> {
    const player = await this.findById(id);
    if (!player || player.status === 'DELETED') return null;

    const stats = await this.getPlayerStats(id);

    return {
      id: player.id,
      displayName: player.displayName,
      telegramUsername: player.telegramUsername,
      avatarUrl: player.avatarUrl,
      status: player.status,
      createdAt: player.createdAt,
      stats,
    };
  }

  public async close(): Promise<void> {
    if (this.ownsClient) {
      await this.client.end({ timeout: 2 });
    }
  }

  private mapRow(row: Record<string, unknown>): PlayerRecord {
    return {
      id: String(row.id),
      telegramUserId: Number(row.telegram_user_id),
      telegramUsername: row.telegram_username ? String(row.telegram_username) : null,
      displayName: String(row.display_name),
      avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      status: row.status as UserStatus,
      locale: String(row.locale || 'en'),
      createdAt: new Date(String(row.created_at)),
      updatedAt: new Date(String(row.updated_at)),
      lastSeenAt: new Date(String(row.last_seen_at)),
      deletionRequestedAt: row.deletion_requested_at
        ? new Date(String(row.deletion_requested_at))
        : null,
      deletionScheduledAt: row.deletion_scheduled_at
        ? new Date(String(row.deletion_scheduled_at))
        : null,
      deletionReason: row.deletion_reason ? String(row.deletion_reason) : null,
    };
  }
}

/**
 * High-performance In-Memory Player Repository for fast, deterministic tests and offline dev mode.
 */
export class InMemoryPlayerRepository implements IPlayerRepository {
  private readonly players = new Map<string, PlayerRecord>();
  private readonly telegramIdIndex = new Map<number, string>();
  private readonly consents: Array<{ userId: string; consentType: string; policyVersion: string }> =
    [];

  public async bootstrapPlayer(telegramUser: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
  }): Promise<{ player: PlayerRecord; isNew: boolean }> {
    const existingId = this.telegramIdIndex.get(telegramUser.id);
    const now = new Date();

    if (existingId && this.players.has(existingId)) {
      const existing = this.players.get(existingId)!;
      // Preserve existing user-selected display name; update username, avatar, lastSeenAt
      const updated: PlayerRecord = {
        ...existing,
        lastSeenAt: now,
        telegramUsername: telegramUser.username ?? existing.telegramUsername,
        avatarUrl: telegramUser.photo_url ?? existing.avatarUrl,
        updatedAt: now,
      };
      this.players.set(existing.id, updated);
      return { player: updated, isNew: false };
    }

    const newId = crypto.randomUUID();
    const displayName =
      [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ').trim() ||
      `Player_${telegramUser.id}`;

    const newPlayer: PlayerRecord = {
      id: newId,
      telegramUserId: telegramUser.id,
      telegramUsername: telegramUser.username ?? null,
      displayName,
      avatarUrl: telegramUser.photo_url ?? null,
      status: 'NEW',
      locale: 'en',
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
      deletionRequestedAt: null,
      deletionScheduledAt: null,
      deletionReason: null,
    };

    this.players.set(newId, newPlayer);
    this.telegramIdIndex.set(telegramUser.id, newId);
    return { player: newPlayer, isNew: true };
  }

  public async findById(id: string): Promise<PlayerRecord | null> {
    return this.players.get(id) || null;
  }

  public async findByTelegramId(telegramUserId: number): Promise<PlayerRecord | null> {
    const id = this.telegramIdIndex.get(telegramUserId);
    if (!id) return null;
    return this.players.get(id) || null;
  }

  public async updateProfile(
    id: string,
    data: { displayName?: string; locale?: string }
  ): Promise<PlayerRecord | null> {
    const current = this.players.get(id);
    if (!current) return null;

    const updated: PlayerRecord = {
      ...current,
      displayName: data.displayName !== undefined ? data.displayName : current.displayName,
      locale: data.locale !== undefined ? data.locale : current.locale,
      updatedAt: new Date(),
    };
    this.players.set(id, updated);
    return updated;
  }

  public async acceptTerms(
    id: string,
    policyVersion = ACTIVE_TERMS_POLICY_VERSION
  ): Promise<AcceptTermsResult> {
    if (policyVersion !== ACTIVE_TERMS_POLICY_VERSION) {
      return {
        success: false,
        error: {
          code: 'INVALID_POLICY_VERSION',
          message: `Policy version must match active server policy ${ACTIVE_TERMS_POLICY_VERSION}`,
        },
      };
    }

    const current = this.players.get(id);
    if (!current) {
      return {
        success: false,
        error: { code: 'USER_NOT_FOUND', message: 'Player account not found' },
      };
    }

    if (['SUSPENDED', 'DELETION_PENDING', 'DELETED'].includes(current.status)) {
      return {
        success: false,
        error: {
          code: 'ACCOUNT_STATUS_INVALID',
          message: `Cannot activate account while in ${current.status} status`,
        },
      };
    }

    this.consents.push(
      { userId: id, consentType: 'TERMS_OF_SERVICE', policyVersion },
      { userId: id, consentType: 'PRIVACY_POLICY', policyVersion }
    );

    const updated: PlayerRecord = {
      ...current,
      status: 'ACTIVE',
      updatedAt: new Date(),
    };
    this.players.set(id, updated);
    return { success: true, player: updated };
  }

  public async requestDeletion(id: string, reason?: string): Promise<PlayerRecord | null> {
    const current = this.players.get(id);
    if (!current) return null;

    const now = new Date();
    const scheduled = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const updated: PlayerRecord = {
      ...current,
      status: 'DELETION_PENDING',
      deletionRequestedAt: now,
      deletionScheduledAt: scheduled,
      deletionReason: reason ?? null,
      updatedAt: now,
    };
    this.players.set(id, updated);
    return updated;
  }

  public async cancelDeletion(id: string): Promise<PlayerRecord | null> {
    const current = this.players.get(id);
    if (!current || current.status !== 'DELETION_PENDING') return null;

    const updated: PlayerRecord = {
      ...current,
      status: 'ACTIVE',
      deletionRequestedAt: null,
      deletionScheduledAt: null,
      deletionReason: null,
      updatedAt: new Date(),
    };
    this.players.set(id, updated);
    return updated;
  }

  public async purgeExpiredDeletionPendingUsers(now = new Date()): Promise<number> {
    const cutoffMs = now.getTime();
    let purged = 0;
    for (const [id, player] of this.players.entries()) {
      if (
        player.status === 'DELETION_PENDING' &&
        player.deletionScheduledAt &&
        player.deletionScheduledAt.getTime() <= cutoffMs
      ) {
        this.players.set(id, {
          ...player,
          status: 'DELETED',
          displayName: 'Deleted User',
          telegramUsername: null,
          avatarUrl: null,
          deletionReason: null,
          updatedAt: new Date(),
        });
        purged++;
      }
    }
    return purged;
  }

  public async getPlayerStats(_id: string): Promise<PlayerStatsAggregate> {
    return { gamesPlayed: 0, wins: 0, losses: 0, draws: 0 };
  }

  public async getPublicProfile(id: string): Promise<PublicPlayerProfileDto | null> {
    const player = this.players.get(id);
    if (!player || player.status === 'DELETED') return null;

    const stats = await this.getPlayerStats(id);
    return {
      id: player.id,
      displayName: player.displayName,
      telegramUsername: player.telegramUsername,
      avatarUrl: player.avatarUrl,
      status: player.status,
      createdAt: player.createdAt,
      stats,
    };
  }

  public getConsents(): Array<{ userId: string; consentType: string; policyVersion: string }> {
    return [...this.consents];
  }

  public clear(): void {
    this.players.clear();
    this.telegramIdIndex.clear();
    this.consents.length = 0;
  }
}
