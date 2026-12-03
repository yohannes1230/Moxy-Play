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

export const ACTIVE_TERMS_POLICY_VERSION = 'TERMS_DRAFT_2026_V1';

export interface PlayerStatsAggregate {
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface PlayerProfileDto {
  id: string; // UUID
  telegramUsername: string | null;
  displayName: string;
  avatarUrl: string | null;
  status: UserStatus;
  locale: string;
  createdAt: Date;
  lastSeenAt: Date;
  deletionRequestedAt?: Date | null;
  deletionScheduledAt?: Date | null;
  stats?: PlayerStatsAggregate;
}

export interface PublicPlayerProfileDto {
  id: string; // UUID
  displayName: string;
  telegramUsername: string | null;
  avatarUrl: string | null;
  status: UserStatus;
  createdAt: Date;
  stats: PlayerStatsAggregate;
}

export interface AuthResponseDto {
  token: string;
  user: PlayerProfileDto;
  isNew: boolean;
  isDevMock?: boolean;
}

export interface PlayerRef {
  readonly id: string;
  readonly displayName: string;
  readonly telegramUsername?: string | null;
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

export interface MatchTimerScheduleInput {
  readonly matchId: string;
  readonly deadlineId: string;
  readonly turnVersion: number;
  readonly deadlineAtMs: number;
  readonly targetPlayerId?: string;
  readonly policy: 'AUTO_PASS' | 'FORFEIT' | 'RESOLVE_DEFAULT' | 'END_MATCH';
}

export type TimerJobStatus = 'active_or_pending' | 'failed' | 'missing';

export interface FailedTimerJobInfo {
  readonly reason: string;
  readonly attemptsMade?: number;
  readonly isUnrecoverable?: boolean;
}

export interface IMatchTimerScheduler {
  scheduleTimer(input: MatchTimerScheduleInput): Promise<void>;
  cancelTimer(matchId: string, deadlineId: string, turnVersion: number): Promise<void>;
  hasTimer?(matchId: string, deadlineId: string, turnVersion: number): Promise<boolean>;
  getTimerJobState?(
    matchId: string,
    deadlineId: string,
    turnVersion: number
  ): Promise<TimerJobStatus>;
  getFailedTimerInfo?(
    matchId: string,
    deadlineId: string,
    turnVersion: number
  ): Promise<FailedTimerJobInfo | null>;
  requeueFailedTimer?(
    matchId: string,
    deadlineId: string,
    turnVersion: number,
    options?: { delayMs?: number; maxGenerations?: number }
  ): Promise<{ requeued: boolean; generation: number }>;
}

export const MATCH_EVENTS_CHANNEL = 'moxy:match:events' as const;

export interface MatchTimeoutPubSubEvent {
  readonly type: 'TIMEOUT_APPLIED' | 'MATCH_DISPUTED';
  readonly matchId: string;
  readonly stateVersion: number;
  readonly status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED' | 'DISPUTED';
  readonly outcome: GameOutcome | null;
}

export interface StandardErrorResponse {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId?: string;
  };
}
