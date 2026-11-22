import crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { validateTelegramInitData } from './auth.js';

describe('Telegram initData Cryptographic Verification', () => {
  const testBotToken = '123456789:ABCdefGHIjklMNOpqrsTUVwxyz';

  function createValidInitData(
    userData: object | string | null,
    authDate: number | string = Math.floor(Date.now() / 1000),
    extraParams: Record<string, string> = {}
  ) {
    const params = new URLSearchParams();
    if (authDate !== null) {
      params.set('auth_date', String(authDate));
    }
    params.set('query_id', 'AAG_TEST_QUERY');

    if (userData !== null) {
      params.set('user', typeof userData === 'string' ? userData : JSON.stringify(userData));
    }

    Object.entries(extraParams).forEach(([k, v]) => {
      params.set(k, v);
    });

    const pairs: string[] = [];
    params.forEach((value, key) => {
      pairs.push(`${key}=${value}`);
    });
    pairs.sort();
    const dataCheckString = pairs.join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(testBotToken).digest();
    const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    params.set('hash', hash);
    return params.toString();
  }

  it('successfully validates authentic Telegram initData', () => {
    const user = { id: 987654321, first_name: 'Yohannes', username: 'yohannes' };
    const initData = createValidInitData(user);

    const result = validateTelegramInitData(initData, testBotToken);
    expect(result.valid).toBe(true);
    expect(result.user?.id).toBe(987654321);
    expect(result.user?.first_name).toBe('Yohannes');
    expect(result.user?.username).toBe('yohannes');
  });

  it('rejects initData signed with wrong bot token', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const initData = createValidInitData(user);

    const result = validateTelegramInitData(initData, 'wrong_token:123456');
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Hash verification failed');
  });

  it('rejects tampered initData payload', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const initData = createValidInitData(user);

    const tampered = initData.replace('987654321', '111111111');
    const result = validateTelegramInitData(tampered, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Hash verification failed');
  });

  it('rejects expired initData older than 300 seconds', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const staleAuthDate = Math.floor(Date.now() / 1000) - 600; // 10 minutes ago
    const initData = createValidInitData(user, staleAuthDate);

    const result = validateTelegramInitData(initData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('initData has expired');
  });

  it('rejects future-dated auth_date (> 30s into the future)', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const futureAuthDate = Math.floor(Date.now() / 1000) + 120; // 2 minutes in future
    const initData = createValidInitData(user, futureAuthDate);

    const result = validateTelegramInitData(initData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('auth_date is in the future');
  });

  it('rejects non-integer auth_date', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const initData = createValidInitData(user, 'not-an-integer');

    const result = validateTelegramInitData(initData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('auth_date must be an integer');
  });

  it('rejects initData with missing user parameter', () => {
    const initData = createValidInitData(null);
    const result = validateTelegramInitData(initData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Missing user in initData');
  });

  it('rejects malformed user JSON string', () => {
    const initData = createValidInitData('{broken_json');
    const result = validateTelegramInitData(initData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Malformed user JSON');
  });

  it('rejects incomplete user object missing first_name or id', () => {
    const incompleteUser = { username: 'no_first_name' }; // missing id and first_name
    const initData = createValidInitData(incompleteUser);

    const result = validateTelegramInitData(initData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Invalid or incomplete user object');
  });

  it('rejects duplicate hash parameter in initData', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const validData = createValidInitData(user);
    const duplicateData = `${validData}&hash=duplicate_hash_value`;

    const result = validateTelegramInitData(duplicateData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Duplicate hash parameter detected');
  });

  it('rejects duplicate auth_date parameter in initData', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const validData = createValidInitData(user);
    const duplicateData = `${validData}&auth_date=1700000000`;

    const result = validateTelegramInitData(duplicateData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Duplicate auth_date parameter detected');
  });

  it('rejects duplicate user parameter in initData', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const validData = createValidInitData(user);
    const duplicateData = `${validData}&user=${encodeURIComponent(JSON.stringify(user))}`;

    const result = validateTelegramInitData(duplicateData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Duplicate user parameter detected');
  });

  it('rejects duplicate query_id parameter in initData', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const validData = createValidInitData(user);
    const duplicateData = `${validData}&query_id=second_query_id`;

    const result = validateTelegramInitData(duplicateData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Duplicate query_id parameter detected');
  });

  it('rejects duplicate unknown/custom parameter in initData', () => {
    const user = { id: 987654321, first_name: 'Yohannes' };
    const validData = createValidInitData(user);
    const duplicateData = `${validData}&custom_param=val1&custom_param=val2`;

    const result = validateTelegramInitData(duplicateData, testBotToken);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Duplicate custom_param parameter detected');
  });
});

describe('Telegram Auth Fastify HTTP Endpoints', () => {
  const testBotToken = '123456789:ABCdefGHIjklMNOpqrsTUVwxyz';

  function createValidInitData(
    userData: object | string | null,
    authDate: number | string = Math.floor(Date.now() / 1000)
  ) {
    const params = new URLSearchParams();
    if (authDate !== null) {
      params.set('auth_date', String(authDate));
    }
    params.set('query_id', 'AAG_TEST_QUERY');

    if (userData !== null) {
      params.set('user', typeof userData === 'string' ? userData : JSON.stringify(userData));
    }

    const pairs: string[] = [];
    params.forEach((value, key) => {
      if (key !== 'hash') {
        pairs.push(`${key}=${value}`);
      }
    });
    pairs.sort();
    const dataCheckString = pairs.join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(testBotToken).digest();
    const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    params.set('hash', hash);
    return params.toString();
  }

  it(
    'authenticates valid Telegram initData, bootstraps user, and returns session JWT',
    { timeout: 15000 },
    async () => {
      const { buildServer } = await import('../server.js');
      const { InMemoryPlayerRepository } = await import('@moxy-play/shared');
      const playerRepo = new InMemoryPlayerRepository();

      const { app } = await buildServer({ playerRepo });
      const user = { id: 88776655, first_name: 'Bethlehem', username: 'betty' };
      const initData = createValidInitData(user);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/telegram',
        payload: { initData },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.token).toBeDefined();
      // ADR-012: Ensure raw telegramUserId is strictly absent from external auth response and JWT
      expect(body.user.telegramUserId).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain('88776655');
      expect(body.user.displayName).toBe('Bethlehem');
      expect(body.user.status).toBe('NEW');
      expect(body.isNew).toBe(true);

      // Verify JWT payload strictly omits telegramUserId
      const jwt = await import('jsonwebtoken');
      const decoded = jwt.default.decode(body.token) as Record<string, unknown>;
      expect(decoded.sub).toBe(body.user.id);
      expect(decoded.telegramUserId).toBeUndefined();

      // Verify user was persisted in repository
      const inRepo = await playerRepo.findByTelegramId(88776655);
      expect(inRepo).not.toBeNull();
      expect(inRepo?.id).toBe(body.user.id);
    }
  );

  it('rejects POST /api/v1/auth/telegram when initData is missing', async () => {
    const { buildServer } = await import('../server.js');
    const { InMemoryPlayerRepository } = await import('@moxy-play/shared');
    const playerRepo = new InMemoryPlayerRepository();

    const { app } = await buildServer({ playerRepo });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/telegram',
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('AUTH_MISSING_INIT_DATA');
  });

  it('rejects POST /api/v1/auth/telegram when initData hash is invalid', async () => {
    const { buildServer } = await import('../server.js');
    const { InMemoryPlayerRepository } = await import('@moxy-play/shared');
    const playerRepo = new InMemoryPlayerRepository();

    const { app } = await buildServer({ playerRepo });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/telegram',
      payload: { initData: 'query_id=1&user=%7B%22id%22%3A1%7D&auth_date=1000&hash=wrong_hash' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('allows dev-mock auth in development environment and rejects in non-development', async () => {
    const { buildServer } = await import('../server.js');
    const { InMemoryPlayerRepository } = await import('@moxy-play/shared');
    const playerRepo = new InMemoryPlayerRepository();

    const { app } = await buildServer({ playerRepo });

    // In NODE_ENV === 'test', dev-mock is strictly blocked (returns 404)
    const testEnvRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/dev-mock?mockUser=2',
    });
    expect(testEnvRes.statusCode).toBe(404);

    // When NODE_ENV === 'development', dev-mock succeeds
    const origNodeEnv = process.env.NODE_ENV;
    const origMockAuth = process.env.ENABLE_DEV_MOCK_AUTH;
    try {
      process.env.NODE_ENV = 'development';
      process.env.ENABLE_DEV_MOCK_AUTH = 'true';

      const devServer = await buildServer({ playerRepo });
      const devRes = await devServer.app.inject({
        method: 'POST',
        url: '/api/v1/auth/dev-mock?mockUser=2',
      });

      expect(devRes.statusCode).toBe(200);
      const body = devRes.json();
      expect(body.isDevMock).toBe(true);
      expect(body.user.displayName).toBe('Test Player 2');
      expect(body.token).toBeDefined();
    } finally {
      process.env.NODE_ENV = origNodeEnv;
      process.env.ENABLE_DEV_MOCK_AUTH = origMockAuth;
    }
  });
});
