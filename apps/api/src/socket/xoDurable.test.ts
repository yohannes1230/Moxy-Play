import { describe, it, expect, beforeEach } from 'vitest';
import { XOMatchCoordinator } from './xoCoordinator.js';
import { InMemoryMatchRepository } from '@moxy-play/shared';

describe('Stage 5 Preflight: Durable Match State & Timeout Recovery', () => {
  let matchRepo: InMemoryMatchRepository;
  let coordinator: XOMatchCoordinator;

  const matchId = '11111111-2222-3333-4444-555555555555';
  const player1 = { id: 'user-p1', displayName: 'Player 1', seat: 0 };
  const player2 = { id: 'user-p2', displayName: 'Player 2', seat: 1 };

  beforeEach(() => {
    matchRepo = new InMemoryMatchRepository();
    coordinator = new XOMatchCoordinator(matchRepo);
  });

  it('Requirement 3.1.1 & 3.1.2: persists match actions durably with authoritative sequence numbers', async () => {
    await coordinator.startMatch({
      matchId,
      roomId: 'room-xo-durable',
      gameId: '10000000-0000-0000-0000-000000000001',
      players: [player1, player2],
      startingPlayerSeat: 0,
    });

    const res = await coordinator.handleAction({
      matchId,
      actorUserId: player1.id,
      actionId: 'act-move-1',
      expectedVersion: 0,
      action: { type: 'PLACE_MARK', cellIndex: 4 },
    });

    expect(res.success).toBe(true);
    expect(res.state?.stateVersion).toBe(1);

    // Verify durable event recorded in matchRepo
    const events = await matchRepo.getEvents(matchId);
    expect(events).toHaveLength(1);
    expect(events[0]?.sequenceNumber).toBe(1);
    expect(events[0]?.actionId).toBe('act-move-1');
    expect(events[0]?.actorUserId).toBe(player1.id);
  });

  it('Requirement 3.1.3: duplicate action IDs cannot apply an action twice (idempotency)', async () => {
    await coordinator.startMatch({
      matchId,
      roomId: 'room-xo-durable',
      gameId: '10000000-0000-0000-0000-000000000001',
      players: [player1, player2],
      startingPlayerSeat: 0,
    });

    await coordinator.handleAction({
      matchId,
      actorUserId: player1.id,
      actionId: 'act-duplicate',
      expectedVersion: 0,
      action: { type: 'PLACE_MARK', cellIndex: 4 },
    });

    // Attempt second move with same actionId
    const dupRes = await coordinator.handleAction({
      matchId,
      actorUserId: player2.id,
      actionId: 'act-duplicate',
      expectedVersion: 1,
      action: { type: 'PLACE_MARK', cellIndex: 0 },
    });

    expect(dupRes.success).toBe(false);
    expect(dupRes.errorCode).toBe('DUPLICATE_ACTION');
  });

  it('Requirement 3.1.4: state-version checks reject stale actions', async () => {
    await coordinator.startMatch({
      matchId,
      roomId: 'room-xo-durable',
      gameId: '10000000-0000-0000-0000-000000000001',
      players: [player1, player2],
      startingPlayerSeat: 0,
    });

    // Expected version 0, but client passes 5
    const res = await coordinator.handleAction({
      matchId,
      actorUserId: player1.id,
      actionId: 'act-stale',
      expectedVersion: 5,
      action: { type: 'PLACE_MARK', cellIndex: 4 },
    });

    expect(res.success).toBe(false);
    expect(res.errorCode).toBe('STALE_STATE');
  });

  it('Requirement 3.1.5 & 3.1.6: match state can be reconstructed after API restart / memory clear', async () => {
    await coordinator.startMatch({
      matchId,
      roomId: 'room-xo-durable',
      gameId: '10000000-0000-0000-0000-000000000001',
      players: [player1, player2],
      startingPlayerSeat: 0,
    });

    await coordinator.handleAction({
      matchId,
      actorUserId: player1.id,
      actionId: 'act-1',
      expectedVersion: 0,
      action: { type: 'PLACE_MARK', cellIndex: 4 },
    });

    await coordinator.handleAction({
      matchId,
      actorUserId: player2.id,
      actionId: 'act-2',
      expectedVersion: 1,
      action: { type: 'PLACE_MARK', cellIndex: 0 },
    });

    // Simulate API restart by wiping in-memory coordinator cache
    coordinator.clear();
    expect(coordinator.getMatch(matchId)).toBeUndefined();

    // Reconstruct state from persisted database events
    const restored = await coordinator.restoreMatch(matchId, [player1, player2]);
    expect(restored).not.toBeNull();
    expect(restored?.stateVersion).toBe(2);
    expect(restored?.board[4]).toBe('X');
    expect(restored?.board[0]).toBe('O');
    expect(restored?.currentTurnPlayerId).toBe(player1.id);
  });

  it('Requirement 3.2: server-authoritative turn timeout recovery and duplicate timeout protection', async () => {
    await coordinator.startMatch({
      matchId,
      roomId: 'room-xo-durable',
      gameId: '10000000-0000-0000-0000-000000000001',
      players: [player1, player2],
      startingPlayerSeat: 0,
    });

    // Process valid timeout for turn 0
    const timeoutRes = await coordinator.applyTimeout({
      matchId,
      deadlineId: 'deadline-1',
      turnVersion: 0,
      timedOutPlayerId: player1.id,
    });

    expect(timeoutRes.success).toBe(true);
    expect(timeoutRes.state?.status).toBe('COMPLETED');
    expect(timeoutRes.state?.outcome?.winnerPlayerId).toBe(player2.id);
    expect(timeoutRes.state?.winnerPlayerId).toBe(player2.id);
    expect(timeoutRes.state?.outcome?.reason).toBe('TIMEOUT');

    // Duplicate timeout for same turn version is rejected
    const dupTimeout = await coordinator.applyTimeout({
      matchId,
      deadlineId: 'deadline-1',
      turnVersion: 0,
      timedOutPlayerId: player1.id,
    });

    expect(dupTimeout.success).toBe(false);
    expect(dupTimeout.errorCode).toBe('MATCH_NOT_ACTIVE');
  });
});
