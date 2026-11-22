export interface AuthResponse {
  token: string;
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

export interface LobbyGameItem {
  slug: string;
  name: string;
  category: string;
  description: string;
  players: string;
  icon: string;
  color: string;
  status: 'PLANNED' | 'AVAILABLE';
  isPlayable: boolean;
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
    termsNoticePlaceholder: string;
  };
  platform: {
    monetizationEnabled: boolean;
    version: string;
  };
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
