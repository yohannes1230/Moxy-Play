import { describe, it, expect, beforeEach } from 'vitest';
import { InMemoryMatchRepository } from './matches.js';

describe('Match Repository & Event Persistence (InMemoryMatchRepository)', () => {
  let matchRepo: InMemoryMatchRepository;
  const matchId = 'test-match-123';
  const roomId = 'test-room-123';
  const gameId = 'test-game-123';
  const player1Id = 'user-player-1';

  beforeEach(() => {
    matchRepo = new InMemoryMatchRepository();
  });

  it('creates and retrieves a new match with version 0 and status IN_PROGRESS', async () => {
    const match = await matchRepo.createMatch({
      id: matchId,
      roomId,
      gameId,
      rulesetVersion: 'v1',
    });

    expect(match.id).toBe(matchId);
    expect(match.stateVersion).toBe(0);
    expect(match.status).toBe('IN_PROGRESS');

    const fetched = await matchRepo.getMatch(matchId);
    expect(fetched).not.toBeNull();
    expect(fetched?.id).toBe(matchId);
    expect(fetched?.stateVersion).toBe(0);
  });

  it('records sequential game events and increments stateVersion monotonically', async () => {
    await matchRepo.createMatch({ id: matchId, roomId, gameId, rulesetVersion: 'v1' });

    const event1 = await matchRepo.recordEvent({
      matchId,
      sequenceNumber: 1,
      actionId: 'act-1',
      actorType: 'PLAYER',
      actorUserId: player1Id,
      eventType: 'MOVE',
      payloadJson: { cellIndex: 0 },
    });

    expect(event1.sequenceNumber).toBe(1);
    expect(event1.actionId).toBe('act-1');

    const matchAfter1 = await matchRepo.getMatch(matchId);
    expect(matchAfter1?.stateVersion).toBe(1);

    const event2 = await matchRepo.recordEvent({
      matchId,
      sequenceNumber: 2,
      actionId: 'act-2',
      actorType: 'SYSTEM',
      eventType: 'TIMEOUT',
      payloadJson: { timedOutPlayerId: player1Id },
    });

    expect(event2.sequenceNumber).toBe(2);
    const matchAfter2 = await matchRepo.getMatch(matchId);
    expect(matchAfter2?.stateVersion).toBe(2);

    const events = await matchRepo.getEvents(matchId);
    expect(events).toHaveLength(2);
    expect(events[0]?.sequenceNumber).toBe(1);
    expect(events[1]?.sequenceNumber).toBe(2);
  });

  it('enforces sequence uniqueness (rejects duplicate sequenceNumber)', async () => {
    await matchRepo.createMatch({ id: matchId, roomId, gameId, rulesetVersion: 'v1' });

    await matchRepo.recordEvent({
      matchId,
      sequenceNumber: 1,
      actionId: 'act-1',
      actorType: 'PLAYER',
      actorUserId: player1Id,
      eventType: 'MOVE',
      payloadJson: { cellIndex: 0 },
    });

    await expect(
      matchRepo.recordEvent({
        matchId,
        sequenceNumber: 1,
        actionId: 'act-unique',
        actorType: 'PLAYER',
        actorUserId: player1Id,
        eventType: 'MOVE',
        payloadJson: { cellIndex: 1 },
      })
    ).rejects.toThrow(/Duplicate sequence number/);
  });

  it('enforces action idempotency (rejects duplicate actionId)', async () => {
    await matchRepo.createMatch({ id: matchId, roomId, gameId, rulesetVersion: 'v1' });

    await matchRepo.recordEvent({
      matchId,
      sequenceNumber: 1,
      actionId: 'act-dup-check',
      actorType: 'PLAYER',
      actorUserId: player1Id,
      eventType: 'MOVE',
      payloadJson: { cellIndex: 0 },
    });

    await expect(
      matchRepo.recordEvent({
        matchId,
        sequenceNumber: 2,
        actionId: 'act-dup-check',
        actorType: 'PLAYER',
        actorUserId: player1Id,
        eventType: 'MOVE',
        payloadJson: { cellIndex: 1 },
      })
    ).rejects.toThrow(/Duplicate actionId/);
  });

  it('enforces actor integrity (chk_actor_integrity)', async () => {
    await matchRepo.createMatch({ id: matchId, roomId, gameId, rulesetVersion: 'v1' });

    // PLAYER without actorUserId must be rejected
    await expect(
      matchRepo.recordEvent({
        matchId,
        sequenceNumber: 1,
        actionId: 'act-no-actor',
        actorType: 'PLAYER',
        actorUserId: null,
        eventType: 'MOVE',
        payloadJson: {},
      })
    ).rejects.toThrow(/Player action requires actorUserId/);

    // SYSTEM with actorUserId must be rejected
    await expect(
      matchRepo.recordEvent({
        matchId,
        sequenceNumber: 1,
        actionId: 'act-system-actor',
        actorType: 'SYSTEM',
        actorUserId: player1Id,
        eventType: 'TIMEOUT',
        payloadJson: {},
      })
    ).rejects.toThrow(/System action cannot have actorUserId/);
  });

  it('saves and retrieves match snapshots', async () => {
    await matchRepo.createMatch({ id: matchId, roomId, gameId, rulesetVersion: 'v1' });

    await matchRepo.saveSnapshot(matchId, 1, { board: ['X', null] });
    await matchRepo.saveSnapshot(matchId, 2, { board: ['X', 'O'] });

    const latest = await matchRepo.getLatestSnapshot(matchId);
    expect(latest).not.toBeNull();
    expect(latest?.stateVersion).toBe(2);
    expect(latest?.stateJson).toEqual({ board: ['X', 'O'] });
  });

  it('updates match status to COMPLETED with final result', async () => {
    await matchRepo.createMatch({ id: matchId, roomId, gameId, rulesetVersion: 'v1' });

    await matchRepo.updateMatchStatus(matchId, 5, 'COMPLETED', {
      winnerUserId: player1Id,
      isDraw: false,
    });

    const match = await matchRepo.getMatch(matchId);
    expect(match?.status).toBe('COMPLETED');
    expect(match?.stateVersion).toBe(5);
    expect(match?.endedAt).not.toBeNull();
    expect(match?.result).toEqual({ winnerUserId: player1Id, isDraw: false });
  });
});
