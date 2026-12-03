import { eq, and, asc, desc, gt, inArray, or, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';
import type { ActorType } from '../types/index.js';

export interface CanonicalGameDefinition {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: 'BOARD' | 'STRATEGY' | 'QUICK' | 'PARTY';
  minPlayers: number;
  maxPlayers: number;
  rulesVersion: string;
}

export const CANONICAL_GAMES_LIST: readonly CanonicalGameDefinition[] = [
  {
    id: '10000000-0000-0000-0000-000000000001',
    slug: 'xo',
    name: 'XO (Tic-Tac-Toe)',
    description: 'Classic 3x3 Tic-Tac-Toe',
    category: 'QUICK',
    minPlayers: 2,
    maxPlayers: 2,
    rulesVersion: 'v1',
  },
  {
    id: '10000000-0000-0000-0000-000000000002',
    slug: 'ludo',
    name: 'Ludo',
    description: 'Classic Board Race Game',
    category: 'BOARD',
    minPlayers: 2,
    maxPlayers: 4,
    rulesVersion: 'standard-et-v1',
  },
  {
    id: '10000000-0000-0000-0000-000000000003',
    slug: 'chess',
    name: 'Chess',
    description: 'Standard FIDE Chess',
    category: 'STRATEGY',
    minPlayers: 2,
    maxPlayers: 2,
    rulesVersion: 'standard-fide-v1',
  },
  {
    id: '10000000-0000-0000-0000-000000000004',
    slug: 'connect-four',
    name: 'Connect Four',
    description: '7x6 Vertical Disc Drop',
    category: 'STRATEGY',
    minPlayers: 2,
    maxPlayers: 2,
    rulesVersion: 'standard-7x6-v1',
  },
  {
    id: '10000000-0000-0000-0000-000000000005',
    slug: 'rps',
    name: 'Rock Paper Scissors',
    description: 'Dual-blind simultaneous moves',
    category: 'QUICK',
    minPlayers: 2,
    maxPlayers: 2,
    rulesVersion: 'standard-commit-reveal-v1',
  },
  {
    id: '10000000-0000-0000-0000-000000000006',
    slug: 'trivia',
    name: 'Quick Trivia',
    description: 'Fast-paced multiplayer trivia',
    category: 'PARTY',
    minPlayers: 2,
    maxPlayers: 8,
    rulesVersion: 'standard-5r-v1',
  },
] as const;

export const KNOWN_GAMES = {
  xo: CANONICAL_GAMES_LIST[0]!,
  ludo: CANONICAL_GAMES_LIST[1]!,
  chess: CANONICAL_GAMES_LIST[2]!,
  'connect-four': CANONICAL_GAMES_LIST[3]!,
  connect4: CANONICAL_GAMES_LIST[3]!,
  c4: CANONICAL_GAMES_LIST[3]!,
  rps: CANONICAL_GAMES_LIST[4]!,
  'rock-paper-scissors': CANONICAL_GAMES_LIST[4]!,
  trivia: CANONICAL_GAMES_LIST[5]!,
  'quick-trivia': CANONICAL_GAMES_LIST[5]!,
} as const;

export function resolveCanonicalGame(gameSlug: string): CanonicalGameDefinition | null {
  if (!gameSlug || typeof gameSlug !== 'string') return null;
  const normalized = gameSlug.trim().toLowerCase();
  return (KNOWN_GAMES as Record<string, CanonicalGameDefinition | undefined>)[normalized] ?? null;
}

export async function ensureCanonicalGames(
  clientOrUrl: ReturnType<typeof postgres> | string
): Promise<void> {
  const sql = typeof clientOrUrl === 'string' ? postgres(clientOrUrl, { max: 1 }) : clientOrUrl;
  try {
    for (let i = 0; i < CANONICAL_GAMES_LIST.length; i++) {
      const g = CANONICAL_GAMES_LIST[i]!;
      const sortOrder = i + 1;
      await sql`
        INSERT INTO games (id, slug, name, description, category, min_players, max_players, rules_version, is_enabled, sort_order)
        VALUES (${g.id}, ${g.slug}, ${g.name}, ${g.description}, ${g.category}, ${g.minPlayers}, ${g.maxPlayers}, ${g.rulesVersion}, true, ${sortOrder})
        ON CONFLICT (id) DO UPDATE SET
          slug = EXCLUDED.slug,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          category = EXCLUDED.category,
          min_players = EXCLUDED.min_players,
          max_players = EXCLUDED.max_players,
          rules_version = EXCLUDED.rules_version,
          is_enabled = true,
          sort_order = EXCLUDED.sort_order;
      `;
    }
  } finally {
    if (typeof clientOrUrl === 'string') {
      await sql.end();
    }
  }
}

export type MatchLifecycleStatus =
  'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | 'DISPUTED' | 'FAILED_ACTIVATION';

export interface MatchRecord {
  id: string;
  roomId: string;
  gameId: string;
  rulesetVersion: string;
  stateVersion: number;
  activeDeadlineAt: Date | null;
  status: MatchLifecycleStatus;
  result: unknown | null;
  startedAt: Date;
  endedAt: Date | null;
}

export interface GameEventRecord {
  id: string;
  matchId: string;
  sequenceNumber: number;
  actionId: string;
  actorType: ActorType;
  actorUserId: string | null;
  eventType: string;
  payloadJson: unknown;
  createdAt: Date;
}

export interface MatchSnapshotRecord {
  id: string;
  matchId: string;
  stateVersion: number;
  stateJson: unknown;
  createdAt: Date;
}

export interface CreateMatchInput {
  id?: string;
  roomId: string;
  gameId: string;
  rulesetVersion: string;
  stateVersion?: number;
  activeDeadlineAt?: Date | null;
}

export interface RecordEventInput {
  id?: string;
  matchId: string;
  sequenceNumber: number;
  expectedVersion?: number;
  actionId: string;
  actorType: ActorType;
  actorUserId?: string | null;
  eventType: string;
  payloadJson: unknown;
}

export interface TerminalCompletionInput {
  status: 'COMPLETED' | 'ABANDONED' | 'DISPUTED';
  result?: unknown;
  finalSnapshotState: unknown;
}

export interface MatchDisputeDetails {
  reason: string;
  errorCode?: string;
  deadlineId?: string;
  turnVersion?: number;
  message?: string;
}

export interface IMatchRepository {
  createMatch(input: CreateMatchInput): Promise<MatchRecord>;
  createMatchWithInitialSnapshot(
    input: CreateMatchInput,
    initialState: unknown
  ): Promise<MatchRecord>;
  getMatch(id: string): Promise<MatchRecord | null>;
  listActiveMatches(
    limit?: number,
    options?: { afterStartedAt?: Date; afterId?: string }
  ): Promise<MatchRecord[]>;
  recordEvent(input: RecordEventInput): Promise<GameEventRecord>;
  recordTerminalEvent(
    input: RecordEventInput,
    completion: TerminalCompletionInput
  ): Promise<GameEventRecord>;
  getEvents(matchId: string, afterSequence?: number): Promise<GameEventRecord[]>;
  saveSnapshot(matchId: string, stateVersion: number, stateJson: unknown): Promise<void>;
  getLatestSnapshot(matchId: string): Promise<MatchSnapshotRecord | null>;
  updateMatchStatus(
    id: string,
    stateVersion: number,
    status: MatchLifecycleStatus,
    result?: unknown
  ): Promise<void>;
  markActivationFailed?(id: string, errorMessage: string): Promise<boolean>;
  markMatchDisputed?(id: string, details: MatchDisputeDetails): Promise<boolean>;
  autoCloseStaleDisputedMatches?(maxAgeMs?: number): Promise<number>;
  cleanupOrphanedFailedActivations?(): Promise<number>;
  updateDeadline(id: string, deadlineAt: Date | null): Promise<void>;
}

export class PostgresMatchRepository implements IMatchRepository {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly db: any;
  private readonly client?: ReturnType<typeof postgres>;
  private readonly ownsClient: boolean = false;

  constructor(
    clientOrUrlOrDb: NodePgDatabase<typeof schema> | string | ReturnType<typeof postgres>
  ) {
    if (typeof clientOrUrlOrDb === 'string') {
      this.client = postgres(clientOrUrlOrDb, { max: 5 });
      this.db = drizzle(this.client, { schema });
      this.ownsClient = true;
    } else if (
      clientOrUrlOrDb &&
      typeof clientOrUrlOrDb === 'object' &&
      'select' in clientOrUrlOrDb &&
      typeof (clientOrUrlOrDb as unknown as Record<string, unknown>).select === 'function'
    ) {
      this.db = clientOrUrlOrDb;
    } else {
      this.client = clientOrUrlOrDb as ReturnType<typeof postgres>;
      this.db = drizzle(this.client, { schema });
    }
  }

  public async close(): Promise<void> {
    if (this.ownsClient && this.client) {
      await this.client.end();
    }
  }

  public async createMatch(input: CreateMatchInput): Promise<MatchRecord> {
    const [row] = await this.db
      .insert(schema.matches)
      .values({
        id: input.id,
        roomId: input.roomId,
        gameId: input.gameId,
        rulesetVersion: input.rulesetVersion,
        stateVersion: input.stateVersion ?? 0,
        activeDeadlineAt: input.activeDeadlineAt ?? null,
        status: 'IN_PROGRESS',
      })
      .returning();

    return row as MatchRecord;
  }

  public async createMatchWithInitialSnapshot(
    input: CreateMatchInput,
    initialState: unknown
  ): Promise<MatchRecord> {
    if (initialState === undefined || initialState === null) {
      throw new Error(
        'INVALID_INITIAL_STATE: Initial snapshot state must not be null or undefined'
      );
    }

    const stateVersion = input.stateVersion ?? 0;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await this.db.transaction(async (tx: any) => {
      const [matchRow] = await tx
        .insert(schema.matches)
        .values({
          id: input.id,
          roomId: input.roomId,
          gameId: input.gameId,
          rulesetVersion: input.rulesetVersion,
          stateVersion,
          activeDeadlineAt: input.activeDeadlineAt ?? null,
          status: 'IN_PROGRESS',
        })
        .returning();

      if (!matchRow) {
        throw new Error('MATCH_CREATION_FAILED: Failed to insert match record');
      }

      const [snapRow] = await tx
        .insert(schema.matchSnapshots)
        .values({
          matchId: matchRow.id,
          stateVersion,
          stateJson: initialState,
        })
        .returning();

      if (!snapRow) {
        throw new Error('SNAPSHOT_CREATION_FAILED: Failed to insert initial match snapshot');
      }

      return matchRow as MatchRecord;
    });
  }

  public async getMatch(id: string): Promise<MatchRecord | null> {
    const [row] = await this.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.id, id))
      .limit(1);

    return (row as MatchRecord) || null;
  }

  public async listActiveMatches(
    limit = 500,
    options?: { afterStartedAt?: Date; afterId?: string }
  ): Promise<MatchRecord[]> {
    const cursorFilter =
      options?.afterStartedAt && options?.afterId
        ? or(
            gt(schema.matches.startedAt, options.afterStartedAt),
            and(
              eq(schema.matches.startedAt, options.afterStartedAt),
              gt(schema.matches.id, options.afterId)
            )
          )
        : undefined;

    const whereClause = cursorFilter
      ? and(eq(schema.matches.status, 'IN_PROGRESS'), cursorFilter)
      : eq(schema.matches.status, 'IN_PROGRESS');

    const rows = await this.db
      .select()
      .from(schema.matches)
      .where(whereClause)
      .orderBy(asc(schema.matches.startedAt), asc(schema.matches.id))
      .limit(limit);

    return rows as MatchRecord[];
  }

  public async recordEvent(input: RecordEventInput): Promise<GameEventRecord> {
    const expectedVersion = input.expectedVersion ?? input.sequenceNumber - 1;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await this.db.transaction(async (tx: any) => {
      const [row] = await tx
        .insert(schema.gameEvents)
        .values({
          id: input.id,
          matchId: input.matchId,
          sequenceNumber: input.sequenceNumber,
          actionId: input.actionId,
          actorType: input.actorType,
          actorUserId: input.actorType === 'PLAYER' ? input.actorUserId || null : null,
          eventType: input.eventType,
          payloadJson: input.payloadJson,
        })
        .returning();

      if (!row) {
        throw new Error('EVENT_INSERT_FAILED: Failed to insert game event');
      }

      const updated = await tx
        .update(schema.matches)
        .set({
          stateVersion: input.sequenceNumber,
        })
        .where(
          and(
            eq(schema.matches.id, input.matchId),
            eq(schema.matches.stateVersion, expectedVersion)
          )
        )
        .returning({ id: schema.matches.id, stateVersion: schema.matches.stateVersion });

      if (!Array.isArray(updated) || updated.length !== 1) {
        const err = new Error(
          `STALE_VERSION: Match ${input.matchId} is not at expected state_version ${expectedVersion}`
        );
        (err as unknown as { code: string }).code = 'STALE_VERSION';
        throw err;
      }

      return row as GameEventRecord;
    });
  }

  public async recordTerminalEvent(
    input: RecordEventInput,
    completion: TerminalCompletionInput
  ): Promise<GameEventRecord> {
    if (completion.finalSnapshotState === undefined || completion.finalSnapshotState === null) {
      throw new Error(
        'INVALID_TERMINAL_SNAPSHOT: Terminal snapshot state must not be null or undefined'
      );
    }

    const expectedVersion = input.expectedVersion ?? input.sequenceNumber - 1;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await this.db.transaction(async (tx: any) => {
      const [row] = await tx
        .insert(schema.gameEvents)
        .values({
          id: input.id,
          matchId: input.matchId,
          sequenceNumber: input.sequenceNumber,
          actionId: input.actionId,
          actorType: input.actorType,
          actorUserId: input.actorType === 'PLAYER' ? input.actorUserId || null : null,
          eventType: input.eventType,
          payloadJson: input.payloadJson,
        })
        .returning();

      if (!row) {
        throw new Error('EVENT_INSERT_FAILED: Failed to insert terminal game event');
      }

      const updated = await tx
        .update(schema.matches)
        .set({
          stateVersion: input.sequenceNumber,
          status: completion.status,
          result: completion.result ?? null,
          endedAt: new Date(),
          activeDeadlineAt: null,
        })
        .where(
          and(
            eq(schema.matches.id, input.matchId),
            eq(schema.matches.stateVersion, expectedVersion)
          )
        )
        .returning({ id: schema.matches.id, stateVersion: schema.matches.stateVersion });

      if (!Array.isArray(updated) || updated.length !== 1) {
        const err = new Error(
          `STALE_VERSION: Match ${input.matchId} is not at expected state_version ${expectedVersion}`
        );
        (err as unknown as { code: string }).code = 'STALE_VERSION';
        throw err;
      }

      const [snapRow] = await tx
        .insert(schema.matchSnapshots)
        .values({
          matchId: input.matchId,
          stateVersion: input.sequenceNumber,
          stateJson: completion.finalSnapshotState,
        })
        .returning();

      if (!snapRow) {
        throw new Error('SNAPSHOT_CREATION_FAILED: Failed to insert terminal match snapshot');
      }

      return row as GameEventRecord;
    });
  }

  public async getEvents(matchId: string, afterSequence?: number): Promise<GameEventRecord[]> {
    const whereClause =
      typeof afterSequence === 'number'
        ? and(
            eq(schema.gameEvents.matchId, matchId),
            gt(schema.gameEvents.sequenceNumber, afterSequence)
          )
        : eq(schema.gameEvents.matchId, matchId);

    const rows = await this.db
      .select()
      .from(schema.gameEvents)
      .where(whereClause)
      .orderBy(asc(schema.gameEvents.sequenceNumber));

    return rows as GameEventRecord[];
  }

  public async saveSnapshot(
    matchId: string,
    stateVersion: number,
    stateJson: unknown
  ): Promise<void> {
    await this.db
      .insert(schema.matchSnapshots)
      .values({
        matchId,
        stateVersion,
        stateJson,
      })
      .onConflictDoNothing();
  }

  public async getLatestSnapshot(matchId: string): Promise<MatchSnapshotRecord | null> {
    const [row] = await this.db
      .select()
      .from(schema.matchSnapshots)
      .where(eq(schema.matchSnapshots.matchId, matchId))
      .orderBy(desc(schema.matchSnapshots.stateVersion))
      .limit(1);

    return (row as MatchSnapshotRecord) || null;
  }

  public async updateMatchStatus(
    id: string,
    stateVersion: number,
    status: MatchLifecycleStatus,
    result?: unknown
  ): Promise<void> {
    await this.db
      .update(schema.matches)
      .set({
        stateVersion,
        status,
        result: result ?? null,
        endedAt: status !== 'IN_PROGRESS' ? new Date() : null,
      })
      .where(eq(schema.matches.id, id));
  }

  public async markActivationFailed(id: string, errorMessage: string): Promise<boolean> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await this.db.transaction(async (tx: any) => {
      const updated = await tx
        .update(schema.matches)
        .set({
          status: 'FAILED_ACTIVATION',
          activeDeadlineAt: null,
          endedAt: new Date(),
          result: {
            reason: 'INITIAL_TIMER_SCHEDULING_FAILED',
            error: errorMessage,
            failedAtMs: Date.now(),
          },
        })
        .where(
          and(
            eq(schema.matches.id, id),
            eq(schema.matches.status, 'IN_PROGRESS'),
            eq(schema.matches.stateVersion, 0)
          )
        )
        .returning({ id: schema.matches.id, roomId: schema.matches.roomId });

      if (!Array.isArray(updated) || updated.length !== 1) {
        return false;
      }

      const roomId = updated[0]?.roomId;
      if (roomId) {
        await tx
          .update(schema.rooms)
          .set({ status: 'CANCELLED', endedAt: new Date() })
          .where(
            and(
              eq(schema.rooms.id, roomId),
              inArray(schema.rooms.status, ['WAITING', 'READY', 'IN_PROGRESS'])
            )
          );
      }

      return true;
    });
  }

  public async markMatchDisputed(id: string, details: MatchDisputeDetails): Promise<boolean> {
    const updated = await this.db
      .update(schema.matches)
      .set({
        status: 'DISPUTED',
        activeDeadlineAt: null,
        endedAt: new Date(),
        result: {
          reason: details.reason,
          ...(details.errorCode ? { errorCode: details.errorCode } : {}),
          ...(details.deadlineId ? { deadlineId: details.deadlineId } : {}),
          ...(typeof details.turnVersion === 'number' ? { turnVersion: details.turnVersion } : {}),
          ...(details.message ? { message: details.message } : {}),
          disputedAtMs: Date.now(),
        },
      })
      .where(and(eq(schema.matches.id, id), eq(schema.matches.status, 'IN_PROGRESS')))
      .returning({ id: schema.matches.id });

    return Array.isArray(updated) && updated.length === 1;
  }

  public async autoCloseStaleDisputedMatches(maxAgeMs = 15 * 60 * 1000): Promise<number> {
    const ageSeconds = Math.max(1, Math.floor(maxAgeMs / 1000));
    const closedAtMs = Date.now();
    const patchJson = JSON.stringify({
      reason: 'AUTO_CLOSED_DISPUTE',
      autoClosedAtMs: closedAtMs,
    });

    if (this.client) {
      return await this.client.begin(async (tx) => {
        const stale = await tx<{ id: string; roomId: string }[]>`
          UPDATE matches
          SET status = 'ABANDONED',
              active_deadline_at = NULL,
              ended_at = NOW(),
              result = COALESCE(result, '{}'::jsonb) || ${patchJson}::jsonb
          WHERE status = 'DISPUTED'
            AND COALESCE(ended_at, started_at) <= NOW() - (${ageSeconds} * INTERVAL '1 second')
          RETURNING id, room_id AS "roomId"
        `;

        if (!Array.isArray(stale) || stale.length === 0) {
          return 0;
        }

        const roomIds = Array.from(new Set(stale.map((r) => r.roomId).filter(Boolean)));
        for (const roomId of roomIds) {
          await tx`
            UPDATE rooms
            SET status = 'COMPLETED',
                ended_at = NOW()
            WHERE id = ${roomId}::uuid
              AND status IN ('IN_PROGRESS', 'READY', 'WAITING')
          `;
        }

        return stale.length;
      });
    }

    return await this.db.transaction(async (tx: typeof this.db) => {
      const stale = (await tx.execute(sql`
        UPDATE matches
        SET status = 'ABANDONED',
            active_deadline_at = NULL,
            ended_at = NOW(),
            result = COALESCE(result, '{}'::jsonb) || ${patchJson}::jsonb
        WHERE status = 'DISPUTED'
          AND COALESCE(ended_at, started_at) <= NOW() - (${ageSeconds} * INTERVAL '1 second')
        RETURNING id, room_id AS "roomId"
      `)) as Array<{ id: string; roomId: string }>;

      if (!Array.isArray(stale) || stale.length === 0) {
        return 0;
      }

      const roomIds = Array.from(new Set(stale.map((r) => r.roomId).filter(Boolean)));
      for (const roomId of roomIds) {
        await tx.execute(sql`
          UPDATE rooms
          SET status = 'COMPLETED',
              ended_at = NOW()
          WHERE id = ${roomId}::uuid
            AND status IN ('IN_PROGRESS', 'READY', 'WAITING')
        `);
      }

      return stale.length;
    });
  }

  public async cleanupOrphanedFailedActivations(): Promise<number> {
    const updated = await this.db
      .update(schema.matches)
      .set({
        status: 'FAILED_ACTIVATION',
        activeDeadlineAt: null,
        endedAt: new Date(),
        result: {
          reason: 'ORPHANED_CANCELLED_ROOM_ACTIVATION',
          failedAtMs: Date.now(),
        },
      })
      .where(
        and(
          eq(schema.matches.status, 'IN_PROGRESS'),
          eq(schema.matches.stateVersion, 0),
          sql`EXISTS (
            SELECT 1 FROM ${schema.rooms} r
            WHERE r.id = ${schema.matches.roomId}
              AND r.status IN ('CANCELLED', 'EXPIRED')
          )`
        )
      )
      .returning({ id: schema.matches.id });

    return Array.isArray(updated) ? updated.length : 0;
  }

  public async updateDeadline(id: string, deadlineAt: Date | null): Promise<void> {
    await this.db
      .update(schema.matches)
      .set({ activeDeadlineAt: deadlineAt })
      .where(eq(schema.matches.id, id));
  }
}

