import { describe, expect, it } from 'vitest';
import {
  generateReferralToken,
  hashReferralToken,
  ReferralTokenStore,
  InMemoryReferralTokenRepository,
} from './tokens.js';

describe('Referral Tokens Security & Management', () => {
  it('generates opaque, cryptographically secure 32-byte tokens', () => {
    const { token, tokenHash } = generateReferralToken();

    expect(typeof token).toBe('string');
    // 32 bytes in base64url is 43 characters
    expect(token.length).toBe(43);
    // Base64url character set: A-Z, a-z, 0-9, -, _
    expect(/^[A-Za-z0-9_-]+$/.test(token)).toBe(true);

    // Verify hash is a 64-character hex string (SHA-256)
    expect(tokenHash).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(tokenHash)).toBe(true);
    expect(hashReferralToken(token)).toBe(tokenHash);
  });

  it('generates unique tokens across calls with high entropy', () => {
    const tokens = new Set<string>();
    const hashes = new Set<string>();

    for (let i = 0; i < 50; i++) {
      const { token, tokenHash } = generateReferralToken();
      tokens.add(token);
      hashes.add(tokenHash);
    }

    expect(tokens.size).toBe(50);
    expect(hashes.size).toBe(50);
  });

  it('contains zero user identifiers and cannot be reversibly decoded into a user ID', () => {
    const userId = 987654321;
    const { token } = generateReferralToken();

    // Verify raw user ID is not contained in token
    expect(token).not.toContain(String(userId));

    // Decode base64url bytes and verify it does not contain the user ID string
    const decodedBuffer = Buffer.from(token, 'base64url');
    expect(decodedBuffer.length).toBe(32);
    expect(decodedBuffer.toString('utf8')).not.toContain(String(userId));
  });

  it('correctly maps and looks up tokens in ReferralTokenStore', () => {
    const store = new ReferralTokenStore();
    const userId = 123456789;
    const { token, tokenHash } = generateReferralToken();

    store.save(userId, tokenHash);

    const lookupResult = store.lookup(token);
    expect(lookupResult).not.toBeNull();
    expect(lookupResult?.telegramUserId).toBe(userId);
    expect(lookupResult?.createdAt).toBeInstanceOf(Date);

    // Non-existent token lookup
    expect(store.lookup('invalid-token-that-does-not-exist')).toBeNull();

    // Clear store
    store.clear();
    expect(store.lookup(token)).toBeNull();
  });

  it('InMemoryReferralTokenRepository handles create, lookup, and expiration', async () => {
    const repo = new InMemoryReferralTokenRepository();
    const userId = 55443322;

    // Create token with explicit duration (3600 seconds)
    const { token, tokenHash, expiresAt } = await repo.createToken(userId, 3600);
    expect(token).toBeDefined();
    expect(tokenHash).toHaveLength(64);
    expect(expiresAt).toBeInstanceOf(Date);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 3601 * 1000);

    // Create token with default duration (30 days)
    const defaultToken = await repo.createToken(userId);
    expect(defaultToken.expiresAt).toBeInstanceOf(Date);
    const thirtyDaysMs = 30 * 24 * 3600 * 1000;
    expect(defaultToken.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 3600 * 1000);
    expect(defaultToken.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + thirtyDaysMs + 5000);

    // Lookup token succeeds and matches all fields
    const record = await repo.lookupToken(token);
    expect(record).not.toBeNull();
    expect(record?.telegramUserId).toBe(userId);
    expect(record?.tokenHash).toBe(tokenHash);
    expect(record?.expiresAt).toBeInstanceOf(Date);
    expect(record?.expiresAt.getTime()).toBe(expiresAt.getTime());

    // Expired token test: expired token cannot be retrieved via lookupToken()
    const expiredResult = await repo.createToken(userId, -10); // Expired 10s ago
    const expiredRecord = await repo.lookupToken(expiredResult.token);
    expect(expiredRecord).toBeNull();

    // Unknown token returns null
    const unknownRecord = await repo.lookupToken('non-existent-token');
    expect(unknownRecord).toBeNull();
  });
});
