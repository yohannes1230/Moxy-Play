import crypto from 'node:crypto';
import postgres from 'postgres';

export const REFRESH_GRACE_WINDOW_MS = 30_000;
export const MAX_ACTIVE_TOKEN_FAMILIES_PER_USER = 5;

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
  purgeExpiredAndRevokedSessions(olderThanDays?: number): Promise<number>;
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

    return await this.client.begin(async (tx) => {
      // Cap active token families per user at MAX_ACTIVE_TOKEN_FAMILIES_PER_USER
      const activeFamilies = await tx`
        SELECT token_family, MIN(created_at) AS oldest_at
        FROM auth_sessions
        WHERE user_id = ${params.userId}
          AND revoked_at IS NULL
          AND expires_at > NOW()
        GROUP BY token_family
        ORDER BY oldest_at ASC;
      `;

      const overflow = activeFamilies.length - (MAX_ACTIVE_TOKEN_FAMILIES_PER_USER - 1);
      if (overflow > 0) {
        const toRevoke = activeFamilies.slice(0, overflow).map((r) => String(r.token_family));
        for (const fam of toRevoke) {
          await tx`
            UPDATE auth_sessions
            SET revoked_at = COALESCE(revoked_at, NOW())
            WHERE token_family = ${fam};
          `;
        }
      }

      const expiresAtIso = expiresAt.toISOString();
      const [row] = await tx`
        INSERT INTO auth_sessions (user_id, token_family, refresh_token_hash, expires_at)
        VALUES (${params.userId}, ${tokenFamily}, ${refreshTokenHash}, ${expiresAtIso})
        RETURNING *;
      `;

      return {
        session: this.mapRow(row!),
        refreshToken,
      };
    });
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

      if (existing.replacedBySessionId) {
        // Check 30-second lost-response grace window: only allow if rotated <30s ago AND successor unused
        const rotatedAgeMs = existing.revokedAt
          ? Date.now() - existing.revokedAt.getTime()
          : Number.POSITIVE_INFINITY;
        const succRows = await tx`
          SELECT * FROM auth_sessions
          WHERE id = ${existing.replacedBySessionId}
          FOR UPDATE;
        `;
        const succ = succRows[0] ? this.mapRow(succRows[0]) : null;
        const successorUnused = Boolean(
          succ &&
          !succ.replacedBySessionId &&
          !succ.revokedAt &&
          succ.expiresAt.getTime() > Date.now()
        );

        if (rotatedAgeMs <= REFRESH_GRACE_WINDOW_MS && successorUnused && succ) {
          const newRefreshToken = generateRefreshToken();
          const newHash = hashRefreshToken(newRefreshToken);
          const newExpiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

          const [inserted] = await tx`
            INSERT INTO auth_sessions (user_id, token_family, refresh_token_hash, expires_at)
            VALUES (${existing.userId}, ${existing.tokenFamily}, ${newHash}, ${newExpiresAt})
            RETURNING *;
          `;

          await tx`
            UPDATE auth_sessions
            SET revoked_at = NOW()
            WHERE id = ${succ.id};
          `;

          await tx`
            UPDATE auth_sessions
            SET replaced_by_session_id = ${inserted!.id}
            WHERE id = ${existing.id};
          `;

          return {
            success: true,
            session: this.mapRow(inserted!),
            newRefreshToken,
            userId: existing.userId,
          };
        }

        // Replay outside grace window or after successor used -> revoke entire token family
        await tx`
          UPDATE auth_sessions
          SET revoked_at = COALESCE(revoked_at, NOW())
          WHERE token_family = ${existing.tokenFamily};
        `;
        return {
          success: false,
          replayDetected: true,
          errorCode: 'TOKEN_REUSED' as const,
        };
      }

      if (existing.revokedAt) {
        await tx`
          UPDATE auth_sessions
          SET revoked_at = COALESCE(revoked_at, NOW())
          WHERE token_family = ${existing.tokenFamily};
        `;
        return {
          success: false,
          replayDetected: false,
          errorCode: 'SESSION_REVOKED' as const,
        };
      }

      if (existing.expiresAt.getTime() <= Date.now()) {
        return { success: false, errorCode: 'SESSION_EXPIRED' as const };
      }

      const newRefreshToken = generateRefreshToken();
      const newHash = hashRefreshToken(newRefreshToken);
      const newExpiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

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

  public async purgeExpiredAndRevokedSessions(olderThanDays = 7): Promise<number> {
    const cutoffIso = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();
    const deleted = await this.client`
      DELETE FROM auth_sessions
      WHERE expires_at < ${cutoffIso}
         OR (revoked_at IS NOT NULL AND revoked_at < ${cutoffIso})
      RETURNING id;
    `;
    return deleted.length;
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
    const nowMs = Date.now();
    // Enforce max 5 active families per user
    const activeByFamily = new Map<string, number>();
    for (const s of this.sessions.values()) {
      if (s.userId === params.userId && !s.revokedAt && s.expiresAt.getTime() > nowMs) {
        const existingOldest = activeByFamily.get(s.tokenFamily);
        const createdMs = s.createdAt.getTime();
        if (existingOldest === undefined || createdMs < existingOldest) {
          activeByFamily.set(s.tokenFamily, createdMs);
        }
      }
    }

    if (activeByFamily.size >= MAX_ACTIVE_TOKEN_FAMILIES_PER_USER) {
      const sorted = [...activeByFamily.entries()].sort((a, b) => a[1] - b[1]);
      const toRevokeCount = activeByFamily.size - (MAX_ACTIVE_TOKEN_FAMILIES_PER_USER - 1);
      for (let i = 0; i < toRevokeCount; i++) {
        const fam = sorted[i]![0];
        for (const s of this.sessions.values()) {
          if (s.tokenFamily === fam && !s.revokedAt) {
            s.revokedAt = new Date();
          }
        }
      }
    }

    const ttlSeconds = params.ttlSeconds ?? 7 * 24 * 60 * 60;
    const refreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const id = crypto.randomUUID();
    const session: AuthSessionRecord = {
      id,
      userId: params.userId,
      tokenFamily: crypto.randomUUID(),
      refreshTokenHash,
      expiresAt: new Date(nowMs + ttlSeconds * 1000),
      revokedAt: null,
      replacedBySessionId: null,
      createdAt: new Date(nowMs),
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

    if (existing.replacedBySessionId) {
      const rotatedAgeMs = existing.revokedAt
        ? Date.now() - existing.revokedAt.getTime()
        : Number.POSITIVE_INFINITY;
      const succ = this.sessions.get(existing.replacedBySessionId);
      const successorUnused = Boolean(
        succ &&
        !succ.replacedBySessionId &&
        !succ.revokedAt &&
        succ.expiresAt.getTime() > Date.now()
      );

      if (rotatedAgeMs <= REFRESH_GRACE_WINDOW_MS && successorUnused && succ) {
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
        succ.revokedAt = new Date();
        existing.replacedBySessionId = newId;
        this.sessions.set(newId, nextSession);
        this.byHash.set(newHash, newId);
        return {
          success: true,
          session: nextSession,
          newRefreshToken,
          userId: existing.userId,
        };
      }

      for (const s of this.sessions.values()) {
        if (s.tokenFamily === existing.tokenFamily && !s.revokedAt) {
          s.revokedAt = new Date();
        }
      }
      return {
        success: false,
        replayDetected: true,
        errorCode: 'TOKEN_REUSED',
      };
    }

    if (existing.revokedAt) {
      for (const s of this.sessions.values()) {
        if (s.tokenFamily === existing.tokenFamily && !s.revokedAt) {
          s.revokedAt = new Date();
        }
      }
      return {
        success: false,
        replayDetected: false,
        errorCode: 'SESSION_REVOKED',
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

  public async purgeExpiredAndRevokedSessions(olderThanDays = 7): Promise<number> {
    const cutoff = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
    let deleted = 0;
    for (const [id, s] of this.sessions.entries()) {
      if (
        s.expiresAt.getTime() < cutoff ||
        (s.revokedAt !== null && s.revokedAt.getTime() < cutoff)
      ) {
        this.sessions.delete(id);
        this.byHash.delete(s.refreshTokenHash);
        deleted++;
      }
    }
    return deleted;
  }
}
