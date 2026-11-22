import React, { useEffect, useState } from 'react';

interface ReadyCheckModalProps {
  matchId: string;
  deadlineMs: number;
  readyPlayers: number;
  totalPlayers: number;
  hasConfirmed: boolean;
  onConfirm: () => void;
  onDecline: () => void;
}

export const ReadyCheckModal: React.FC<ReadyCheckModalProps> = ({
  deadlineMs,
  readyPlayers,
  totalPlayers,
  hasConfirmed,
  onConfirm,
  onDecline,
}) => {
  const [remainingMs, setRemainingMs] = useState(Math.max(0, deadlineMs - Date.now()));

  useEffect(() => {
    const interval = setInterval(() => {
      const diff = Math.max(0, deadlineMs - Date.now());
      setRemainingMs(diff);
      if (diff <= 0) {
        clearInterval(interval);
      }
    }, 100);

    return () => clearInterval(interval);
  }, [deadlineMs]);

  const progressPercent = Math.min(100, Math.max(0, (remainingMs / 5000) * 100));
  const remainingSec = (remainingMs / 1000).toFixed(1);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0,0,0,0.85)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 2000,
        padding: '16px',
        backdropFilter: 'blur(4px)',
      }}
    >
      <div
        style={{
          backgroundColor: '#0F172A',
          border: '2px solid #3B82F6',
          borderRadius: '20px',
          width: '100%',
          maxWidth: '380px',
          padding: '24px',
          color: '#F8FAFC',
          textAlign: 'center',
          boxShadow: '0 0 30px rgba(59, 130, 246, 0.4)',
        }}
      >
        <div style={{ fontSize: '2.5rem', marginBottom: '8px' }}>⚔️</div>
        <h2 style={{ fontSize: '1.4rem', fontWeight: 'bold', margin: '0 0 4px 0' }}>
          Match Found!
        </h2>
        <p style={{ color: '#94A3B8', fontSize: '0.875rem', margin: '0 0 16px 0' }}>
          All players must confirm within 5 seconds
        </p>

        {/* 5-second progress countdown bar */}
        <div
          style={{
            width: '100%',
            height: '8px',
            backgroundColor: '#1E293B',
            borderRadius: '999px',
            overflow: 'hidden',
            marginBottom: '12px',
          }}
        >
          <div
            style={{
              height: '100%',
              width: `${progressPercent}%`,
              backgroundColor: progressPercent > 30 ? '#3B82F6' : '#EF4444',
              transition: 'width 100ms linear, background-color 300ms',
            }}
          />
        </div>

        <div
          style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#60A5FA', marginBottom: '16px' }}
        >
          {remainingSec}s remaining
        </div>

        {/* Ready status indicator */}
        <div
          style={{
            backgroundColor: '#1E293B',
            borderRadius: '10px',
            padding: '12px',
            marginBottom: '20px',
            fontSize: '0.9rem',
            color: '#E2E8F0',
          }}
        >
          Ready Players:{' '}
          <span style={{ fontWeight: 'bold', color: '#10B981' }}>{readyPlayers}</span> /{' '}
          {totalPlayers}
        </div>

        {/* Action buttons */}
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            onClick={onDecline}
            style={{
              flex: 1,
              padding: '12px',
              borderRadius: '10px',
              border: '1px solid #475569',
              backgroundColor: 'transparent',
              color: '#F87171',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Decline
          </button>
          <button
            onClick={onConfirm}
            disabled={hasConfirmed}
            style={{
              flex: 2,
              padding: '12px',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: hasConfirmed ? '#10B981' : '#3B82F6',
              color: '#FFFFFF',
              fontWeight: 'bold',
              cursor: hasConfirmed ? 'default' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            {hasConfirmed ? '✓ Ready!' : 'Accept Match'}
          </button>
        </div>
      </div>
    </div>
  );
};
