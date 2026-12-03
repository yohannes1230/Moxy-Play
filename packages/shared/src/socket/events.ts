// Canonical Socket.IO Event Names and Payload Contracts

export interface ClientToServerEvents {
  'game:action': (payload: {
    matchId: string;
    actionId: string;
    expectedVersion: number;
    action: unknown;
  }) => void;

  'matchmaking:queue_join': (payload: { gameSlug: string }) => void;
  'matchmaking:queue_leave': (payload: { gameSlug: string }) => void;
  'matchmaking:ready_confirm': (payload: { matchId: string }) => void;
  'matchmaking:ready_decline': (payload: { matchId: string }) => void;

  'room:join': (payload: { roomId: string; password?: string }) => void;
  'room:leave': (payload: { roomId: string }) => void;

  'match:resync': (payload: { matchId: string; lastKnownVersion?: number }) => void;
  'auth:refresh': (payload: { token: string }) => void;
}

export interface ServerToClientEvents {
  'matchmaking:match_ready': (payload: {
    matchId: string;
    roomId: string;
    gameSlug: string;
    rulesetVersion: string;
    players: unknown[];
    initialState: unknown;
  }) => void;
  'game:action_accepted': (payload: {
    matchId: string;
    actionId: string;
    newVersion: number;
  }) => void;

  'game:action_rejected': (payload: {
    matchId: string;
    actionId: string;
    code: string;
    message: string;
  }) => void;

  'game:state_updated': (payload: {
    matchId: string;
    stateVersion: number;
    publicState: unknown;
  }) => void;

  'game:private_state_updated': (payload: { matchId: string; privateState: unknown }) => void;

  'game:timer_updated': (payload: {
    matchId: string;
    deadlineAtMs: number;
    remainingMs: number;
  }) => void;

  'game:completed': (payload: { matchId: string; result: unknown; finalState: unknown }) => void;

  'session:expiring': (payload: { expiresAtMs: number; remainingSeconds: number }) => void;
  'auth:refreshed': (payload: { expiresAtMs: number }) => void;

  'matchmaking:match_found': (payload: { matchId: string; deadlineMs: number }) => void;

  'matchmaking:ready_check_state': (payload: {
    matchId: string;
    readyPlayers: number;
    totalPlayers: number;
  }) => void;

  'matchmaking:ready_check_cancelled': (payload: { matchId: string; reason: string }) => void;

  'matchmaking:queue_status': (payload: {
    gameSlug: string;
    playersInQueue: number;
    waitTimeSec: number;
  }) => void;

  'room:state_updated': (payload: {
    roomId: string;
    roomVersion: number;
    players: unknown[];
    status: string;
  }) => void;

  'match:resync_state': (payload: {
    matchId: string;
    stateVersion: number;
    fullState: unknown;
  }) => void;
}
