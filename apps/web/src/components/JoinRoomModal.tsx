import React, { useState } from 'react';
import type { RoomDto } from '../api/client.js';
import { joinRoom } from '../api/client.js';

interface JoinRoomModalProps {
  token: string;
  onClose: () => void;
  onRoomJoined: (room: RoomDto, seat: number) => void;
}

export const JoinRoomModal: React.FC<JoinRoomModalProps> = ({ token, onClose, onRoomJoined }) => {
  const [codeOrToken, setCodeOrToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input = codeOrToken.trim();
    if (!input) return;

    setLoading(true);
    setError(null);

    try {
      // Determine if code or invite token or URL
      let roomCode: string | undefined;
      let inviteToken: string | undefined;

      if (input.includes('token=')) {
        inviteToken = new URL(input).searchParams.get('token') || undefined;
      } else if (input.length > 16) {
        inviteToken = input;
      } else {
        roomCode = input.toUpperCase();
      }

      const res = await joinRoom(token, { roomCode, inviteToken });
      if (res.success && res.room) {
        onRoomJoined(res.room, res.seat ?? 0);
      } else {
        setError('Failed to join room. Room may be full, expired, or non-existent.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join room');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0,0,0,0.7)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '16px',
      }}
    >
      <div
        style={{
          backgroundColor: '#1E293B',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '400px',
          padding: '24px',
          color: '#F8FAFC',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '16px',
          }}
        >
          <h2 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>Join Room</h2>
          <button
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#94A3B8',
              fontSize: '1.5rem',
              cursor: 'pointer',
            }}
          >
            ×
          </button>
        </div>

        {error && (
          <div
            style={{
              backgroundColor: '#EF444422',
              color: '#F87171',
              padding: '10px',
              borderRadius: '8px',
              marginBottom: '16px',
              fontSize: '0.875rem',
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '20px' }}>
            <label
              style={{
                display: 'block',
                fontSize: '0.875rem',
                color: '#94A3B8',
                marginBottom: '6px',
              }}
            >
              Enter 6-Character Room Code or Invite Token
            </label>
            <input
              type="text"
              placeholder="e.g. 7H8K9M"
              value={codeOrToken}
              onChange={(e) => setCodeOrToken(e.target.value)}
              maxLength={128}
              required
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '8px',
                backgroundColor: '#0F172A',
                border: '1px solid #334155',
                color: '#F8FAFC',
                fontSize: '1.1rem',
                textAlign: 'center',
                letterSpacing: '2px',
                fontWeight: 'bold',
                textTransform: 'uppercase',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                flex: 1,
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid #475569',
                backgroundColor: 'transparent',
                color: '#CBD5E1',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !codeOrToken.trim()}
              style={{
                flex: 2,
                padding: '12px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#10B981',
                color: '#FFFFFF',
                fontWeight: 'bold',
                cursor: loading || !codeOrToken.trim() ? 'not-allowed' : 'pointer',
                opacity: loading || !codeOrToken.trim() ? 0.7 : 1,
              }}
            >
              {loading ? 'Joining...' : 'Join Game'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
