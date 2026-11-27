import crypto from 'node:crypto';
import postgres from 'postgres';

export interface AuthSessionRecord {
  id: string;
  userId: string;
  tokenFamily: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: string | null;
  createdAt: Date;
}

export interface RotateSessionResult {
  success: boolean;
  session?: AuthSessionRecord;
  newRefreshToken?: string;
  userId?: string;
  replayDetected?: boolean;
  errorCode?: 'INVALID_REFRESH_TOKEN' | 'TOKEN_REUSED' | 'SESSION_EXPIRED' | 'SESSION_REVOKED';
}

export interface IAuthSessionRepository {
  createSession(params: {
    userId: string;
    ttlSeconds?: number;
  }): Promise<{ session: AuthSessionRecord; refreshToken: string }>;
  rotateSession(params: {
    refreshToken: string;
    ttlSeconds?: number;
  }): Promise<RotateSessionResult>;
  revokeSessionByRefreshToken(refreshToken: string): Promise<boolean>;
  revokeAllUserSessions(userId: string): Promise<number>;
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

export class PostgresAuthSessionRepository implements IAuthSessionRepository {
  constructor(private readonly client: ReturnType<typeof postgres>) {}

  public async createSession(params: {
    userId: string;
    ttlSeconds?: number;
  }): Promise<{ session: AuthSessionRecord; refreshToken: string }> {
    const ttlSeconds = params.ttlSeconds ?? 7 * 24 * 60 * 60;
    const refreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const tokenFamily = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    const [row] = await this.client`
      INSERT INTO auth_sessions (user_id, token_family, refresh_token_hash, expires_at)
      VALUES (${params.userId}, ${tokenFamily}, ${refreshTokenHash}, ${expiresAt})
      RETURNING *;
    `;

    return {
      session: this.mapRow(row!),
      refreshToken,
    };
  }

  public async rotateSession(params: {
    refreshToken: string;
    ttlSeconds?: number;
  }): Promise<RotateSessionResult> {
    const ttlSeconds = params.ttlSeconds ?? 7 * 24 * 60 * 60;
    const tokenHash = hashRefreshToken(params.refreshToken);

    return await this.client.begin(async (tx) => {
      const rows = await tx`
        SELECT * FROM auth_sessions
        WHERE refresh_token_hash = ${tokenHash}
        FOR UPDATE;
      `;

      if (rows.length === 0 || !rows[0]) {
        return { success: false, errorCode: 'INVALID_REFRESH_TOKEN' as const };
      }

      const existing = this.mapRow(rows[0]);

      // Replay detection: if already rotated/replaced or revoked, revoke entire token family!
      if (existing.replacedBySessionId || existing.revokedAt) {
        await tx`
          UPDATE auth_sessions
          SET revoked_at = COALESCE(revoked_at, NOW())
          WHERE token_family = ${existing.tokenFamily};
        `;
        return {
          success: false,
          replayDetected: Boolean(existing.replacedBySessionId),
          errorCode: existing.replacedBySessionId
            ? ('TOKEN_REUSED' as const)
            : ('SESSION_REVOKED' as const),
        };
      }

      if (existing.expiresAt.getTime() <= Date.now()) {
        return { success: false, errorCode: 'SESSION_EXPIRED' as const };
      }

      const newRefreshToken = generateRefreshToken();
      const newHash = hashRefreshToken(newRefreshToken);
      const newExpiresAt = new Date(Date.now() + ttlSeconds * 1000);

      const [inserted] = await tx`
        INSERT INTO auth_sessions (user_id, token_family, refresh_token_hash, expires_at)
        VALUES (${existing.userId}, ${existing.tokenFamily}, ${newHash}, ${newExpiresAt})
        RETURNING *;
      `;

      await tx`
        UPDATE auth_sessions
        SET replaced_by_session_id = ${inserted!.id}, revoked_at = NOW()
        WHERE id = ${existing.id};
      `;

      return {
        success: true,
        session: this.mapRow(inserted!),
        newRefreshToken,
        userId: existing.userId,
      };
    });
  }

