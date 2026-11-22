import { eq, asc, desc } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';
import type { ActorType } from '../types/index.js';

export interface MatchRecord {
  id: string;
  roomId: string;
  gameId: string;
  rulesetVersion: string;
  stateVersion: number;
  activeDeadlineAt: Date | null;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | 'DISPUTED';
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
  actionId: string;
  actorType: ActorType;
  actorUserId?: string | null;
  eventType: string;
  payloadJson: unknown;
}

export interface IMatchRepository {
  createMatch(input: CreateMatchInput): Promise<MatchRecord>;
  getMatch(id: string): Promise<MatchRecord | null>;
  recordEvent(input: RecordEventInput): Promise<GameEventRecord>;
  getEvents(matchId: string): Promise<GameEventRecord[]>;
  saveSnapshot(matchId: string, stateVersion: number, stateJson: unknown): Promise<void>;
  getLatestSnapshot(matchId: string): Promise<MatchSnapshotRecord | null>;
  updateMatchStatus(
    id: string,
    stateVersion: number,
    status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | 'DISPUTED',
    result?: unknown
  ): Promise<void>;
  updateDeadline(id: string, deadlineAt: Date | null): Promise<void>;
}

export class PostgresMatchRepository implements IMatchRepository {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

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

  public async getMatch(id: string): Promise<MatchRecord | null> {
    const [row] = await this.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.id, id))
      .limit(1);

    return (row as MatchRecord) || null;
  }

  public async recordEvent(input: RecordEventInput): Promise<GameEventRecord> {
    const [row] = await this.db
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

    // Also update match state_version atomically
    await this.db
      .update(schema.matches)
      .set({
        stateVersion: input.sequenceNumber,
      })
      .where(eq(schema.matches.id, input.matchId));

    return row as GameEventRecord;
  }

  public async getEvents(matchId: string): Promise<GameEventRecord[]> {
    const rows = await this.db
      .select()
      .from(schema.gameEvents)
      .where(eq(schema.gameEvents.matchId, matchId))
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
    status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | 'DISPUTED',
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

  public async getMatch(id: string): Promise<MatchRecord | null> {
    return this.matches.get(id) || null;
  }

  public async recordEvent(input: RecordEventInput): Promise<GameEventRecord> {
    const match = this.matches.get(input.matchId);
    if (!match) {
      throw new Error(`Match ${input.matchId} not found`);
    }

    const matchEvents = this.events.get(input.matchId) || [];

    // Enforce sequence uniqueness (uq_match_sequence)
    if (matchEvents.some((e) => e.sequenceNumber === input.sequenceNumber)) {
      const err = new Error(
        `Duplicate sequence number ${input.sequenceNumber} for match ${input.matchId}`
      );
      (err as unknown as { code: string }).code = '23505';
      throw err;
    }

    // Enforce action uniqueness (uq_match_action)
    if (matchEvents.some((e) => e.actionId === input.actionId)) {
      const err = new Error(`Duplicate actionId ${input.actionId} for match ${input.matchId}`);
      (err as unknown as { code: string }).code = '23505';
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

  public async getEvents(matchId: string): Promise<GameEventRecord[]> {
    return [...(this.events.get(matchId) || [])].sort(
      (a, b) => a.sequenceNumber - b.sequenceNumber
    );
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
    status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | 'DISPUTED',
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
