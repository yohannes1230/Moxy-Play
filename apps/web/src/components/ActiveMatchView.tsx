import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Socket } from 'socket.io-client';
import {
  XOGameView,
  ConnectFourGameView,
  RPSGameView,
  TriviaGameView,
  ChessGameView,
  LudoGameView,
} from '@moxy-play/game-ui';
import { Trophy, AlertCircle, ArrowLeft, RotateCcw } from 'lucide-react';

export interface ActiveMatchViewProps {
  socket: Socket | null;
  matchId: string;
  gameSlug: string;
  myUserId: string;
  myDisplayName?: string;
  onExitMatch: () => void;
}

export const ActiveMatchView: React.FC<ActiveMatchViewProps> = ({
  socket,
  matchId,
  gameSlug,
  myUserId,
  myDisplayName = 'Player',
  onExitMatch,
}) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [publicState, setPublicState] = useState<any>(null);
  const [stateVersion, setStateVersion] = useState<number>(0);
  const [status, setStatus] = useState<'IN_PROGRESS' | 'COMPLETED' | 'DISPUTED'>('IN_PROGRESS');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [outcome, setOutcome] = useState<any>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const actionCounterRef = useRef<number>(0);
  const stateVersionRef = useRef<number>(0);
  stateVersionRef.current = stateVersion;

  // Send action envelope through server-authoritative socket gateway
  const dispatchAction = useCallback(
    (action: Record<string, unknown>) => {
      if (!socket) return;
      actionCounterRef.current += 1;
      const actionId = `act-${matchId}-${actionCounterRef.current}-${Date.now().toString(36)}`;

      socket.emit('game:action', {
        matchId,
        actionId,
        expectedVersion: stateVersionRef.current,
        action,
      });
    },
    [socket, matchId]
  );

  // Handle Resign
  const handleResign = () => {
    dispatchAction({ type: 'RESIGN' });
  };

  useEffect(() => {
    if (!socket) return;

    // Join room channel for real-time broadcasts
    socket.emit('room:join', { roomId: matchId });

    // Request initial / resync state
    socket.emit('match:resync', { matchId, lastKnownVersion: stateVersionRef.current });

    const handleStateUpdated = (data: {
      matchId: string;
      stateVersion: number;
      publicState: Record<string, unknown> | null;
    }) => {
      if (data.matchId === matchId) {
        setPublicState(data.publicState);
        setStateVersion(data.stateVersion);
        setErrorMessage(null);
        if (data.publicState?.status === 'COMPLETED') {
          setStatus('COMPLETED');
          if (data.publicState.outcome) {
            setOutcome(data.publicState.outcome);
          }
        } else if (data.publicState?.status === 'DISPUTED') {
          setStatus('DISPUTED');
        }
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleCompleted = (data: { matchId: string; result: any; finalState: any }) => {
      if (data.matchId === matchId) {
        setStatus('COMPLETED');
        setOutcome(data.result);
        if (data.finalState) {
          setPublicState(data.finalState);
        }
      }
    };

    const handleActionAccepted = (data: { matchId: string; newVersion: number }) => {
      if (data.matchId === matchId) {
        setStateVersion(data.newVersion);
      }
    };

    const handleActionRejected = (data: { matchId: string; code: string; message: string }) => {
      if (data.matchId === matchId || !data.matchId) {
        if (data.code === 'MATCH_DISPUTED') {
          setStatus('DISPUTED');
        }
        setErrorMessage(data.message || data.code);
        // Auto-clear error after 4s
        setTimeout(() => setErrorMessage(null), 4000);
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleResyncState = (data: { matchId: string; stateVersion: number; fullState: any }) => {
      if (data.matchId === matchId && data.fullState && Object.keys(data.fullState).length > 0) {
        setPublicState(data.fullState);
        setStateVersion(data.stateVersion);
        if (data.fullState.status === 'COMPLETED') {
          setStatus('COMPLETED');
          setOutcome(data.fullState.outcome);
        } else if (data.fullState.status === 'DISPUTED') {
          setStatus('DISPUTED');
        }
      }
    };

    socket.on('game:state_updated', handleStateUpdated);
    socket.on('game:completed', handleCompleted);
    socket.on('game:action_accepted', handleActionAccepted);
    socket.on('game:action_rejected', handleActionRejected);
    socket.on('match:resync_state', handleResyncState);

    return () => {
      socket.off('game:state_updated', handleStateUpdated);
      socket.off('game:completed', handleCompleted);
      socket.off('game:action_accepted', handleActionAccepted);
      socket.off('game:action_rejected', handleActionRejected);
      socket.off('match:resync_state', handleResyncState);
    };
  }, [socket, matchId]);

  if (!publicState) {
    return (
      <div className="w-full flex flex-col items-center justify-center p-12 space-y-4">
        <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
        <div className="text-sm font-semibold text-slate-200">
          Synchronizing match state with server...
        </div>
        <p className="text-xs text-slate-400">Loading authoritative match arena</p>
        <button
          onClick={onExitMatch}
          className="mt-4 px-4 py-2 rounded-xl bg-slate-800 text-xs text-slate-300 hover:text-white border border-slate-700"
        >
          Cancel & Return to Lobby
        </button>
      </div>
    );
  }

  const isWinner = outcome?.winnerPlayerId === myUserId;
  const isDraw = outcome?.isDraw || false;
  const viewStatus: 'IN_PROGRESS' | 'COMPLETED' = status === 'DISPUTED' ? 'COMPLETED' : status;

  return (
    <div className="w-full flex flex-col space-y-4">
      {/* Top Navigation Bar */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-800">
        <button
          onClick={onExitMatch}
          className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition py-1 px-2 rounded-lg bg-slate-900 border border-slate-800"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Exit to Lobby</span>
        </button>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-purple-400 uppercase tracking-wider">
            {gameSlug.toUpperCase()} ARENA
          </span>
          <span className="text-[10px] text-slate-500 font-mono">v{stateVersion}</span>
        </div>

        <button
          onClick={() => socket?.emit('match:resync', { matchId, lastKnownVersion: stateVersion })}
          title="Resync state with server"
          className="p-1 rounded-lg bg-slate-900 text-slate-400 hover:text-white border border-slate-800"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Error Alert Toast */}
      {errorMessage && (
        <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-500/50 text-rose-200 text-xs flex items-center gap-2 animate-in fade-in">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Game Rendering Sub-Views */}
      <div className="w-full">
        {/* 1. XO Game */}
        {gameSlug === 'xo' && (
          <XOGameView
            board={publicState?.board || [null, null, null, null, null, null, null, null, null]}
            currentTurn={publicState?.currentTurn || myUserId}
            myPlayerId={myUserId}
            playerXId={publicState?.players?.[0] || myUserId}
            playerOId={publicState?.players?.[1] || 'opponent-user'}
            playerXName={publicState?.players?.[0] === myUserId ? myDisplayName : 'Opponent'}
            playerOName={publicState?.players?.[1] === myUserId ? myDisplayName : 'Opponent'}
            winningLine={publicState?.winningLine || null}
            status={viewStatus}
            winnerUserId={outcome?.winnerPlayerId || publicState?.winnerUserId || null}
            isDraw={isDraw}
            onMakeMove={(cellIndex) => dispatchAction({ type: 'MOVE', cell: cellIndex })}
            onResign={handleResign}
          />
        )}

        {/* 2. Connect Four */}
        {(gameSlug === 'connect4' || gameSlug === 'c4' || gameSlug === 'connect-four') && (
          <ConnectFourGameView
            board={publicState?.board || new Array(42).fill(null)}
            currentTurnPlayerId={publicState?.currentTurnPlayerId || myUserId}
            currentDisc={publicState?.currentDisc || 'RED'}
            myPlayerId={myUserId}
            players={
              publicState?.players || [
                { playerId: myUserId, displayName: myDisplayName, disc: 'RED' },
                { playerId: 'opponent-id', displayName: 'Opponent', disc: 'YELLOW' },
              ]
            }
            winningLine={publicState?.winningLine || null}
            status={viewStatus}
            winnerPlayerId={outcome?.winnerPlayerId || publicState?.winnerPlayerId || null}
            isDraw={isDraw}
            onDropDisc={(column) => dispatchAction({ type: 'DROP_DISC', column })}
            onResign={handleResign}
          />
        )}

        {/* 3. Rock Paper Scissors */}
        {(gameSlug === 'rps' || gameSlug === 'rock-paper-scissors') && (
          <RPSGameView
            matchId={matchId}
            phase={publicState?.phase || 'COMMIT'}
            currentRound={publicState?.currentRound || 1}
            roundsToWin={publicState?.roundsToWin || 2}
            myPlayerId={myUserId}
            players={
              publicState?.players || [
                {
                  playerId: myUserId,
                  displayName: myDisplayName,
                  score: 0,
                  hasCommitted: false,
                  revealedChoice: null,
                },
                {
                  playerId: 'opp-id',
                  displayName: 'Opponent',
                  score: 0,
                  hasCommitted: false,
                  revealedChoice: null,
                },
              ]
            }
            roundHistory={publicState?.roundHistory || []}
            status={viewStatus}
            winnerPlayerId={outcome?.winnerPlayerId || publicState?.winnerPlayerId || null}
            onCommitChoice={(commitmentHash) =>
              dispatchAction({ type: 'COMMIT_CHOICE', commitmentHash })
            }
            onRevealChoice={(choice, nonce) =>
              dispatchAction({ type: 'REVEAL_CHOICE', choice, nonce })
            }
            onResign={handleResign}
          />
        )}

        {/* 4. Quick Trivia */}
        {(gameSlug === 'trivia' || gameSlug === 'quick-trivia') && (
          <TriviaGameView
            currentRoundIndex={publicState?.currentRoundIndex || 0}
            totalRounds={publicState?.totalRounds || 5}
            phase={publicState?.phase || 'ANSWERING'}
            currentQuestion={
              publicState?.currentQuestion || {
                id: 'q1',
                category: 'General',
                question: 'Loading question from server...',
                options: ['Option A', 'Option B', 'Option C', 'Option D'],
                correctOptionIndex: null,
              }
            }
            myPlayerId={myUserId}
            players={
              publicState?.players || [
                {
                  playerId: myUserId,
                  displayName: myDisplayName,
                  score: 0,
                  hasAnswered: false,
                  selectedOption: null,
                },
                {
                  playerId: 'opp-id',
                  displayName: 'Opponent',
                  score: 0,
                  hasAnswered: false,
                  selectedOption: null,
                },
              ]
            }
            status={viewStatus}
            winnerPlayerId={outcome?.winnerPlayerId || publicState?.winnerPlayerId || null}
            onSubmitAnswer={(optionIndex) => dispatchAction({ type: 'SUBMIT_ANSWER', optionIndex })}
            onProceedRound={() => dispatchAction({ type: 'PROCEED_ROUND' })}
            onResign={handleResign}
          />
        )}

        {/* 5. Chess */}
        {gameSlug === 'chess' && (
          <ChessGameView
            fen={publicState?.fen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'}
            currentTurnColor={publicState?.currentTurnColor || 'w'}
            currentTurnPlayerId={publicState?.currentTurnPlayerId || myUserId}
            myPlayerId={myUserId}
            whitePlayerId={publicState?.whitePlayerId || myUserId}
            blackPlayerId={publicState?.blackPlayerId || 'black-user'}
            whitePlayerName={publicState?.whitePlayerId === myUserId ? myDisplayName : 'Opponent'}
            blackPlayerName={publicState?.blackPlayerId === myUserId ? myDisplayName : 'Opponent'}
            clocks={publicState?.clocks || { w: 300000, b: 300000 }}
            isCheck={publicState?.isCheck || false}
            isCheckmate={publicState?.isCheckmate || false}
            isDraw={isDraw}
            status={viewStatus}
            winnerPlayerId={outcome?.winnerPlayerId || publicState?.winnerPlayerId || null}
            legalMoves={publicState?.legalMoves || []}
            onMove={(from, to, promotion) => dispatchAction({ type: 'MOVE', from, to, promotion })}
            onResign={handleResign}
          />
        )}

        {/* 6. Ludo */}
        {gameSlug === 'ludo' && (
          <LudoGameView
            rulesetVersion={publicState?.rulesetVersion || 'standard-et-v1'}
            players={
              publicState?.players || [
                {
                  playerId: myUserId,
                  displayName: myDisplayName,
                  seat: 0,
                  color: 'RED',
                  tokens: [
                    { id: 0, location: 'YARD', step: 0 },
                    { id: 1, location: 'YARD', step: 0 },
                    { id: 2, location: 'YARD', step: 0 },
                    { id: 3, location: 'YARD', step: 0 },
                  ],
                },
                {
                  playerId: 'opp-id',
                  displayName: 'Opponent',
                  seat: 1,
                  color: 'GREEN',
                  tokens: [
                    { id: 0, location: 'YARD', step: 0 },
                    { id: 1, location: 'YARD', step: 0 },
                    { id: 2, location: 'YARD', step: 0 },
                    { id: 3, location: 'YARD', step: 0 },
                  ],
                },
              ]
            }
            currentTurnPlayerId={publicState?.currentTurnPlayerId || myUserId}
            currentDice={publicState?.currentDice || null}
            consecutiveSixes={publicState?.consecutiveSixes || 0}
            waitingForMove={publicState?.waitingForMove || false}
            myPlayerId={myUserId}
            status={viewStatus}
            winnerPlayerId={outcome?.winnerPlayerId || publicState?.winnerPlayerId || null}
            onRollDice={() => dispatchAction({ type: 'ROLL_DICE' })}
            onMoveToken={(tokenId) => dispatchAction({ type: 'MOVE_TOKEN', tokenId })}
            onResign={handleResign}
          />
        )}
      </div>

      {/* Match Disputed / Paused Modal */}
      {status === 'DISPUTED' && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-slate-900 border border-amber-500/40 rounded-3xl p-6 w-full max-w-sm text-center space-y-4 shadow-2xl">
            <div className="w-16 h-16 rounded-3xl bg-amber-500/20 text-amber-400 mx-auto flex items-center justify-center border border-amber-500/30">
              <AlertCircle className="w-8 h-8" />
            </div>
            <div>
              <h3 className="font-bold text-xl text-white">Match Paused for Review</h3>
              <p className="text-xs text-slate-300 mt-1">
                A server timer issue interrupted this match. Its state and event history are
                preserved in dispute review until resolved.
              </p>
            </div>
            <button
              onClick={onExitMatch}
              className="w-full py-3 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-lg transition active:scale-95"
            >
              Return to Lobby
            </button>
          </div>
        </div>
      )}

      {/* Match Completed Modal */}
      {status === 'COMPLETED' && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 w-full max-w-sm text-center space-y-4 shadow-2xl">
            <div className="w-16 h-16 rounded-3xl bg-purple-500/20 text-purple-400 mx-auto flex items-center justify-center border border-purple-500/30">
              <Trophy className="w-8 h-8 text-yellow-400" />
            </div>

            <div>
              <h3 className="font-bold text-xl text-white">
                {isDraw ? 'Game Drawn!' : isWinner ? '🎉 Victory!' : 'Game Over'}
              </h3>
              <p className="text-xs text-slate-300 mt-1">
                {isDraw
                  ? 'Honors even! Both players fought to a standstill.'
                  : isWinner
                    ? 'Congratulations! You emerged victorious in this match.'
                    : 'A hard-fought contest. Better luck next game!'}
              </p>
              {outcome?.reason && (
                <div className="mt-2 inline-block px-2.5 py-0.5 rounded-full bg-slate-800 text-[10px] text-slate-400 border border-slate-700">
                  Reason: {outcome.reason}
                </div>
              )}
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                onClick={onExitMatch}
                className="w-full py-3 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg transition active:scale-95"
              >
                Return to Lobby
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
