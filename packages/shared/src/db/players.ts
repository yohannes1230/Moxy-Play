import crypto from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { users, userConsents, userStats } from './schema.js';
import type { UserStatus } from '../types/index.js';

export interface PlayerRecord {
  id: string; // UUID
  telegramUserId: number;
  telegramUsername: string | null;
  displayName: string;
  avatarUrl: string | null;
  status: UserStatus;
  locale: string;
  createdAt: Date;
  updatedAt: Date;
  lastSeenAt: Date;
}

export interface PlayerStatsAggregate {
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface PublicPlayerProfile {
  id: string;
  displayName: string;
  telegramUsername: string | null;
  avatarUrl: string | null;
  status: UserStatus;
  createdAt: Date;
  stats: PlayerStatsAggregate;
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
  acceptTerms(id: string, policyVersion?: string): Promise<PlayerRecord | null>;
  requestDeletion(id: string, reason?: string): Promise<PlayerRecord | null>;
  getPlayerStats(id: string): Promise<PlayerStatsAggregate>;
  getPublicProfile(id: string): Promise<PublicPlayerProfile | null>;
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
    const displayName =
      [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ').trim() ||
      `Player_${telegramUser.id}`;

    const existingRows = await this.db
      .select()
      .from(users)
      .where(eq(users.telegramUserId, telegramUser.id))
      .limit(1);

    const now = new Date();

    if (existingRows.length > 0 && existingRows[0]) {
      const existing = existingRows[0];
      const updatedRows = await this.db
        .update(users)
        .set({
          lastSeenAt: now,
          telegramUsername: telegramUser.username ?? existing.telegramUsername,
          displayName: existing.displayName || displayName,
          avatarUrl: telegramUser.photo_url ?? existing.avatarUrl,
        })
        .where(eq(users.id, existing.id))
        .returning();

      const updated = updatedRows[0] || existing;
      return {
        player: {
          id: updated.id,
          telegramUserId: updated.telegramUserId,
          telegramUsername: updated.telegramUsername,
          displayName: updated.displayName,
          avatarUrl: updated.avatarUrl,
          status: updated.status as UserStatus,
          locale: updated.locale,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
          lastSeenAt: updated.lastSeenAt,
        },
        isNew: false,
      };
    }

    // Insert new player with status NEW (pending terms acceptance)
    const insertedRows = await this.db
      .insert(users)
      .values({
        telegramUserId: telegramUser.id,
        telegramUsername: telegramUser.username ?? null,
        displayName,
        avatarUrl: telegramUser.photo_url ?? null,
        status: 'NEW',
        locale: 'en',
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: users.telegramUserId,
        set: {
          lastSeenAt: now,
          telegramUsername: telegramUser.username ?? null,
        },
      })
      .returning();

    const created = insertedRows[0];
    if (!created) {
      throw new Error('Failed to bootstrap player account');
    }

    return {
      player: {
        id: created.id,
        telegramUserId: created.telegramUserId,
        telegramUsername: created.telegramUsername,
        displayName: created.displayName,
        avatarUrl: created.avatarUrl,
        status: created.status as UserStatus,
        locale: created.locale,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
        lastSeenAt: created.lastSeenAt,
      },
      isNew: true,
    };
  }

  public async findById(id: string): Promise<PlayerRecord | null> {
    const rows = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (rows.length === 0 || !rows[0]) return null;
    const u = rows[0];
    return {
      id: u.id,
      telegramUserId: u.telegramUserId,
      telegramUsername: u.telegramUsername,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      status: u.status as UserStatus,
      locale: u.locale,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      lastSeenAt: u.lastSeenAt,
    };
  }

  public async findByTelegramId(telegramUserId: number): Promise<PlayerRecord | null> {
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.telegramUserId, telegramUserId))
      .limit(1);
    if (rows.length === 0 || !rows[0]) return null;
    const u = rows[0];
    return {
      id: u.id,
      telegramUserId: u.telegramUserId,
      telegramUsername: u.telegramUsername,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      status: u.status as UserStatus,
      locale: u.locale,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      lastSeenAt: u.lastSeenAt,
    };
  }

  public async updateProfile(
    id: string,
    data: { displayName?: string; locale?: string }
  ): Promise<PlayerRecord | null> {
    const toSet: Record<string, unknown> = {};
    if (data.displayName !== undefined) toSet.displayName = data.displayName;
    if (data.locale !== undefined) toSet.locale = data.locale;

    if (Object.keys(toSet).length === 0) {
      return this.findById(id);
    }

    const rows = await this.db.update(users).set(toSet).where(eq(users.id, id)).returning();
    if (rows.length === 0 || !rows[0]) return null;
    const u = rows[0];
    return {
      id: u.id,
      telegramUserId: u.telegramUserId,
      telegramUsername: u.telegramUsername,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      status: u.status as UserStatus,
      locale: u.locale,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      lastSeenAt: u.lastSeenAt,
    };
  }

  public async acceptTerms(id: string, policyVersion = '1.0'): Promise<PlayerRecord | null> {
    const current = await this.findById(id);
    if (!current) return null;

    if (['SUSPENDED', 'DELETION_PENDING', 'DELETED'].includes(current.status)) {
      return current;
    }

    await this.db.insert(userConsents).values({
      userId: id,
      consentType: 'TERMS_OF_SERVICE',
      policyVersion,
    });

    const rows = await this.db
      .update(users)
      .set({ status: 'ACTIVE' })
      .where(eq(users.id, id))
      .returning();

    if (rows.length === 0 || !rows[0]) return null;
    const u = rows[0];
    return {
      id: u.id,
      telegramUserId: u.telegramUserId,
      telegramUsername: u.telegramUsername,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      status: u.status as UserStatus,
      locale: u.locale,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      lastSeenAt: u.lastSeenAt,
    };
  }

  public async requestDeletion(id: string): Promise<PlayerRecord | null> {
    const current = await this.findById(id);
    if (!current) return null;

    const rows = await this.db
      .update(users)
      .set({ status: 'DELETION_PENDING' })
      .where(eq(users.id, id))
      .returning();

    if (rows.length === 0 || !rows[0]) return null;
    const u = rows[0];
    return {
      id: u.id,
      telegramUserId: u.telegramUserId,
      telegramUsername: u.telegramUsername,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      status: u.status as UserStatus,
      locale: u.locale,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      lastSeenAt: u.lastSeenAt,
    };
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

  public async getPublicProfile(id: string): Promise<PublicPlayerProfile | null> {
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

  public async acceptTerms(id: string, policyVersion = '1.0'): Promise<PlayerRecord | null> {
    const current = this.players.get(id);
    if (!current) return null;

    if (['SUSPENDED', 'DELETION_PENDING', 'DELETED'].includes(current.status)) {
      return current;
    }

    this.consents.push({ userId: id, consentType: 'TERMS_OF_SERVICE', policyVersion });
    const updated: PlayerRecord = {
      ...current,
      status: 'ACTIVE',
      updatedAt: new Date(),
    };
    this.players.set(id, updated);
    return updated;
  }

  public async requestDeletion(id: string): Promise<PlayerRecord | null> {
    const current = this.players.get(id);
    if (!current) return null;

    const updated: PlayerRecord = {
      ...current,
      status: 'DELETION_PENDING',
      updatedAt: new Date(),
    };
    this.players.set(id, updated);
    return updated;
  }

  public async getPlayerStats(_id: string): Promise<PlayerStatsAggregate> {
    return { gamesPlayed: 0, wins: 0, losses: 0, draws: 0 };
  }

  public async getPublicProfile(id: string): Promise<PublicPlayerProfile | null> {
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

  public clear(): void {
    this.players.clear();
    this.telegramIdIndex.clear();
    this.consents.length = 0;
  }
}
