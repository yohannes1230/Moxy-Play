import React from 'react';

interface ReconnectBannerProps {
  connected: boolean;
  reconnecting: boolean;
}

export const ReconnectBanner: React.FC<ReconnectBannerProps> = ({ connected, reconnecting }) => {
  if (connected) return null;

  return (
    <div
      style={{
        backgroundColor: '#DC2626',
        color: '#FFFFFF',
        padding: '8px 16px',
        textAlign: 'center',
        fontSize: '0.85rem',
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px',
        position: 'sticky',
        top: 0,
        zIndex: 100,
        boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
      }}
    >
      <span style={{ display: 'inline-block', animation: 'spin 1s linear infinite' }}>🔄</span>
      <span>
        {reconnecting
          ? 'Connection interrupted. Reconnecting (60s grace period active)...'
          : 'Offline. Reconnecting to real-time multiplayer server...'}
      </span>
    </div>
  );
};