export class InMemoryMatchRepository implements IMatchRepository {
  private readonly matches = new Map<string, MatchRecord>();
  private readonly events = new Map<string, GameEventRecord[]>();
  private readonly snapshots = new Map<string, MatchSnapshotRecord[]>();

  public async createMatch(input: CreateMatchInput): Promise<MatchRecord> {
    const id = input.id || `match-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record: MatchRecord = {
      id,
      roomId: input.roomId,
      gameId: input.gameId,
      rulesetVersion: input.rulesetVersion,
      stateVersion: input.stateVersion ?? 0,
      activeDeadlineAt: input.activeDeadlineAt ?? null,
      status: 'IN_PROGRESS',
      result: null,
      startedAt: new Date(),
      endedAt: null,
    };
    this.matches.set(id, record);
    this.events.set(id, []);
    this.snapshots.set(id, []);
    return record;
  }

  public async createMatchWithInitialSnapshot(
    input: CreateMatchInput,
    initialState: unknown
  ): Promise<MatchRecord> {
    if (initialState === undefined || initialState === null) {
      throw new Error(
        'INVALID_INITIAL_STATE: Initial snapshot state must not be null or undefined'
      );
    }
    const id = input.id || `match-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    if (this.matches.has(id)) {
      const err = new Error(`Duplicate match id ${id}`);
      (err as unknown as { code: string }).code = '23505';
      throw err;
    }

    const stateVersion = input.stateVersion ?? 0;
    const record: MatchRecord = {
      id,
      roomId: input.roomId,
      gameId: input.gameId,
      rulesetVersion: input.rulesetVersion,
      stateVersion,
      activeDeadlineAt: input.activeDeadlineAt ?? null,
      status: 'IN_PROGRESS',
      result: null,
      startedAt: new Date(),
      endedAt: null,
    };
    const snapshot: MatchSnapshotRecord = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      matchId: id,
      stateVersion,
      stateJson: initialState,
      createdAt: new Date(),
    };