  public async revokeSessionByRefreshToken(refreshToken: string): Promise<boolean> {
    const tokenHash = hashRefreshToken(refreshToken);
    const rows = await this.client`
      UPDATE auth_sessions
      SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE refresh_token_hash = ${tokenHash}
      RETURNING token_family;
    `;
    if (rows.length === 0 || !rows[0]) return false;
    await this.client`
      UPDATE auth_sessions
      SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE token_family = ${rows[0].token_family};
    `;
    return true;
  }

  public async revokeAllUserSessions(userId: string): Promise<number> {
    const rows = await this.client`
      UPDATE auth_sessions
      SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE user_id = ${userId} AND revoked_at IS NULL
      RETURNING id;
    `;
    return rows.length;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private mapRow(row: any): AuthSessionRecord {
    return {
      id: row.id,
      userId: row.user_id,
      tokenFamily: row.token_family,
      refreshTokenHash: row.refresh_token_hash,
      expiresAt: new Date(row.expires_at),
      revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
      replacedBySessionId: row.replaced_by_session_id || null,
      createdAt: new Date(row.created_at),
    };
  }
}

export class InMemoryAuthSessionRepository implements IAuthSessionRepository {
  private readonly sessions = new Map<string, AuthSessionRecord>();
  private readonly byHash = new Map<string, string>();

  public async createSession(params: {
    userId: string;
    ttlSeconds?: number;
  }): Promise<{ session: AuthSessionRecord; refreshToken: string }> {
    const ttlSeconds = params.ttlSeconds ?? 7 * 24 * 60 * 60;
    const refreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const id = crypto.randomUUID();
    const session: AuthSessionRecord = {
      id,
      userId: params.userId,
      tokenFamily: crypto.randomUUID(),
      refreshTokenHash,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      revokedAt: null,
      replacedBySessionId: null,
      createdAt: new Date(),
    };
    this.sessions.set(id, session);
    this.byHash.set(refreshTokenHash, id);
    return { session, refreshToken };
  }

  public async rotateSession(params: {
    refreshToken: string;
    ttlSeconds?: number;
  }): Promise<RotateSessionResult> {
    const ttlSeconds = params.ttlSeconds ?? 7 * 24 * 60 * 60;
    const tokenHash = hashRefreshToken(params.refreshToken);
    const existingId = this.byHash.get(tokenHash);
    if (!existingId) {
      return { success: false, errorCode: 'INVALID_REFRESH_TOKEN' };
    }
    const existing = this.sessions.get(existingId);
    if (!existing) {
      return { success: false, errorCode: 'INVALID_REFRESH_TOKEN' };
    }

    if (existing.replacedBySessionId || existing.revokedAt) {
      for (const s of this.sessions.values()) {
        if (s.tokenFamily === existing.tokenFamily && !s.revokedAt) {
          s.revokedAt = new Date();
        }
      }
      return {
        success: false,
        replayDetected: Boolean(existing.replacedBySessionId),
        errorCode: existing.replacedBySessionId ? 'TOKEN_REUSED' : 'SESSION_REVOKED',
      };
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      return { success: false, errorCode: 'SESSION_EXPIRED' };
    }

    const newRefreshToken = generateRefreshToken();
    const newHash = hashRefreshToken(newRefreshToken);
    const newId = crypto.randomUUID();
    const nextSession: AuthSessionRecord = {
      id: newId,
      userId: existing.userId,
      tokenFamily: existing.tokenFamily,
      refreshTokenHash: newHash,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      revokedAt: null,
      replacedBySessionId: null,
      createdAt: new Date(),
    };
    existing.replacedBySessionId = newId;
    existing.revokedAt = new Date();
    this.sessions.set(newId, nextSession);
    this.byHash.set(newHash, newId);

    return {
      success: true,
      session: nextSession,
      newRefreshToken,
      userId: existing.userId,
    };
  }

  public async revokeSessionByRefreshToken(refreshToken: string): Promise<boolean> {
    const id = this.byHash.get(hashRefreshToken(refreshToken));
    if (!id) return false;
    const target = this.sessions.get(id);
    if (!target) return false;
    for (const s of this.sessions.values()) {
      if (s.tokenFamily === target.tokenFamily && !s.revokedAt) {
        s.revokedAt = new Date();
      }
    }
    return true;
  }

  public async revokeAllUserSessions(userId: string): Promise<number> {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.userId === userId && !s.revokedAt) {
        s.revokedAt = new Date();
        count++;
      }
    }
    return count;
  }
}
