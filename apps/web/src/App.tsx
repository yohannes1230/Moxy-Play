import React, { useState, useEffect, useCallback } from 'react';
import { Header } from './components/Header.js';
import { MockAuthBadge } from './components/MockAuthBadge.js';
import { GameCard, type GameInfo } from './components/GameCard.js';
import { OnboardingModal } from './components/OnboardingModal.js';
import { ProfileModal } from './components/ProfileModal.js';
import { Sparkles, Trophy, Loader2, AlertCircle } from 'lucide-react';
import {
  loginWithTelegram,
  loginWithDevMock,
  getLobbyData,
  getPlayerProfile,
  updatePlayerProfile,
  acceptOnboardingTerms,
  requestAccountDeletion,
  type LobbyResponse,
  type PlayerProfileResponse,
} from './api/client.js';

export const App: React.FC = () => {
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [lobbyData, setLobbyData] = useState<LobbyResponse | null>(null);
  const [profileData, setProfileData] = useState<PlayerProfileResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDevMock, setIsDevMock] = useState(false);

  const [selectedGame, setSelectedGame] = useState<GameInfo | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);

  // Authenticate and load lobby
  const initializeAuth = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      let token: string | null = null;
      let mock = false;

      // 1. Check for real Telegram WebApp environment
      const tg = (
        window as unknown as {
          Telegram?: {
            WebApp?: {
              initData?: string;
              ready?: () => void;
              expand?: () => void;
            };
          };
        }
      ).Telegram?.WebApp;

      if (tg?.ready) {
        tg.ready();
        tg.expand?.();
      }

      if (tg?.initData && tg.initData.length > 0) {
        const authRes = await loginWithTelegram(tg.initData);
        token = authRes.token;
      } else if (import.meta.env.DEV) {
        // 2. Development Mock Auth fallback
        mock = true;
        const mockRes = await loginWithDevMock(1);
        token = mockRes.token;
      } else {
        throw new Error('Telegram WebApp context required. Please launch from @MOXYPLAYBot.');
      }

      setSessionToken(token);
      setIsDevMock(mock);

      // 3. Fetch Lobby Data
      const lobby = await getLobbyData(token);
      setLobbyData(lobby);
    } catch (err) {
      console.error('[MoxyPlay] Initialization error:', err);
      setError(err instanceof Error ? err.message : 'Failed to connect to Moxy Play');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    initializeAuth();
  }, [initializeAuth]);

  // Handle Terms Acceptance
  const handleAcceptTerms = async () => {
    if (!sessionToken) return;
    await acceptOnboardingTerms(sessionToken, 'TERMS_DRAFT_2026_V1');
    // Refresh lobby and profile
    const updatedLobby = await getLobbyData(sessionToken);
    setLobbyData(updatedLobby);
  };

  // Open Profile View
  const handleOpenProfile = async () => {
    if (!sessionToken) return;
    try {
      const p = await getPlayerProfile(sessionToken);
      setProfileData(p);
      setShowProfileModal(true);
    } catch (err) {
      console.error('[MoxyPlay] Failed to load profile:', err);
    }
  };

  // Update Profile
  const handleUpdateProfile = async (data: { displayName?: string; locale?: string }) => {
    if (!sessionToken) return;
    const updated = await updatePlayerProfile(sessionToken, data);
    setProfileData(updated);
    if (lobbyData) {
      setLobbyData({
        ...lobbyData,
        player: {
          ...lobbyData.player,
          displayName: updated.displayName,
          locale: updated.locale,
        },
      });
    }
  };

  // Request Deletion
  const handleRequestDeletion = async () => {
    if (!sessionToken) return;
    await requestAccountDeletion(sessionToken);
    const updatedLobby = await getLobbyData(sessionToken);
    setLobbyData(updatedLobby);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-950 text-white space-y-4">
        <Loader2 className="w-8 h-8 text-purple-500 animate-spin" />
        <p className="text-sm text-slate-400 font-medium">Entering Moxy Play Arena...</p>
      </div>
    );
  }

  if (error || !lobbyData) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-950 text-white p-6 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center border border-rose-500/30">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-white">Connection Error</h2>
        <p className="text-xs text-slate-400 max-w-sm">
          {error || 'Unable to connect to game services.'}
        </p>
        <button
          onClick={initializeAuth}
          className="py-2.5 px-5 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white shadow-lg transition"
        >
          Try Again
        </button>
      </div>
    );
  }

  const { player, catalogue, onboarding } = lobbyData;
  const showOnboarding = !onboarding.isComplete;

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <MockAuthBadge isDevMock={isDevMock} mockUsername={player.telegramUsername ?? undefined} />
      <Header
        displayName={player.displayName}
        avatarUrl={player.avatarUrl}
        status={player.status}
        onOpenProfile={handleOpenProfile}
      />

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-6 space-y-6">
        {/* Banner */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-purple-900/60 via-slate-900/80 to-slate-900 border border-purple-500/20 p-5 shadow-xl">
          <div className="relative z-10 space-y-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-xs font-medium border border-purple-500/30">
              <Sparkles className="w-3.5 h-3.5 text-purple-400" />
              <span>100% Free-to-Play</span>
            </div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              Welcome to Moxy Play, {player.displayName}!
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed max-w-md">
              Authentication and player baseline are active. Real-time multiplayer rooms, private
              invites, and matchmaking launch in Stage 4.
            </p>
          </div>
          <div className="absolute right-3 -bottom-2 text-7xl opacity-15 select-none pointer-events-none">
            🎮
          </div>
        </section>

        {/* Catalog Section */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-purple-400" />
              <h2 className="font-semibold text-sm text-slate-200 uppercase tracking-wider">
                Game Catalog
              </h2>
            </div>
            <span className="text-xs text-slate-500">{catalogue.length} Games</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {catalogue.map((game) => (
              <GameCard
                key={game.slug}
                game={{
                  slug: game.slug,
                  name: game.name,
                  category: game.category,
                  description: game.description,
                  players: game.players,
                  icon: game.icon,
                  color: game.color,
                  status: 'coming_soon',
                }}
                onSelect={(g) => setSelectedGame(g)}
              />
            ))}
          </div>
        </section>

        {/* Selected Game Modal */}
        {selectedGame && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl animate-in fade-in slide-in-from-bottom duration-200">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="text-3xl">{selectedGame.icon}</span>
                  <div>
                    <h3 className="font-bold text-lg text-white">{selectedGame.name}</h3>
                    <p className="text-xs text-slate-400">{selectedGame.players}</p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setSelectedGame(null);
                    setActionNotice(null);
                  }}
                  className="w-8 h-8 rounded-full bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-sm"
                  aria-label="Close modal"
                >
                  ✕
                </button>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{selectedGame.description}</p>

              {actionNotice && (
                <div className="p-3 rounded-xl bg-purple-950/60 border border-purple-500/30 text-purple-200 text-xs flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-purple-400 shrink-0" />
                  <span>{actionNotice}</span>
                </div>
              )}

              <div className="pt-2 flex flex-col gap-2">
                <button
                  onClick={() => setActionNotice('Multiplayer matchmaking arrives in Stage 4!')}
                  className="w-full py-3 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 active:scale-[0.98] transition font-semibold text-sm text-white shadow-lg shadow-purple-600/30"
                >
                  Find Quick Match (Stage 4)
                </button>
                <button
                  onClick={() => setActionNotice('Private room lobbies arrive in Stage 4!')}
                  className="w-full py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] transition font-semibold text-sm text-slate-200 border border-slate-700"
                >
                  Create Private Room (Stage 4)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Onboarding Modal */}
        {showOnboarding && (
          <OnboardingModal
            termsPlaceholder={onboarding.termsNoticePlaceholder}
            onAccept={handleAcceptTerms}
          />
        )}

        {/* Profile & Settings Modal */}
        {showProfileModal && profileData && (
          <ProfileModal
            profile={profileData}
            onClose={() => setShowProfileModal(false)}
            onUpdate={handleUpdateProfile}
            onRequestDeletion={handleRequestDeletion}
          />
        )}
      </main>
    </div>
  );
};
