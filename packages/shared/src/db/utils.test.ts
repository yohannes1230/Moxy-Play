import { describe, it, expect } from 'vitest';
import { sanitizeConnectionUrl, withUpdatedAt } from './utils.js';

describe('Database and Connection Utilities', () => {
  describe('sanitizeConnectionUrl', () => {
    it('strips credentials and query parameters from PostgreSQL URLs', () => {
      const raw =
        'postgresql://moxy_user:super_secret_password_123@localhost:5433/moxy_play_test?sslmode=disable';
      const sanitized = sanitizeConnectionUrl(raw);
      expect(sanitized).toBe('postgresql://localhost:5433/moxy_play_test');
      expect(sanitized).not.toContain('super_secret_password_123');
      expect(sanitized).not.toContain('moxy_user');
      expect(sanitized).not.toContain('sslmode');
    });

    it('strips credentials from Redis URLs', () => {
      const raw = 'redis://:moxy_redis_secret_999@redis.internal.net:6379/0';
      const sanitized = sanitizeConnectionUrl(raw);
      expect(sanitized).toBe('redis://redis.internal.net:6379/0');
      expect(sanitized).not.toContain('moxy_redis_secret_999');
    });

    it('handles undefined or empty input gracefully', () => {
      expect(sanitizeConnectionUrl(undefined)).toBe('[undefined-connection-url]');
      expect(sanitizeConnectionUrl('')).toBe('[undefined-connection-url]');
    });

    it('falls back to regex redaction for malformed connection strings', () => {
      const malformed = 'custom-protocol://user:secret-token-here@custom-host:9999/test';
      const sanitized = sanitizeConnectionUrl(malformed);
      expect(sanitized).not.toContain('secret-token-here');
    });
  });

  describe('withUpdatedAt', () => {
    it('attaches current updatedAt timestamp to object', () => {
      const obj = { name: 'test-item', count: 42 };
      const enriched = withUpdatedAt(obj);
      expect(enriched.name).toBe('test-item');
      expect(enriched.count).toBe(42);
      expect(enriched.updatedAt).toBeInstanceOf(Date);
      expect(Date.now() - enriched.updatedAt.getTime()).toBeLessThan(1000);
    });
  });
});
