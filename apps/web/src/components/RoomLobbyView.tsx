import React, { useState } from 'react';
import type { RoomDto, RoomPlayerDto } from '../api/client.js';
import { leaveRoom, cancelRoom } from '../api/client.js';

interface RoomLobbyViewProps {
  token: string;
  room: RoomDto;
  roomCode?: string;
  inviteToken?: string;
  currentUserId: string;
  onLeave: () => void;
}

export const RoomLobbyView: React.FC<RoomLobbyViewProps> = ({
  token,
  room,
  roomCode,
  inviteToken,
  currentUserId,
  onLeave,
}) => {
  const [copied, setCopied] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isHost = room.hostUserId === currentUserId;

  const handleCopyCode = () => {
    if (roomCode) {
      navigator.clipboard.writeText(roomCode);
      setCopied('code');
      setTimeout(() => setCopied(null), 2000);
    }
  };

  const handleCopyInviteLink = () => {
    if (inviteToken) {
      const url = `${window.location.origin}?inviteToken=${inviteToken}`;
      navigator.clipboard.writeText(url);
      setCopied('link');
      setTimeout(() => setCopied(null), 2000);
    }
  };

  const handleLeave = async () => {
    setLoading(true);
    try {
      await leaveRoom(token, room.id);
      onLeave();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to leave room');
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!window.confirm('Are you sure you want to cancel this game room?')) return;
    setLoading(true);
    try {
      await cancelRoom(token, room.id);
      onLeave();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel room');
      setLoading(false);
    }
  };

  // Build seat slots
  const seats = Array.from({ length: room.maxPlayers }, (_, i) => {
    const player = room.players.find((p: RoomPlayerDto) => p.seat === i && p.status !== 'LEFT');
    return { seatIndex: i, player };
  });

  return (
    <div
      style={{
        backgroundColor: '#1E293B',
        borderRadius: '16px',
        padding: '24px',
        color: '#F8FAFC',
        marginTop: '16px',
        border: '1px solid #334155',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          marginBottom: '16px',
        }}
      >
        <div>
          <span
            style={{
              fontSize: '0.75rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              color: '#3B82F6',
              letterSpacing: '1px',
            }}
          >
            {room.gameSlug.toUpperCase()} ROOM
          </span>
          <h2 style={{ fontSize: '1.4rem', fontWeight: 'bold', margin: '4px 0' }}>
            {room.gameName}
          </h2>
        </div>
        <div
          style={{
            padding: '4px 10px',
            borderRadius: '999px',
            fontSize: '0.75rem',
            fontWeight: 700,
            backgroundColor: room.status === 'READY' ? '#10B98122' : '#F59E0B22',
            color: room.status === 'READY' ? '#10B981' : '#F59E0B',
            border: `1px solid ${room.status === 'READY' ? '#10B981' : '#F59E0B'}`,
          }}
        >
          {room.status}
        </div>
      </div>

      {error && (
        <div
          style={{
            backgroundColor: '#EF444422',
            color: '#F87171',
            padding: '10px',
            borderRadius: '8px',
            marginBottom: '16px',
          }}
        >
          {error}
        </div>
      )}

      {/* Room code and invite buttons */}
      <div
        style={{
          backgroundColor: '#0F172A',
          borderRadius: '12px',
          padding: '14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '20px',
        }}
      >
        <div>
          <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>ROOM CODE</div>
          <div
            style={{
              fontSize: '1.25rem',
              fontWeight: 'bold',
              letterSpacing: '2px',
              color: '#60A5FA',
            }}
          >
            {roomCode || 'ROOM ACTIVE'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {roomCode && (
            <button
              onClick={handleCopyCode}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                backgroundColor: '#1E293B',
                border: '1px solid #475569',
                color: '#E2E8F0',
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              {copied === 'code' ? '✓ Copied' : 'Copy Code'}
            </button>
          )}
          {inviteToken && (
            <button
              onClick={handleCopyInviteLink}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                backgroundColor: '#3B82F6',
                border: 'none',
                color: '#FFFFFF',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {copied === 'link' ? '✓ Link Copied' : 'Copy Invite Link'}
            </button>
          )}
        </div>
      </div>

      {/* Players Roster */}
      <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#94A3B8', marginBottom: '10px' }}>
        Players ({room.players.length} / {room.maxPlayers})
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '24px' }}>
        {seats.map(({ seatIndex, player }) => (
          <div
            key={seatIndex}
            style={{
              backgroundColor: player ? '#0F172A' : 'transparent',
              border: player ? '1px solid #334155' : '1px dashed #475569',
              borderRadius: '10px',
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '50%',
                  backgroundColor: player ? '#3B82F6' : '#334155',
                  color: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '0.8rem',
                  fontWeight: 'bold',
                }}
              >
                {seatIndex + 1}
              </div>
              <div>
                <div style={{ fontWeight: 600, color: player ? '#F8FAFC' : '#64748B' }}>
                  {player ? player.displayName : 'Waiting for player...'}
                  {player && player.userId === room.hostUserId && ' 👑 (Host)'}
                  {player && player.userId === currentUserId && ' (You)'}
                </div>
              </div>
            </div>
            {player && (
              <span style={{ fontSize: '0.75rem', color: '#10B981', fontWeight: 600 }}>
                ✓ Joined
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: '12px' }}>
        <button
          onClick={handleLeave}
          disabled={loading}
          style={{
            flex: 1,
            padding: '12px',
            borderRadius: '10px',
            backgroundColor: 'transparent',
            border: '1px solid #475569',
            color: '#CBD5E1',
            cursor: loading ? 'not-allowed' : 'pointer',
          }}
        >
          Leave Room
        </button>
        {isHost && (
          <button
            onClick={handleCancel}
            disabled={loading}
            style={{
              flex: 1,
              padding: '12px',
              borderRadius: '10px',
              backgroundColor: '#EF444422',
              border: '1px solid #EF4444',
              color: '#F87171',
              fontWeight: 600,
              cursor: loading ? 'not-allowed' : 'pointer',
            }}
          >
            Cancel Room
          </button>
        )}
      </div>
    </div>
  );
};
