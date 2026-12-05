import React, { useState, useEffect, useCallback, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { Header } from './components/Header.js';
import { MockAuthBadge } from './components/MockAuthBadge.js';
import { GameCard, type GameInfo } from './components/GameCard.js';
import { OnboardingModal } from './components/OnboardingModal.js';
import { ProfileModal } from './components/ProfileModal.js';
import { CreateRoomModal } from './components/CreateRoomModal.js';
import { JoinRoomModal } from './components/JoinRoomModal.js';
import { RoomLobbyView } from './components/RoomLobbyView.js';
import { ReadyCheckModal } from './components/ReadyCheckModal.js';
import { ReconnectBanner } from './components/ReconnectBanner.js';
import { ActiveMatchView } from './components/ActiveMatchView.js';
import {
  Sparkles,
  Trophy,
  Loader2,
  AlertCircle,
  PlusCircle,
  LogIn,
  Users,
  Play,
} from 'lucide-react';
import {
  loginWithTelegram,
  loginWithDevMock,
  refreshSessionToken,
  getLobbyData,
  getPlayerProfile,
  updatePlayerProfile,
  acceptOnboardingTerms,
  requestAccountDeletion,
  type LobbyResponse,
  type PlayerProfileResponse,
  type RoomDto,
} from './api/client.js';
import { SessionManager } from './session/sessionManager.js';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:3000';

export const App: React.FC = () => {
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [lobbyData, setLobbyData] = useState<LobbyResponse | null>(null);
  const [profileData, setProfileData] = useState<PlayerProfileResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDevMock, setIsDevMock] = useState(false);

  // Modals & Navigation
  const [selectedGame, setSelectedGame] = useState<GameInfo | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showCreateRoomModal, setShowCreateRoomModal] = useState(false);
  const [showJoinRoomModal, setShowJoinRoomModal] = useState(false);

  // Real-Time Socket & Presence State
  const socketRef = useRef<Socket | null>(null);
  const sessionManagerRef = useRef<SessionManager | null>(null);
  const activeMatchRef = useRef<{ matchId: string; gameSlug: string } | null>(null);
  const [socketConnected, setSocketConnected] = useState(true);
  const [socketReconnecting, setSocketReconnecting] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Room Management State
  const [activeRoom, setActiveRoom] = useState<RoomDto | null>(null);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [activeInviteToken, setActiveInviteToken] = useState<string | null>(null);

  // Matchmaking State
  const [searchingQueue, setSearchingQueue] = useState<{
    gameSlug: string;
    playersInQueue: number;
    waitTimeSec: number;
  } | null>(null);

  // 5-Second Ready Check State
  const [readyCheck, setReadyCheck] = useState<{
    matchId: string;
    deadlineMs: number;
    readyPlayers: number;
    totalPlayers: number;
    hasConfirmed: boolean;
  } | null>(null);

  // Active Match Arena State
  const [activeMatch, setActiveMatch] = useState<{ matchId: string; gameSlug: string } | null>(
    null
  );
  const matchedGameSlugRef = useRef<string>('xo');

  // Authenticate and load lobby
  const initializeAuth = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      let token: string | null = null;
      let refreshToken = '';
      let expiresIn = 900;
      let mock = false;

      // 1. Check for real Telegram WebApp environment
      const tg = (
        window as unknown as {
          Telegram?: {
            WebApp?: {
              initData?: string;
              ready?: () => void;
              expand?: () => void;
              close?: () => void;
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
        refreshToken = authRes.refreshToken || '';
        expiresIn = authRes.expiresIn ?? 900;
      } else if (import.meta.env.DEV) {
        mock = true;
        const mockRes = await loginWithDevMock(1);
        token = mockRes.token;
        refreshToken = mockRes.refreshToken || '';
        expiresIn = mockRes.expiresIn ?? 900;
      } else {
        throw new Error('Telegram WebApp context required. Please launch from @MOXYPLAYBot.');
      }

      setSessionToken(token);
      setSessionExpired(false);
      setIsDevMock(mock);

      sessionManagerRef.current?.dispose();
      if (refreshToken) {
        const manager = new SessionManager({
          refreshFn: async (rt) => {
            const res = await refreshSessionToken(rt);
            return {
              token: res.token,
              refreshToken: res.refreshToken || rt,
              expiresIn: res.expiresIn ?? 900,
            };
          },
          reauthTelegramFn: async () => {
            if (tg?.initData && tg.initData.length > 0) {
              const res = await loginWithTelegram(tg.initData);
              if (res.refreshToken) {
                return {
                  token: res.token,
                  refreshToken: res.refreshToken,
                  expiresIn: res.expiresIn ?? 900,
                };
              }
            }
            return null;
          },
          onTokenRefreshed: (nextToken) => {
            setSessionExpired(false);
            const activeSock = socketRef.current;
            if (activeSock) {
              activeSock.auth = { token: nextToken };
              if (activeSock.connected) {
                activeSock.emit('auth:refresh', { token: nextToken });
              } else {
                activeSock.connect();
              }
            }
          },
          onSessionExpired: () => {
            setSessionExpired(true);
            setSocketConnected(false);
            setSocketReconnecting(false);
          },
          onReconnecting: () => {
            setSocketReconnecting(true);
          },
        });
        manager.setSession({ token, refreshToken, expiresIn });
        sessionManagerRef.current = manager;
      }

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

  useEffect(() => {
    activeMatchRef.current = activeMatch;
  }, [activeMatch]);

  // Setup Real-Time Socket.IO connection
  useEffect(() => {
    if (!sessionToken) return;

    const socket = io(SOCKET_URL, {
      auth: { token: sessionToken },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      setSocketReconnecting(false);
      setSessionExpired(false);

      // If already in an active room, rejoin room socket channel
      if (activeRoom) {
        socket.emit('room:join', { roomId: activeRoom.id });
      }
      if (activeMatchRef.current) {
        socket.emit('match:resync', {
          matchId: activeMatchRef.current.matchId,
          lastKnownVersion: 0,
        });
      }
    });

    socket.on('connect_error', () => {
      setSocketConnected(false);
      setSocketReconnecting(true);
      void sessionManagerRef.current?.refreshNow();
    });

    socket.on('session:expiring', () => {
      void sessionManagerRef.current?.refreshNow();
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
      setSocketReconnecting(true);
    });

    socket.on(
      'room:state_updated',
      (data: { roomId: string; roomVersion: number; players: unknown[]; status: string }) => {
        setActiveRoom((prev) => {
          if (!prev || prev.id !== data.roomId) return prev;
          return {
            ...prev,
            roomVersion: data.roomVersion,
            status: data.status as RoomDto['status'],
            players: data.players as RoomDto['players'],
          };
        });
      }
    );

    socket.on(
      'matchmaking:queue_status',
      (data: { gameSlug: string; playersInQueue: number; waitTimeSec: number }) => {
        setSearchingQueue({
          gameSlug: data.gameSlug,
          playersInQueue: data.playersInQueue,
          waitTimeSec: data.waitTimeSec,
        });
      }
    );

    socket.on('matchmaking:match_found', (data: { matchId: string; deadlineMs: number }) => {
      setSearchingQueue(null);
      setReadyCheck({
        matchId: data.matchId,
        deadlineMs: data.deadlineMs,
        readyPlayers: 0,
        totalPlayers: 2,
        hasConfirmed: false,
      });
    });

    socket.on(
      'matchmaking:ready_check_state',
      (data: { matchId: string; readyPlayers: number; totalPlayers: number }) => {
        setReadyCheck((prev) => {
          if (!prev || prev.matchId !== data.matchId) return prev;
          return {
            ...prev,
            readyPlayers: data.readyPlayers,
            totalPlayers: data.totalPlayers,
          };
        });
      }
    );

    socket.on(
      'matchmaking:match_ready',
      (data: {
        matchId: string;
        roomId: string;
        gameSlug: string;
        rulesetVersion: string;
        players: unknown[];
        initialState: unknown;
      }) => {
        setSearchingQueue(null);
        setReadyCheck(null);
        setActiveMatch({ matchId: data.matchId, gameSlug: data.gameSlug });
      }
    );

    socket.on('matchmaking:ready_check_cancelled', () => {
      setReadyCheck(null);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      sessionManagerRef.current?.dispose();
    };
  }, [sessionToken]);

  // Handle Matchmaking Quick Join
  const handleStartMatchmaking = (gameSlug: string) => {
    if (!socketRef.current) return;
    matchedGameSlugRef.current = gameSlug;
    socketRef.current.emit('matchmaking:queue_join', { gameSlug });
    setSearchingQueue({
      gameSlug,
      playersInQueue: 1,
      waitTimeSec: 5,
    });
    setSelectedGame(null);
  };

  // Launch Server-Authoritative Match Session via Matchmaking Queue
  const handleStartInstantMatch = (gameSlug: string) => {
    handleStartMatchmaking(gameSlug);
  };

  // Handle Matchmaking Leave
  const handleCancelMatchmaking = () => {
    if (!socketRef.current) return;
    socketRef.current.emit('matchmaking:queue_leave', { gameSlug: searchingQueue?.gameSlug ?? '' });
    setSearchingQueue(null);
  };

  // Ready Check Confirm
  const handleConfirmReadyCheck = () => {
    if (!socketRef.current || !readyCheck) return;
    socketRef.current.emit('matchmaking:ready_confirm', { matchId: readyCheck.matchId });
    setReadyCheck((prev) => (prev ? { ...prev, hasConfirmed: true } : null));
  };

  // Ready Check Decline
  const handleDeclineReadyCheck = () => {
    if (!socketRef.current || !readyCheck) return;
    socketRef.current.emit('matchmaking:ready_decline', { matchId: readyCheck.matchId });
    setReadyCheck(null);
  };

  // Room Creation Handler
  const handleRoomCreated = (room: RoomDto, roomCode: string, inviteToken: string) => {
    setActiveRoom(room);
    setActiveRoomCode(roomCode);
    setActiveInviteToken(inviteToken);
    setShowCreateRoomModal(false);
    setSelectedGame(null);

    // Join room channel via socket
    if (socketRef.current) {
      socketRef.current.emit('room:join', { roomId: room.id });
    }
  };

  // Room Join Handler
  const handleRoomJoined = (room: RoomDto) => {
    setActiveRoom(room);
    setShowJoinRoomModal(false);
    setSelectedGame(null);

    if (socketRef.current) {
      socketRef.current.emit('room:join', { roomId: room.id });
    }
  };

  // Terms Acceptance
  const handleAcceptTerms = async () => {
    if (!sessionToken) return;
    await acceptOnboardingTerms(sessionToken, 'TERMS_DRAFT_2026_V1');
    const updatedLobby = await getLobbyData(sessionToken);
    setLobbyData(updatedLobby);
  };

  // Profile Management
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
      <ReconnectBanner
        connected={socketConnected}
        reconnecting={socketReconnecting}
        sessionExpired={sessionExpired}
        onReopen={() => {
          (
            window as unknown as {
              Telegram?: { WebApp?: { close?: () => void } };
            }
          ).Telegram?.WebApp?.close?.();
        }}
      />
      <MockAuthBadge isDevMock={isDevMock} mockUsername={player.telegramUsername ?? undefined} />
      <Header
        displayName={player.displayName}
        avatarUrl={player.avatarUrl}
        status={player.status}
        onOpenProfile={handleOpenProfile}
      />

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-6 space-y-6">
        {activeMatch ? (
          <ActiveMatchView
            socket={socketRef.current}
            matchId={activeMatch.matchId}
            gameSlug={activeMatch.gameSlug}
            myUserId={player.id}
            myDisplayName={player.displayName}
            onExitMatch={() => setActiveMatch(null)}
          />
        ) : (
          <>
            {/* Banner */}
            <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-purple-900/60 via-slate-900/80 to-slate-900 border border-purple-500/20 p-5 shadow-xl">
              <div className="relative z-10 space-y-2">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-xs font-medium border border-purple-500/30">
                  <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                  <span>Multiplayer Arena & Game UI Active</span>
                </div>
                <h2 className="text-xl font-bold text-white tracking-tight">
                  Welcome to Moxy Play, {player.displayName}!
                </h2>
                <p className="text-xs text-slate-300 leading-relaxed max-w-md">
                  Jump into instant matchmaking, create custom rooms, or challenge opponents in{' '}
                  {catalogue
                    .filter((g) => g.isPlayable)
                    .map((g) => g.name.replace(' (Tic-Tac-Toe)', ''))
                    .join(', ')}
                  !
                </p>
              </div>
              <div className="absolute right-3 -bottom-2 text-7xl opacity-15 select-none pointer-events-none">
                🎮
              </div>
            </section>

            {/* Quick Multiplayer Actions */}
            <section className="flex gap-3">
              <button
                onClick={() => setShowCreateRoomModal(true)}
                className="flex-1 py-3 px-4 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-semibold text-xs flex items-center justify-center gap-2 shadow-lg shadow-purple-900/30 transition active:scale-[0.98]"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Create Room</span>
              </button>
              <button
                onClick={() => setShowJoinRoomModal(true)}
                className="flex-1 py-3 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-200 font-semibold text-xs flex items-center justify-center gap-2 transition active:scale-[0.98]"
              >
                <LogIn className="w-4 h-4 text-purple-400" />
                <span>Join with Code</span>
              </button>
            </section>

            {/* Active Searching Matchmaking Banner */}
            {searchingQueue && (
              <section className="p-4 rounded-2xl bg-purple-950/60 border border-purple-500/40 flex items-center justify-between shadow-lg animate-pulse">
                <div className="flex items-center gap-3">
                  <Loader2 className="w-5 h-5 text-purple-400 animate-spin" />
                  <div>
                    <div className="font-bold text-sm text-white">Searching for Opponent...</div>
                    <div className="text-xs text-purple-300">
                      Game: {searchingQueue.gameSlug.toUpperCase()} • ~{searchingQueue.waitTimeSec}s
                      wait
                    </div>
                  </div>
                </div>
                <button
                  onClick={handleCancelMatchmaking}
                  className="py-1.5 px-3 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 text-rose-300 border border-rose-500/50 text-xs font-semibold"
                >
                  Cancel
                </button>
              </section>
            )}

            {/* Active Room Lobby View */}
            {activeRoom && (
              <RoomLobbyView
                token={sessionToken!}
                room={activeRoom}
                roomCode={activeRoomCode ?? undefined}
                inviteToken={activeInviteToken ?? undefined}
                currentUserId={player.id}
                onLeave={() => {
                  setActiveRoom(null);
                  setActiveRoomCode(null);
                  setActiveInviteToken(null);
                }}
              />
            )}

            {/* Game Catalog */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-purple-400" />
                  <h2 className="font-semibold text-sm text-slate-200 uppercase tracking-wider">
                    Multiplayer Game Roster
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
                      status: game.status,
                      isPlayable: game.isPlayable,
                      statusLabel: game.statusLabel,
                      unavailableReason: game.unavailableReason,
                    }}
                    onSelect={(g) => setSelectedGame(g)}
                  />
                ))}
              </div>
            </section>
          </>
        )}

        {/* Selected Game Actions Modal */}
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
                  onClick={() => setSelectedGame(null)}
                  className="w-8 h-8 rounded-full bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-sm"
                  aria-label="Close modal"
                >
                  ✕
                </button>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{selectedGame.description}</p>

              <div className="pt-2 flex flex-col gap-2">
                <button
                  onClick={() => handleStartMatchmaking(selectedGame.slug)}
                  className="w-full py-3 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 active:scale-[0.98] transition font-semibold text-sm text-white shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2"
                >
                  <Users className="w-4 h-4" />
                  <span>Find Quick Match</span>
                </button>
                <button
                  onClick={() => handleStartInstantMatch(selectedGame.slug)}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-[0.98] transition font-semibold text-sm text-white shadow-lg shadow-emerald-900/30 flex items-center justify-center gap-2"
                >
                  <Play className="w-4 h-4" />
                  <span>Launch Match Arena</span>
                </button>
                <button
                  onClick={() => {
                    setSelectedGame(null);
                    setShowCreateRoomModal(true);
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] transition font-semibold text-sm text-slate-200 border border-slate-700 flex items-center justify-center gap-2"
                >
                  <PlusCircle className="w-4 h-4 text-purple-400" />
                  <span>Create Private Room</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Create Room Modal */}
        {showCreateRoomModal && sessionToken && (
          <CreateRoomModal
            token={sessionToken}
            gameSlug={selectedGame?.slug ?? 'xo'}
            availableGames={catalogue}
            onClose={() => setShowCreateRoomModal(false)}
            onRoomCreated={handleRoomCreated}
          />
        )}

        {/* Join Room Modal */}
        {showJoinRoomModal && sessionToken && (
          <JoinRoomModal
            token={sessionToken}
            onClose={() => setShowJoinRoomModal(false)}
            onRoomJoined={handleRoomJoined}
          />
        )}

        {/* 5-Second Ready Check Modal */}
        {readyCheck && (
          <ReadyCheckModal
            matchId={readyCheck.matchId}
            deadlineMs={readyCheck.deadlineMs}
            readyPlayers={readyCheck.readyPlayers}
            totalPlayers={readyCheck.totalPlayers}
            hasConfirmed={readyCheck.hasConfirmed}
            onConfirm={handleConfirmReadyCheck}
            onDecline={handleDeclineReadyCheck}
          />
        )}

        {/* Onboarding Modal */}
        {showOnboarding && (
          <OnboardingModal
            termsNotice={onboarding.termsNotice}
            termsUrl={onboarding.termsUrl}
            privacyUrl={onboarding.privacyUrl}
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
