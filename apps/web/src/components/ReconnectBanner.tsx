import React from 'react';

export type ConnectionBannerState = 'connected' | 'reconnecting' | 'session-expired';

interface ReconnectBannerProps {
  connected: boolean;
  reconnecting: boolean;
  sessionExpired?: boolean;
  onReopen?: () => void;
}

export const ReconnectBanner: React.FC<ReconnectBannerProps> = ({
  connected,
  reconnecting,
  sessionExpired = false,
  onReopen,
}) => {
  const bannerState: ConnectionBannerState = sessionExpired
    ? 'session-expired'
    : connected
      ? 'connected'
      : 'reconnecting';

  if (bannerState === 'connected') return null;

  return (
    <div
      style={{
        backgroundColor: bannerState === 'session-expired' ? '#B91C1C' : '#DC2626',
        color: '#FFFFFF',
        padding: '10px 16px',
        textAlign: 'center',
        fontSize: '0.85rem',
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '10px',
        position: 'sticky',
        top: 0,
        zIndex: 100,
        boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
      }}
    >
      {bannerState === 'session-expired' ? (
        <>
          <span>Session expired. Tap to reopen Moxy Play.</span>
          {onReopen && (
            <button
              type="button"
              onClick={onReopen}
              style={{
                backgroundColor: '#FFFFFF',
                color: '#B91C1C',
                border: 'none',
                borderRadius: '6px',
                padding: '4px 10px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Reopen App
            </button>
          )}
        </>
      ) : (
        <>
          <span style={{ display: 'inline-block', animation: 'spin 1s linear infinite' }}>🔄</span>
          <span>
            {reconnecting
              ? 'Connection interrupted. Reconnecting (60s grace period active)...'
              : 'Offline. Reconnecting to real-time multiplayer server...'}
          </span>
        </>
      )}
    </div>
  );
};
