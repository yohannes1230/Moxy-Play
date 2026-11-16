import crypto from 'node:crypto';

export interface GeneratedReferralToken {
  readonly token: string;
  readonly tokenHash: string;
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
 * In-memory referral token store for bot operations and test environments.
 * Maps tokenHash -> telegramUserId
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
