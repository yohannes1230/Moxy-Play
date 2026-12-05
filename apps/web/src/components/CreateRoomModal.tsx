import React, { useState } from 'react';
import type { RoomDto } from '../api/client.js';
import { createRoom } from '../api/client.js';

interface CreateRoomModalProps {
  token: string;
  gameSlug?: string;
  availableGames?: Array<{ slug: string; name: string; isPlayable?: boolean }>;
  onClose: () => void;
  onRoomCreated: (room: RoomDto, roomCode: string, inviteToken: string) => void;
}

const DEFAULT_GAME_OPTIONS: Array<{ slug: string; name: string; isPlayable?: boolean }> = [
  { slug: 'xo', name: 'XO (Tic-Tac-Toe)' },
  { slug: 'ludo', name: 'Ludo (2-4 Players)' },
  { slug: 'chess', name: 'Chess (Speed Duel)' },
  { slug: 'connect-four', name: 'Connect Four' },
  { slug: 'rps', name: 'Rock Paper Scissors' },
];

export const CreateRoomModal: React.FC<CreateRoomModalProps> = ({
  token,
  gameSlug: defaultGameSlug = 'xo',
  availableGames,
  onClose,
  onRoomCreated,
}) => {
  const selectableGames = (availableGames ?? DEFAULT_GAME_OPTIONS).filter(
    (g) => g.isPlayable !== false
  );
  const [selectedGame, setSelectedGame] = useState(defaultGameSlug);
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');
  const [maxPlayers, setMaxPlayers] = useState(2);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await createRoom(token, {
        gameSlug: selectedGame,
        visibility,
        maxPlayers,
      });
      onRoomCreated(res.room, res.roomCode, res.inviteToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create room');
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
          maxWidth: '440px',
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
          <h2 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>Create Game Room</h2>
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
          <div style={{ marginBottom: '16px' }}>
            <label
              style={{
                display: 'block',
                fontSize: '0.875rem',
                color: '#94A3B8',
                marginBottom: '6px',
              }}
            >
              Select Game
            </label>
            <select
              value={selectedGame}
              onChange={(e) => setSelectedGame(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: '#0F172A',
                border: '1px solid #334155',
                color: '#F8FAFC',
                fontSize: '0.95rem',
              }}
            >
              {selectableGames.map((g) => (
                <option key={g.slug} value={g.slug === 'connect4' ? 'connect-four' : g.slug}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          <div style={{ marginBottom: '16px' }}>
            <label
              style={{
                display: 'block',
                fontSize: '0.875rem',
                color: '#94A3B8',
                marginBottom: '6px',
              }}
            >
              Visibility
            </label>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setVisibility('PUBLIC')}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '8px',
                  border: visibility === 'PUBLIC' ? '2px solid #3B82F6' : '1px solid #334155',
                  backgroundColor: visibility === 'PUBLIC' ? '#1E3A8A' : '#0F172A',
                  color: '#F8FAFC',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                🌐 Public
              </button>
              <button
                type="button"
                onClick={() => setVisibility('PRIVATE')}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '8px',
                  border: visibility === 'PRIVATE' ? '2px solid #3B82F6' : '1px solid #334155',
                  backgroundColor: visibility === 'PRIVATE' ? '#1E3A8A' : '#0F172A',
                  color: '#F8FAFC',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                🔒 Private
              </button>
            </div>
          </div>

          <div style={{ marginBottom: '20px' }}>
            <label
              style={{
                display: 'block',
                fontSize: '0.875rem',
                color: '#94A3B8',
                marginBottom: '6px',
              }}
            >
              Max Players
            </label>
            <div style={{ display: 'flex', gap: '8px' }}>
              {[2, 3, 4].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setMaxPlayers(count)}
                  style={{
                    flex: 1,
                    padding: '8px',
                    borderRadius: '8px',
                    border: maxPlayers === count ? '2px solid #3B82F6' : '1px solid #334155',
                    backgroundColor: maxPlayers === count ? '#1E3A8A' : '#0F172A',
                    color: '#F8FAFC',
                    cursor: 'pointer',
                  }}
                >
                  {count} Players
                </button>
              ))}
            </div>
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
              disabled={loading}
              style={{
                flex: 2,
                padding: '12px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#3B82F6',
                color: '#FFFFFF',
                fontWeight: 'bold',
                cursor: loading ? 'not-allowed' : 'pointer',
                opacity: loading ? 0.7 : 1,
              }}
            >
              {loading ? 'Creating...' : 'Create Room'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