    this.matches.set(id, record);
    this.events.set(id, []);
    this.snapshots.set(id, [snapshot]);
    return record;
  }

  public async getMatch(id: string): Promise<MatchRecord | null> {
    return this.matches.get(id) || null;
  }

  public async listActiveMatches(limit = 500): Promise<MatchRecord[]> {
    return Array.from(this.matches.values())
      .filter((m) => m.status === 'IN_PROGRESS')
      .slice(0, limit);
  }

  public async recordEvent(input: RecordEventInput): Promise<GameEventRecord> {
    const match = this.matches.get(input.matchId);
    if (!match) {
      throw new Error(`Match ${input.matchId} not found`);
    }

    const expectedVersion = input.expectedVersion ?? input.sequenceNumber - 1;
    const matchEvents = this.events.get(input.matchId) || [];

    // Enforce sequence uniqueness (uq_match_sequence)
    if (matchEvents.some((e) => e.sequenceNumber === input.sequenceNumber)) {
      const err = new Error(
        `Duplicate sequence number ${input.sequenceNumber} for match ${input.matchId}`
      );
      (err as unknown as { code: string }).code = '23505';
      (err as unknown as { constraint_name: string }).constraint_name = 'uq_match_sequence';
      throw err;
    }

    // Enforce action uniqueness (uq_match_action)
    if (matchEvents.some((e) => e.actionId === input.actionId)) {
      const err = new Error(`Duplicate actionId ${input.actionId} for match ${input.matchId}`);
      (err as unknown as { code: string }).code = '23505';
      (err as unknown as { constraint_name: string }).constraint_name = 'uq_match_action';
      throw err;
    }

    // Enforce conditional version update
    if (match.stateVersion !== expectedVersion) {
      const err = new Error(
        `STALE_VERSION: Match ${input.matchId} is not at expected state_version ${expectedVersion}`
      );
      (err as unknown as { code: string }).code = 'STALE_VERSION';
      throw err;
    }

    // Enforce actor integrity (chk_actor_integrity)
    if (input.actorType === 'PLAYER' && !input.actorUserId) {
      const err = new Error(`Player action requires actorUserId`);
      (err as unknown as { code: string }).code = '23514';
      throw err;
    }
    if (input.actorType === 'SYSTEM' && input.actorUserId) {
      const err = new Error(`System action cannot have actorUserId`);
      (err as unknown as { code: string }).code = '23514';
      throw err;
    }

    const eventRecord: GameEventRecord = {
      id: input.id || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      matchId: input.matchId,
      sequenceNumber: input.sequenceNumber,
      actionId: input.actionId,
      actorType: input.actorType,
      actorUserId: input.actorType === 'PLAYER' ? input.actorUserId || null : null,
      eventType: input.eventType,
      payloadJson: input.payloadJson,
      createdAt: new Date(),
    };

    matchEvents.push(eventRecord);
    this.events.set(input.matchId, matchEvents);

    // Update match stateVersion
    match.stateVersion = input.sequenceNumber;

    return eventRecord;
  }

  public async recordTerminalEvent(
    input: RecordEventInput,
    completion: TerminalCompletionInput
  ): Promise<GameEventRecord> {
    if (completion.finalSnapshotState === undefined || completion.finalSnapshotState === null) {
      throw new Error(
        'INVALID_TERMINAL_SNAPSHOT: Terminal snapshot state must not be null or undefined'
      );
    }

    const eventRecord = await this.recordEvent(input);
    const match = this.matches.get(input.matchId)!;
    match.status = completion.status;
    match.result = completion.result ?? null;
    match.endedAt = new Date();
    match.activeDeadlineAt = null;
    await this.saveSnapshot(input.matchId, input.sequenceNumber, completion.finalSnapshotState);
    return eventRecord;
  }

  public async getEvents(matchId: string, afterSequence?: number): Promise<GameEventRecord[]> {
    const all = [...(this.events.get(matchId) || [])].sort(
      (a, b) => a.sequenceNumber - b.sequenceNumber
    );
    if (typeof afterSequence === 'number') {
      return all.filter((e) => e.sequenceNumber > afterSequence);
    }
    return all;
  }

  public async saveSnapshot(
    matchId: string,
    stateVersion: number,
    stateJson: unknown
  ): Promise<void> {
    const list = this.snapshots.get(matchId) || [];
    if (!list.some((s) => s.stateVersion === stateVersion)) {
      list.push({
        id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        matchId,
        stateVersion,
        stateJson,
        createdAt: new Date(),
      });
      this.snapshots.set(matchId, list);
    }
  }

  public async getLatestSnapshot(matchId: string): Promise<MatchSnapshotRecord | null> {
    const list = this.snapshots.get(matchId) || [];
    if (list.length === 0) return null;
    return [...list].sort((a, b) => b.stateVersion - a.stateVersion)[0] || null;
  }

  public async updateMatchStatus(
    id: string,
    stateVersion: number,
    status: MatchLifecycleStatus,
    result?: unknown
  ): Promise<void> {
    const match = this.matches.get(id);
    if (match) {
      match.stateVersion = stateVersion;
      match.status = status;
      match.result = result ?? null;
      if (status !== 'IN_PROGRESS') {
        match.endedAt = new Date();
      }
    }
  }

  public async markActivationFailed(id: string, errorMessage: string): Promise<boolean> {
    const match = this.matches.get(id);
    if (!match || match.status !== 'IN_PROGRESS' || match.stateVersion !== 0) {
      return false;
    }
    match.status = 'FAILED_ACTIVATION';
    match.activeDeadlineAt = null;
    match.endedAt = new Date();
    match.result = {
      reason: 'INITIAL_TIMER_SCHEDULING_FAILED',
      error: errorMessage,
      failedAtMs: Date.now(),
    };
    return true;
  }

  public async markMatchDisputed(id: string, details: MatchDisputeDetails): Promise<boolean> {
    const match = this.matches.get(id);
    if (!match || match.status !== 'IN_PROGRESS') {
      return false;
    }
    match.status = 'DISPUTED';
    match.activeDeadlineAt = null;
    match.endedAt = new Date();
    match.result = {
      reason: details.reason,
      ...(details.errorCode ? { errorCode: details.errorCode } : {}),
      ...(details.deadlineId ? { deadlineId: details.deadlineId } : {}),
      ...(typeof details.turnVersion === 'number' ? { turnVersion: details.turnVersion } : {}),
      ...(details.message ? { message: details.message } : {}),
      disputedAtMs: Date.now(),
    };
    return true;
  }

  public async autoCloseStaleDisputedMatches(maxAgeMs = 15 * 60 * 1000): Promise<number> {
    const cutoffMs = Date.now() - Math.max(1000, maxAgeMs);
    let closed = 0;
    for (const match of this.matches.values()) {
      if (match.status !== 'DISPUTED') continue;
      const disputedAtMs = (match.endedAt ?? match.startedAt).getTime();
      if (disputedAtMs <= cutoffMs) {
        match.status = 'ABANDONED';
        match.activeDeadlineAt = null;
        match.endedAt = new Date();
        const prev =
          match.result && typeof match.result === 'object'
            ? (match.result as Record<string, unknown>)
            : {};
        match.result = {
          ...prev,
          reason: 'AUTO_CLOSED_DISPUTE',
          autoClosedAtMs: Date.now(),
        };
        closed++;
      }
    }
    return closed;
  }

  public async cleanupOrphanedFailedActivations(): Promise<number> {
    return 0;
  }

  public async updateDeadline(id: string, deadlineAt: Date | null): Promise<void> {
    const match = this.matches.get(id);
    if (match) {
      match.activeDeadlineAt = deadlineAt;
    }
  }

  public clear(): void {
    this.matches.clear();
    this.events.clear();
    this.snapshots.clear();
  }
}
