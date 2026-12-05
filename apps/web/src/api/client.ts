export interface AuthResponse {
  token: string;
  refreshToken?: string;
  expiresIn?: number;
  user: {
    id: string;
    telegramUsername: string | null;
    displayName: string;
    avatarUrl: string | null;
    status: 'NEW' | 'TERMS_PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DELETION_PENDING' | 'DELETED';
    locale: string;
  };
  isNew?: boolean;
  isDevMock?: boolean;
}

export interface PlayerProfileResponse {
  id: string;
  telegramUsername: string | null;
  displayName: string;
  avatarUrl: string | null;
  status: 'NEW' | 'TERMS_PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DELETION_PENDING' | 'DELETED';
  locale: string;
  createdAt: string;
  lastSeenAt: string;
  deletionRequestedAt?: string | null;
  deletionScheduledAt?: string | null;
  stats?: {
    gamesPlayed: number;
    wins: number;
    losses: number;
    draws: number;
  };
}

export type GameAvailabilityStatus =
  | 'AVAILABLE'
  | 'TEMPORARILY_DISABLED'
  | 'COMING_SOON'
  | 'UNAVAILABLE_CONFIG'
  | 'UNAVAILABLE_OPERATIONAL'
  | 'PLANNED';

export interface LobbyGameItem {
  id?: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  players: string;
  icon: string;
  color: string;
  status: GameAvailabilityStatus;
  isPlayable: boolean;
  statusLabel?: string;
  unavailableReason?: string;
}

export interface LobbyResponse {
  player: {
    id: string;
    displayName: string;
    telegramUsername: string | null;
    avatarUrl: string | null;
    status: 'NEW' | 'TERMS_PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DELETION_PENDING' | 'DELETED';
    locale: string;
    stats?: {
      gamesPlayed: number;
      wins: number;
      losses: number;
      draws: number;
    };
  };
  catalogue: LobbyGameItem[];
  onboarding: {
    isComplete: boolean;
    requiredAction: 'ACCEPT_TERMS' | 'ACCOUNT_SUSPENDED' | 'NONE';
    termsVersion: string;
    termsUrl?: string | null;
    privacyUrl?: string | null;
    termsNotice?: string;
  };
  platform: {
    monetizationEnabled: boolean;
    version: string;
  };
}

export interface RoomPlayerDto {
  roomId: string;
  userId: string;
  displayName: string;
  telegramUsername: string | null;
  avatarUrl: string | null;
  seat: number;
  status: string;
  joinedAt: string;
  leftAt: string | null;
}

export interface RoomDto {
  id: string;
  gameId: string;
  hostUserId: string;
  status: 'WAITING' | 'READY' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
  visibility: 'PUBLIC' | 'PRIVATE';
  maxPlayers: number;
  roomVersion: number;
  expiresAt: string;
  createdAt: string;
  startedAt?: string | null;
  endedAt?: string | null;
  gameSlug: string;
  gameName: string;
  players: RoomPlayerDto[];
}

export interface CreateRoomResponse {
  room: RoomDto;
  roomCode: string;
  inviteToken: string;
}

export interface JoinRoomResponse {
  success: boolean;
  seat?: number;
  room?: RoomDto;
}

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly isTransient: boolean;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.isTransient = status === 408 || status === 429 || status >= 500;
  }
}

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

export async function loginWithTelegram(initData: string): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE}/auth/telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData }),
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Authentication failed (${res.status})`);
  }
  return res.json();
}

export async function loginWithDevMock(mockUserIndex = 1): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE}/auth/dev-mock?mockUser=${mockUserIndex}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Dev mock login failed (${res.status})`);
  }
  return res.json();
}

