import { describe, it, expect } from 'vitest';
import { MultiGameMatchCoordinator } from './multiGameCoordinator.js';
import { InMemoryMatchRepository } from '@moxy-play/shared';
import type { LudoState, ChessState } from '@moxy-play/game-engine';

describe('Multi-Game Authoritative Event Sourcing & Durable State Recovery', () => {
  it('deterministically recovers Ludo match state with exact dice rolls and token locations', async () => {
    const matchRepo = new InMemoryMatchRepository();
    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);

    const matchId = '20000000-0000-0000-0000-000000000001';
    const p1 = { id: 'usr-ludo-1', seat: 0, displayName: 'Ludo P1' };
    const p2 = { id: 'usr-ludo-2', seat: 1, displayName: 'Ludo P2' };

    await coordinator1.startMatch({
      matchId,
      gameSlug: 'ludo',
      rulesetVersion: 'quick-2p-v1',
      players: [p1, p2],
      roomId: 'room-ludo-1',
      gameId: '10000000-0000-0000-0000-000000000002',
      startingPlayerSeat: 0,
    });

    // 1. Roll dice (rolling a 6 exits yard)
    const rollResult = await coordinator1.handleAction({
      matchId,
      actorUserId: p1.id,
      actionId: 'act-roll-1',
      expectedVersion: 0,
      action: { type: 'ROLL_DICE' },
    });
    expect(rollResult.success).toBe(true);

    const originalState = coordinator1.getMatch(matchId)!.state as LudoState;
    expect(originalState.stateVersion).toBe(1);

    // 2. Recreate coordinator with fresh memory, simulating server reboot
    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    expect(coordinator2.getMatch(matchId)).toBeUndefined();

    // 3. Restore match from event log in repository
    const restoredMatch = await coordinator2.restoreMatch(matchId);
    expect(restoredMatch).toBeDefined();

    const restoredState = restoredMatch!.state as LudoState;
    expect(restoredState.matchId).toBe(matchId);
    expect(restoredState.stateVersion).toBe(originalState.stateVersion);
    expect(restoredState.currentTurnPlayerId).toBe(originalState.currentTurnPlayerId);
    expect(restoredState.currentDice).toBe(originalState.currentDice);
    expect(restoredState.waitingForMove).toBe(originalState.waitingForMove);
    expect(restoredState.players[0]!.tokens).toEqual(originalState.players[0]!.tokens);
    expect(restoredState.players[1]!.tokens).toEqual(originalState.players[1]!.tokens);
  });

  it('deterministically recovers Chess match state with exact moves, FEN, and turn clocks', async () => {
    const matchRepo = new InMemoryMatchRepository();
    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);

    const matchId = '20000000-0000-0000-0000-000000000002';
    const p1 = { id: 'usr-chess-1', seat: 0, displayName: 'White Player' };
    const p2 = { id: 'usr-chess-2', seat: 1, displayName: 'Black Player' };

    await coordinator1.startMatch({
      matchId,
      gameSlug: 'chess',
      rulesetVersion: 'standard-fide-v1',
      players: [p1, p2],
      roomId: 'room-chess-1',
      gameId: '10000000-0000-0000-0000-000000000003',
      startingPlayerSeat: 0,
    });

    // 1. White plays e4 (e2 to e4)
    const move1 = await coordinator1.handleAction({
      matchId,
      actorUserId: p1.id,
      actionId: 'chess-act-1',
      expectedVersion: 0,
      action: { type: 'MOVE', from: 'e2', to: 'e4' },
    });
    expect(move1.success).toBe(true);

    // 2. Black plays e5 (e7 to e5)
    const move2 = await coordinator1.handleAction({
      matchId,
      actorUserId: p2.id,
      actionId: 'chess-act-2',
      expectedVersion: 1,
      action: { type: 'MOVE', from: 'e7', to: 'e5' },
    });
    expect(move2.success).toBe(true);

    const originalState = coordinator1.getMatch(matchId)!.state as ChessState;
    expect(originalState.stateVersion).toBe(2);
    expect(originalState.currentTurnPlayerId).toBe(p1.id); // White's turn again

    // 3. Recreate coordinator from scratch and restore
    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    const restoredMatch = await coordinator2.restoreMatch(matchId);
    expect(restoredMatch).toBeDefined();

    const restoredState = restoredMatch!.state as ChessState;
    expect(restoredState.stateVersion).toBe(2);
    expect(restoredState.fen).toBe(originalState.fen);
    expect(restoredState.moveHistory).toEqual(originalState.moveHistory);
    expect(restoredState.currentTurnPlayerId).toBe(p1.id);
  });

  it('rejects stale action envelopes after durable state recovery', async () => {
    const matchRepo = new InMemoryMatchRepository();
    const coordinator1 = new MultiGameMatchCoordinator(matchRepo);

    const matchId = '20000000-0000-0000-0000-000000000003';
    const p1 = { id: 'usr-c4-1', seat: 0, displayName: 'C4 P1' };
    const p2 = { id: 'usr-c4-2', seat: 1, displayName: 'C4 P2' };

    await coordinator1.startMatch({
      matchId,
      gameSlug: 'connect-four',
      rulesetVersion: 'standard-7x6-v1',
      players: [p1, p2],
      roomId: 'room-c4-1',
      gameId: '10000000-0000-0000-0000-000000000004',
      startingPlayerSeat: 0,
    });

    // Make 2 moves
    await coordinator1.handleAction({
      matchId,
      actorUserId: p1.id,
      actionId: 'c4-act-1',
      expectedVersion: 0,
      action: { type: 'DROP_DISC', column: 3 },
    });

    await coordinator1.handleAction({
      matchId,
      actorUserId: p2.id,
      actionId: 'c4-act-2',
      expectedVersion: 1,
      action: { type: 'DROP_DISC', column: 3 },
    });

    // Recreate and restore
    const coordinator2 = new MultiGameMatchCoordinator(matchRepo);
    await coordinator2.restoreMatch(matchId);

    // Attempt action with expectedVersion: 0 (stale, current is 2)
    const staleResult = await coordinator2.handleAction({
      matchId,
      actorUserId: p1.id,
      actionId: 'c4-act-stale',
      expectedVersion: 0,
      action: { type: 'DROP_DISC', column: 4 },
    });

    expect(staleResult.success).toBe(false);
    expect(staleResult.errorCode).toBe('STALE_STATE');
  });
});
