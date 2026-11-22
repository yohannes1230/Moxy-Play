import crypto from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { referralTokens } from '../db/schema.js';

export interface GeneratedReferralToken {
  readonly token: string;
  readonly tokenHash: string;
}

export interface ReferralTokenRecord {
  readonly id: string;
  readonly telegramUserId: number;
  readonly tokenHash: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export interface IReferralTokenRepository {
  createToken(
    telegramUserId: number,
    expiresInSeconds?: number
  ): Promise<{ token: string; tokenHash: string; expiresAt: Date }>;
  lookupToken(token: string): Promise<ReferralTokenRecord | null>;
  close?(): Promise<void>;
}

/**
 * Generates an opaque, cryptographically secure referral token.
 * Uses 32 bytes of secure entropy (256-bit random).
 * Contains ZERO user identifiers and cannot be reversibly decoded.
 */
export function generateReferralToken(): GeneratedReferralToken {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashReferralToken(token);
  return { token, tokenHash };
}

/**
 * Computes the SHA-256 hash of a referral token for secure persistence/lookup.
 */
export function hashReferralToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * PostgreSQL-backed referral token repository.
 * Persists token hash and telegram user id mapping in `referral_tokens` table.
 * Plaintext token is NEVER saved to the database.
 * Mandatory expiration timestamp is enforced on every token record.
 */
export class PostgresReferralTokenRepository implements IReferralTokenRepository {
  private readonly client: postgres.Sql;
  private readonly db: ReturnType<typeof drizzle>;
  private readonly ownsClient: boolean;

  constructor(connectionUrlOrClient?: string | postgres.Sql) {
    if (
      typeof connectionUrlOrClient === 'function' ||
      (typeof connectionUrlOrClient === 'object' && connectionUrlOrClient !== null)
    ) {
      this.client = connectionUrlOrClient as postgres.Sql;
      this.ownsClient = false;
    } else {
      const url =
        connectionUrlOrClient ||
        process.env.DATABASE_URL ||
        'postgresql://moxy:moxy_dev_password@localhost:5432/moxy_play_dev';
      this.client = postgres(url, { max: 2, connect_timeout: 5 });
      this.ownsClient = true;
    }
    this.db = drizzle(this.client);
  }

  public async createToken(
    telegramUserId: number,
    expiresInSeconds = 30 * 24 * 3600 // default 30 days
  ): Promise<{ token: string; tokenHash: string; expiresAt: Date }> {
    const { token, tokenHash } = generateReferralToken();
    const duration =
      typeof expiresInSeconds === 'number' && Number.isFinite(expiresInSeconds)
        ? expiresInSeconds
        : 30 * 24 * 3600;
    const expiresAt = new Date(Date.now() + duration * 1000);

    await this.db.insert(referralTokens).values({
      telegramUserId,
      tokenHash,
      expiresAt,
    });

    // Plaintext token returned ONLY to caller for link construction, never stored
    return { token, tokenHash, expiresAt };
  }

  public async lookupToken(token: string): Promise<ReferralTokenRecord | null> {
    const tokenHash = hashReferralToken(token);
    const rows = await this.db
      .select()
      .from(referralTokens)
      .where(eq(referralTokens.tokenHash, tokenHash))
      .limit(1);

    if (rows.length === 0) {
      return null;
    }

    const record = rows[0];
    if (!record) {
      return null;
    }

    // Mandatory expiration check: Reject tokens without expiration or expired tokens
    if (!record.expiresAt || record.expiresAt.getTime() <= Date.now()) {
      return null;
    }

    return {
      id: record.id,
      telegramUserId: record.telegramUserId,
      tokenHash: record.tokenHash,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    };
  }

  public async close(): Promise<void> {
    if (this.ownsClient) {
      await this.client.end({ timeout: 2 });
    }
  }
}

/**
 * In-memory referral token repository for isolated unit tests and offline development.
 */
export class InMemoryReferralTokenRepository implements IReferralTokenRepository {
  private readonly records = new Map<string, ReferralTokenRecord>();

  public async createToken(
    telegramUserId: number,
    expiresInSeconds = 30 * 24 * 3600
  ): Promise<{ token: string; tokenHash: string; expiresAt: Date }> {
    const { token, tokenHash } = generateReferralToken();
    const duration =
      typeof expiresInSeconds === 'number' && Number.isFinite(expiresInSeconds)
        ? expiresInSeconds
        : 30 * 24 * 3600;
    const expiresAt = new Date(Date.now() + duration * 1000);

    const record: ReferralTokenRecord = {
      id: crypto.randomUUID(),
      telegramUserId,
      tokenHash,
      createdAt: new Date(),
      expiresAt,
    };
    this.records.set(tokenHash, record);
    return { token, tokenHash, expiresAt };
  }

  public async lookupToken(token: string): Promise<ReferralTokenRecord | null> {
    const tokenHash = hashReferralToken(token);
    const record = this.records.get(tokenHash);
    if (!record) return null;
    if (!record.expiresAt || record.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    return record;
  }

  public clear(): void {
    this.records.clear();
  }
}

export const defaultReferralTokenRepository = new InMemoryReferralTokenRepository();

/**
 * Legacy in-memory referral token store preserved for backwards compatibility.
 * @deprecated Use IReferralTokenRepository implementations instead.
 */
export class ReferralTokenStore {
  private readonly store = new Map<string, { telegramUserId: number; createdAt: Date }>();

  public save(telegramUserId: number, tokenHash: string): void {
    this.store.set(tokenHash, { telegramUserId, createdAt: new Date() });
  }

  public lookup(token: string): { telegramUserId: number; createdAt: Date } | null {
    const hash = hashReferralToken(token);
    return this.store.get(hash) ?? null;
  }

  public clear(): void {
    this.store.clear();
  }
}

export const defaultReferralTokenStore = new ReferralTokenStore();