export async function refreshSessionToken(refreshToken: string): Promise<AuthResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errorJson = await res.json().catch(() => ({}));
      const code = errorJson?.error?.code || 'AUTH_REFRESH_FAILED';
      throw new ApiRequestError(
        `${code}: ${errorJson?.error?.message || 'Session refresh failed'}`,
        res.status,
        code
      );
    }
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function getLobbyData(token: string): Promise<LobbyResponse> {
  const res = await fetch(`${API_BASE}/lobby`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to fetch lobby (${res.status})`);
  }
  return res.json();
}

export async function getPlayerProfile(token: string): Promise<PlayerProfileResponse> {
  const res = await fetch(`${API_BASE}/players/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to fetch profile (${res.status})`);
  }
  return res.json();
}

export async function updatePlayerProfile(
  token: string,
  data: { displayName?: string; locale?: string }
): Promise<PlayerProfileResponse> {
  const res = await fetch(`${API_BASE}/players/me`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to update profile (${res.status})`);
  }
  return res.json();
}

export async function acceptOnboardingTerms(
  token: string,
  policyVersion = 'TERMS_DRAFT_2026_V1'
): Promise<{ success: boolean; status: string }> {
  const res = await fetch(`${API_BASE}/players/me/accept-terms`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ acceptedTerms: true, acceptedPrivacy: true, policyVersion }),
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to accept terms (${res.status})`);
  }
  return res.json();
}

export async function requestAccountDeletion(
  token: string,
  reason?: string
): Promise<{ success: boolean; status: string; message: string; scheduledAt?: string }> {
  const res = await fetch(`${API_BASE}/players/me/request-deletion`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ confirmation: 'DELETE_MY_ACCOUNT', reason }),
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to request deletion (${res.status})`);
  }
  return res.json();
}

export async function cancelAccountDeletion(
  token: string
): Promise<{ success: boolean; status: string; message: string; user?: PlayerProfileResponse }> {
  const res = await fetch(`${API_BASE}/players/me/cancel-deletion`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ confirmation: 'CANCEL_DELETION' }),
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to cancel deletion (${res.status})`);
  }
  return res.json();
}

export async function createRoom(
  token: string,
  data: {
    gameSlug: string;
    visibility?: 'PUBLIC' | 'PRIVATE';
    maxPlayers?: number;
    durationMinutes?: number;
  }
): Promise<CreateRoomResponse> {
  const res = await fetch(`${API_BASE}/rooms`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to create room (${res.status})`);
  }
  return res.json();
}

export async function listPublicRooms(
  token: string,
  gameSlug?: string
): Promise<{ rooms: RoomDto[] }> {
  const query = gameSlug ? `?gameSlug=${encodeURIComponent(gameSlug)}` : '';
  const res = await fetch(`${API_BASE}/rooms/public${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to list public rooms (${res.status})`);
  }
  return res.json();
}

export async function getRoom(token: string, roomId: string): Promise<{ room: RoomDto }> {
  const res = await fetch(`${API_BASE}/rooms/${roomId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to get room (${res.status})`);
  }
  return res.json();
}

export async function joinRoom(
  token: string,
  data: { roomId?: string; roomCode?: string; inviteToken?: string }
): Promise<JoinRoomResponse> {
  const res = await fetch(`${API_BASE}/rooms/join`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to join room (${res.status})`);
  }
  return res.json();
}

export async function leaveRoom(
  token: string,
  roomId: string
): Promise<{ success: boolean; room?: RoomDto }> {
  const res = await fetch(`${API_BASE}/rooms/${roomId}/leave`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to leave room (${res.status})`);
  }
  return res.json();
}

export async function cancelRoom(
  token: string,
  roomId: string
): Promise<{ success: boolean; room?: RoomDto }> {
  const res = await fetch(`${API_BASE}/rooms/${roomId}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to cancel room (${res.status})`);
  }
  return res.json();
}

export async function resolveInviteToken(
  token: string,
  inviteToken: string
): Promise<{ room: RoomDto }> {
  const res = await fetch(`${API_BASE}/rooms/invite/${inviteToken}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    throw new Error(errorJson?.error?.message || `Failed to resolve invite token (${res.status})`);
  }
  return res.json();
}
