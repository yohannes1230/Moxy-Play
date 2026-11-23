import React, { useState, useEffect } from 'react';

export type RPSChoice = 'ROCK' | 'PAPER' | 'SCISSORS';

export interface RPSGameViewProps {
  phase: 'COMMIT' | 'REVEAL' | 'RESOLVED';
  currentRound: number;
  roundsToWin: number;
  myPlayerId: string;
  players: ReadonlyArray<{
    playerId: string;
    displayName: string;
    score: number;
    hasCommitted: boolean;
    revealedChoice: RPSChoice | null;
  }>;
  roundHistory: ReadonlyArray<{
    roundNumber: number;
    choices: { [playerId: string]: RPSChoice | null };
    winnerPlayerId: string | null;
    isTie: boolean;
  }>;
  status: 'IN_PROGRESS' | 'COMPLETED';
  winnerPlayerId: string | null;
  onCommitChoice: (commitmentHash: string, secretChoice: RPSChoice, secretNonce: string) => void;
  onRevealChoice: (choice: RPSChoice, nonce: string) => void;
  onResign?: () => void;
  disabled?: boolean;
}

// Browser-compatible and Node-compatible SHA-256 commitment calculation
export async function computeBrowserCommitment(choice: RPSChoice, nonce: string): Promise<string> {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const buffer = new TextEncoder().encode(`${choice}:${nonce}`);
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${choice}_${nonce}`;
}

export const RPSGameView: React.FC<RPSGameViewProps> = ({
  phase,
  currentRound,
  roundsToWin,
  myPlayerId,
  players,
  roundHistory,
  status,
  winnerPlayerId,
  onCommitChoice,
  onRevealChoice,
  onResign,
  disabled = false,
}) => {
  const [selectedChoice, setSelectedChoice] = useState<RPSChoice | null>(null);
  const [localSecret, setLocalSecret] = useState<{ choice: RPSChoice; nonce: string } | null>(null);

  const myPlayer = players.find((p) => p.playerId === myPlayerId);
  const opponent = players.find((p) => p.playerId !== myPlayerId);

  // When round changes, reset local selection
  useEffect(() => {
    setSelectedChoice(null);
    setLocalSecret(null);
  }, [currentRound]);

  // Handle Commit Action
  const handleCommit = async (choice: RPSChoice) => {
    if (disabled || myPlayer?.hasCommitted) return;
    setSelectedChoice(choice);
    const nonce = Math.random().toString(36).substring(2) + Date.now().toString(36);
    const hash = await computeBrowserCommitment(choice, nonce);
    setLocalSecret({ choice, nonce });
    onCommitChoice(hash, choice, nonce);
  };

  // Handle Reveal Action
  const handleReveal = () => {
    if (!localSecret || disabled) return;
    onRevealChoice(localSecret.choice, localSecret.nonce);
  };

  const choiceIcons: Record<RPSChoice, string> = {
    ROCK: '🪨',
    PAPER: '📄',
    SCISSORS: '✂️',
  };

  return (
    <div className="flex flex-col items-center w-full max-w-sm mx-auto space-y-4 p-4">
      {/* Header Status */}
      <div className="w-full flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-900 border border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
          <span className="font-semibold text-slate-200">
            {status === 'COMPLETED'
              ? winnerPlayerId === myPlayerId
                ? '🎉 Victory! Match Won!'
                : 'Defeat: Opponent Won'
              : `Round ${currentRound} (First to ${roundsToWin})`}
          </span>
        </div>
        {onResign && status === 'IN_PROGRESS' && (
          <button
            onClick={onResign}
            className="text-xs text-rose-400 hover:text-rose-300 font-medium transition"
          >
            Resign
          </button>
        )}
      </div>

      {/* Scoreboard */}
      <div className="w-full grid grid-cols-2 gap-2 text-center text-xs">
        <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 flex flex-col items-center">
          <span className="text-[10px] text-slate-400">YOU</span>
          <span className="font-bold text-base text-cyan-400">{myPlayer?.displayName}</span>
          <span className="text-2xl font-black text-white mt-1">{myPlayer?.score ?? 0}</span>
          <span className="text-[10px] text-slate-500 mt-1">
            {myPlayer?.hasCommitted ? '✓ Choice Locked' : 'Selecting...'}
          </span>
        </div>
        <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 flex flex-col items-center">
          <span className="text-[10px] text-slate-400">OPPONENT</span>
          <span className="font-bold text-base text-purple-400">{opponent?.displayName}</span>
          <span className="text-2xl font-black text-white mt-1">{opponent?.score ?? 0}</span>
          <span className="text-[10px] text-slate-500 mt-1">
            {opponent?.hasCommitted ? '✓ Choice Locked' : 'Thinking...'}
          </span>
        </div>
      </div>

      {/* Main Interactive Stage */}
      <div className="w-full p-4 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl space-y-4">
        {phase === 'COMMIT' && (
          <div className="space-y-3 text-center">
            <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
              {myPlayer?.hasCommitted ? 'Waiting for opponent...' : 'Select Your Move'}
            </h4>
            <div className="grid grid-cols-3 gap-2">
              {(['ROCK', 'PAPER', 'SCISSORS'] as RPSChoice[]).map((choice) => {
                const isSelected = selectedChoice === choice || localSecret?.choice === choice;
                const canSelect = !myPlayer?.hasCommitted && !disabled && status === 'IN_PROGRESS';

                return (
                  <button
                    key={choice}
                    type="button"
                    disabled={!canSelect}
                    onClick={() => handleCommit(choice)}
                    className={`py-4 px-2 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all ${
                      isSelected
                        ? 'bg-cyan-950/80 border-cyan-400 shadow-lg shadow-cyan-950/50 scale-105'
                        : canSelect
                          ? 'bg-slate-950 hover:bg-slate-800 border-slate-700/80 active:scale-95 cursor-pointer'
                          : 'bg-slate-950/40 border-slate-800 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <span className="text-3xl">{choiceIcons[choice]}</span>
                    <span className="text-[10px] font-bold text-slate-200">{choice}</span>
                  </button>
                );
              })}
            </div>
            {myPlayer?.hasCommitted && (
              <p className="text-[11px] text-cyan-300/80 animate-pulse">
                🔒 Cryptographic commitment active. Move concealed until reveal!
              </p>
            )}
          </div>
        )}

        {phase === 'REVEAL' && (
          <div className="text-center space-y-3 py-2">
            <h4 className="text-xs font-semibold text-amber-300 uppercase tracking-wider">
              Reveal Phase!
            </h4>
            <p className="text-xs text-slate-300">
              Both commitments locked. Ready to reveal choice!
            </p>
            {localSecret && (
              <div className="p-3 rounded-2xl bg-slate-950 border border-amber-500/30 flex items-center justify-between">
                <span className="text-xs text-slate-400">Your Locked Move:</span>
                <span className="text-lg font-bold text-amber-400 flex items-center gap-1">
                  {choiceIcons[localSecret.choice]} {localSecret.choice}
                </span>
              </div>
            )}
            <button
              onClick={handleReveal}
              disabled={disabled}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs shadow-lg transition active:scale-95"
            >
              Reveal Choice Now
            </button>
          </div>
        )}

        {phase === 'RESOLVED' && roundHistory.length > 0 && (
          <div className="text-center space-y-3 py-2">
            <h4 className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">
              Round Result
            </h4>
            <div className="flex items-center justify-around py-2">
              <div className="flex flex-col items-center">
                <span className="text-4xl">
                  {myPlayer?.revealedChoice ? choiceIcons[myPlayer.revealedChoice] : '❓'}
                </span>
                <span className="text-xs text-cyan-400 font-bold mt-1">
                  {myPlayer?.revealedChoice || 'None'}
                </span>
              </div>
              <span className="text-lg font-black text-slate-500">VS</span>
              <div className="flex flex-col items-center">
                <span className="text-4xl">
                  {opponent?.revealedChoice ? choiceIcons[opponent.revealedChoice] : '❓'}
                </span>
                <span className="text-xs text-purple-400 font-bold mt-1">
                  {opponent?.revealedChoice || 'None'}
                </span>
              </div>
            </div>
            {roundHistory[roundHistory.length - 1] && (
              <p className="text-xs font-semibold text-slate-200">
                {roundHistory[roundHistory.length - 1]!.isTie
                  ? "It's a Tie! Replaying round..."
                  : roundHistory[roundHistory.length - 1]!.winnerPlayerId === myPlayerId
                    ? '🎉 You won this round!'
                    : 'Opponent won this round'}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
