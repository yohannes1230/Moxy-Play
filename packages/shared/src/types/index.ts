export type UserStatus =
  'NEW' | 'TERMS_PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DELETION_PENDING' | 'DELETED';
export type PhoneVerificationStatus = 'PENDING' | 'VERIFIED' | 'FAILED' | 'REVOKED';
export type GameCategory = 'BOARD' | 'STRATEGY' | 'QUICK' | 'PARTY' | 'CARD';
export type RoomStatus =
  'WAITING' | 'READY' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
export type RoomVisibility = 'PUBLIC' | 'PRIVATE';
export type RoomPlayerStatus = 'JOINED' | 'READY' | 'PLAYING' | 'LEFT' | 'DISCONNECTED';
export type MatchStatus = 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | 'DISPUTED';
export type ActorType = 'PLAYER' | 'SYSTEM';

export interface PlayerRef {
  readonly id: string;
  readonly telegramUserId: number;
  readonly displayName: string;
  readonly avatarUrl?: string | null;
  readonly seat: number;
}

export interface GameSetup {
  readonly rulesetVersion: string;
  readonly turnTimeoutSeconds: number;
  readonly customOptions?: Record<string, unknown>;
}

export interface GameOutcome {
  readonly winnerPlayerId?: string | null; // null for draw
  readonly isDraw: boolean;
  readonly scores?: Record<string, number>;
  readonly reason: 'WIN' | 'DRAW' | 'RESIGN' | 'TIMEOUT' | 'ABANDON';
  readonly completedAtMs: number;
}

export interface DeadlineSpec {
  readonly matchId: string;
  readonly deadlineId: string;
  readonly deadlineAtMs: number;
  readonly targetPlayerId?: string;
  readonly policy: 'AUTO_PASS' | 'FORFEIT' | 'RESOLVE_DEFAULT' | 'END_MATCH';
}

export interface StandardErrorResponse {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId?: string;
  };
}
