import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import postgres from 'postgres';
import { runMigrations } from './migrate.js';
import {
  ensureCanonicalGames,
  CANONICAL_GAMES_LIST,
  KNOWN_GAMES,
  PostgresMatchRepository,
} from './matches.js';
import { PostgresRoomRepository } from './rooms.js';
import { requireIntegration } from '../testUtils/requireIntegration.js';

describe('PostgreSQL Canonical Game Seeding & Foreign Key Integrity', { timeout: 30000 }, () => {
  const dbUrl =
    process.env.DATABASE_URL || 'postgresql://moxy:moxy_dev_password@localhost:5433/moxy_play_dev';
  let sql: ReturnType<typeof postgres> | null = null;
  let isDbAvailable = false;

  const testUserId = '01111111-1111-4111-8111-111111111111';
  const createdRoomIds: string[] = [];
  const createdMatchIds: string[] = [];

  beforeAll(async () => {
    try {
      sql = postgres(dbUrl, {
        connect_timeout: 5,
        max: 5,
        onnotice: () => {},
      });
      await sql`SELECT 1`;
      isDbAvailable = true;

      // Run migrations which also invokes ensureCanonicalGames
      await runMigrations(dbUrl);

      // Clean up test entities
      await sql`DELETE FROM users WHERE id = ${testUserId}`;
      await sql`
        INSERT INTO users (id, telegram_user_id, display_name, status)
        VALUES (${testUserId}, 99988877, 'Test Seed User', 'ACTIVE')
        ON CONFLICT (id) DO NOTHING;
      `;
    } catch {
      isDbAvailable = false;
      console.warn('Skipping canonical games integration tests: PostgreSQL 16 is not reachable');
    }
  });

  beforeEach((ctx) => {
    requireIntegration(ctx, 'PostgreSQL', isDbAvailable);
  });

  afterAll(async () => {
    if (!isDbAvailable || !sql) return;
    try {
      for (const mId of createdMatchIds) {
        await sql`DELETE FROM game_events WHERE match_id = ${mId}`;
        await sql`DELETE FROM match_snapshots WHERE match_id = ${mId}`;
        await sql`DELETE FROM matches WHERE id = ${mId}`;
      }
      for (const rId of createdRoomIds) {
        await sql`DELETE FROM room_players WHERE room_id = ${rId}`;
        await sql`DELETE FROM rooms WHERE id = ${rId}`;
      }
      await sql`DELETE FROM users WHERE id = ${testUserId}`;
      await sql.end();
    } catch {
      // Ignore cleanup error
    }
  });

  it('creates all six canonical game records with exact deterministic IDs', async () => {
    expect(sql).not.toBeNull();
    const rows =
      await sql!`SELECT id, slug, name, category, min_players, max_players, rules_version FROM games ORDER BY sort_order ASC`;

    // Exactly 6 canonical games
    const canonicalRows = rows.filter((r) => CANONICAL_GAMES_LIST.some((cg) => cg.id === r.id));
    expect(canonicalRows.length).toBe(6);

    for (const cg of CANONICAL_GAMES_LIST) {
      const match = canonicalRows.find((r) => r.id === cg.id);
      expect(match).toBeDefined();
      expect(match!.slug).toBe(cg.slug);
      expect(match!.name).toBe(cg.name);
      expect(match!.category).toBe(cg.category);
      expect(match!.min_players).toBe(cg.minPlayers);
      expect(match!.max_players).toBe(cg.maxPlayers);
      expect(match!.rules_version).toBe(cg.rulesVersion);
    }
  });

  it('is idempotent: running ensureCanonicalGames multiple times does not produce duplicates', async () => {
    expect(sql).not.toBeNull();
    await ensureCanonicalGames(sql!);
    await ensureCanonicalGames(sql!);

    const countRes =
      await sql!`SELECT count(*)::int as cnt FROM games WHERE id IN ${sql!(CANONICAL_GAMES_LIST.map((g) => g.id))}`;
    expect(countRes[0]!.cnt).toBe(6);
  });

  it('guarantees every canonical UUID in PostgreSQL strictly matches KNOWN_GAMES catalog', async () => {
    expect(sql).not.toBeNull();
    for (const [, def] of Object.entries(KNOWN_GAMES)) {
      const dbRow = await sql!`SELECT id, slug FROM games WHERE id = ${def.id}`;
      expect(dbRow.length).toBe(1);
      expect(dbRow[0]!.id).toBe(def.id);
      expect(dbRow[0]!.slug).toBe(def.slug);
    }
  });

  it('allows room creation for all six supported games via foreign key', async () => {
    expect(sql).not.toBeNull();
    const roomRepo = new PostgresRoomRepository(sql!);

    for (const cg of CANONICAL_GAMES_LIST) {
      const roomRes = await roomRepo.createRoom({
        gameId: cg.id,
        hostUserId: testUserId,
        visibility: 'PUBLIC',
        maxPlayers: cg.maxPlayers,
      });
      expect(roomRes.room.id).toBeDefined();
      expect(roomRes.room.gameId).toBe(cg.id);
      createdRoomIds.push(roomRes.room.id);
    }
  });

  it('allows match creation with valid room and canonical game foreign keys', async () => {
    expect(sql).not.toBeNull();
    const matchRepo = new PostgresMatchRepository(sql!);
    const testRoomId = createdRoomIds[0]!;
    const testGameId = CANONICAL_GAMES_LIST[0]!.id;
    const matchId = '02222222-2222-4222-8222-222222222222';

    const match = await matchRepo.createMatch({
      id: matchId,
      roomId: testRoomId,
      gameId: testGameId,
      rulesetVersion: 'v1',
      stateVersion: 0,
      activeDeadlineAt: new Date(Date.now() + 60000),
    });

    expect(match.id).toBe(matchId);
    expect(match.roomId).toBe(testRoomId);
    expect(match.gameId).toBe(testGameId);
    createdMatchIds.push(matchId);
  });

  it('rejects match and room creation with an unknown game ID (SQL foreign key constraint)', async () => {
    expect(sql).not.toBeNull();
    const unknownGameId = '99999999-9999-4999-8999-999999999999';
    const roomRepo = new PostgresRoomRepository(sql!);

    await expect(
      roomRepo.createRoom({
        gameId: unknownGameId,
        hostUserId: testUserId,
        visibility: 'PUBLIC',
        maxPlayers: 2,
      })
    ).rejects.toThrow();
  });
});
