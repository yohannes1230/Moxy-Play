import React from 'react';

export interface TriviaGameViewProps {
  currentRoundIndex: number;
  totalRounds: number;
  phase: 'ANSWERING' | 'ROUND_REVEAL';
  currentQuestion: {
    id: string;
    category: string;
    question: string;
    options: readonly string[];
    correctOptionIndex: number | null;
  };
  myPlayerId: string;
  players: ReadonlyArray<{
    playerId: string;
    displayName: string;
    score: number;
    hasAnswered: boolean;
    selectedOption: number | null;
  }>;
  status: 'IN_PROGRESS' | 'COMPLETED';
  winnerPlayerId: string | null;
  onSubmitAnswer: (optionIndex: number) => void;
  onProceedRound?: () => void;
  onResign?: () => void;
  disabled?: boolean;
}

export const TriviaGameView: React.FC<TriviaGameViewProps> = ({
  currentRoundIndex,
  totalRounds,
  phase,
  currentQuestion,
  myPlayerId,
  players,
  status,
  winnerPlayerId,
  onSubmitAnswer,
  onProceedRound,
  onResign,
  disabled = false,
}) => {
  const myPlayer = players.find((p) => p.playerId === myPlayerId);
  const opponent = players.find((p) => p.playerId !== myPlayerId);

  const myAnswer = myPlayer?.selectedOption;
  const isAnswered = myPlayer?.hasAnswered || myAnswer !== null;
  const isReveal = phase === 'ROUND_REVEAL';

  const optionLetters = ['A', 'B', 'C', 'D'];

  return (
    <div className="flex flex-col items-center w-full max-w-md mx-auto space-y-4 p-4">
      {/* Header Status */}
      <div className="w-full flex items-center justify-between px-3 py-2 rounded-2xl bg-slate-900 border border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-purple-400 animate-pulse" />
          <span className="font-semibold text-slate-200">
            {status === 'COMPLETED'
              ? winnerPlayerId === myPlayerId
                ? '🎉 Victory! Quiz Master!'
                : 'Match Finished'
              : `Question ${currentRoundIndex + 1} of ${totalRounds}`}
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

      {/* Players & Scores Bar */}
      <div className="w-full grid grid-cols-2 gap-2 text-center text-xs">
        <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
          <div className="text-[10px] text-slate-400 truncate">YOU ({myPlayer?.displayName})</div>
          <div className="text-xl font-black text-purple-400">{myPlayer?.score ?? 0} pts</div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {myPlayer?.hasAnswered ? '✓ Answer Locked' : 'Thinking...'}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
          <div className="text-[10px] text-slate-400 truncate">
            OPPONENT ({opponent?.displayName})
          </div>
          <div className="text-xl font-black text-indigo-400">{opponent?.score ?? 0} pts</div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {opponent?.hasAnswered ? '✓ Answer Locked' : 'Thinking...'}
          </div>
        </div>
      </div>

      {/* Question Container */}
      <div className="w-full p-5 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl space-y-4">
        {/* Category Badge */}
        <div className="inline-block px-3 py-1 rounded-full bg-purple-500/20 border border-purple-500/30 text-[11px] font-semibold text-purple-300">
          {currentQuestion.category}
        </div>

        {/* Question Text */}
        <h3 className="text-base sm:text-lg font-bold text-white leading-snug">
          {currentQuestion.question}
        </h3>

        {/* 4 Options Grid */}
        <div className="grid grid-cols-1 gap-2.5 pt-2">
          {currentQuestion.options.map((option, idx) => {
            const isSelected = myAnswer === idx;
            const isCorrect = isReveal && currentQuestion.correctOptionIndex === idx;
            const isWrong = isReveal && isSelected && !isCorrect;
            const canClick = !isAnswered && !disabled && status === 'IN_PROGRESS';

            let btnStyle =
              'bg-slate-950 border-slate-800 hover:border-purple-500/60 hover:bg-slate-800 text-slate-200';
            if (isCorrect) {
              btnStyle =
                'bg-emerald-950/80 border-emerald-400 text-emerald-200 shadow-md shadow-emerald-900/40';
            } else if (isWrong) {
              btnStyle = 'bg-rose-950/80 border-rose-500 text-rose-200';
            } else if (isSelected) {
              btnStyle =
                'bg-purple-950/80 border-purple-400 text-purple-200 shadow-md shadow-purple-900/40';
            } else if (!canClick) {
              btnStyle = 'bg-slate-950/40 border-slate-800/60 text-slate-400 opacity-60';
            }

            return (
              <button
                key={idx}
                type="button"
                disabled={!canClick}
                onClick={() => onSubmitAnswer(idx)}
                className={`w-full p-3.5 rounded-2xl border text-left flex items-center gap-3 transition-all ${btnStyle} ${
                  canClick ? 'active:scale-[0.98] cursor-pointer' : 'cursor-default'
                }`}
              >
                <span
                  className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                    isCorrect
                      ? 'bg-emerald-500 text-slate-950 font-black'
                      : isWrong
                        ? 'bg-rose-500 text-white font-black'
                        : isSelected
                          ? 'bg-purple-500 text-white font-black'
                          : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {isCorrect ? '✓' : isWrong ? '✕' : optionLetters[idx]}
                </span>
                <span className="text-xs sm:text-sm font-medium leading-tight">{option}</span>
              </button>
            );
          })}
        </div>

        {/* Round Reveal / Next Round Prompt */}
        {isReveal && (
          <div className="pt-2 text-center space-y-2">
            <p className="text-xs font-semibold text-purple-300">
              {myAnswer === currentQuestion.correctOptionIndex
                ? '⚡ Correct! Speed bonus awarded!'
                : 'Incorrect response'}
            </p>
            {onProceedRound && status === 'IN_PROGRESS' && (
              <button
                onClick={onProceedRound}
                className="py-2.5 px-6 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg transition active:scale-95"
              >
                Next Question →
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
