import crypto from 'node:crypto';
import postgres from 'postgres';
import type { RoomStatus, RoomVisibility, RoomPlayerStatus } from '../types/index.js';

export interface RoomRecord {
  id: string; // UUID
  gameId: string; // UUID
  hostUserId: string; // UUID
  roomCodeHash: string;
  inviteTokenHash: string;
  status: RoomStatus;
  visibility: RoomVisibility;
  hasPassword?: boolean;
  maxPlayers: number;
  roomVersion: number;
  expiresAt: Date;
  createdAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
}

export interface RoomPlayerRecord {
  roomId: string;
  userId: string;
  displayName: string;
  telegramUsername: string | null;
  avatarUrl: string | null;
  seat: number;
  status: RoomPlayerStatus;
  joinedAt: Date;
  leftAt: Date | null;
}

export interface RoomWithPlayers extends RoomRecord {
  gameSlug: string;
  gameName: string;
  players: RoomPlayerRecord[];
}

export interface CreateRoomResult {
  room: RoomWithPlayers;
  roomCode: string; // Plaintext code returned once to creator
  inviteToken: string; // Plaintext token returned once to creator
}

export interface JoinRoomResult {
  success: boolean;
  seat?: number;
  room?: RoomWithPlayers;
  error?: {
    code: string;
    message: string;
  };
}

export interface IRoomRepository {
  createRoom(params: {
    gameId: string;
    hostUserId: string;
    visibility: RoomVisibility;
    maxPlayers?: number;
    durationMinutes?: number;
    password?: string;
  }): Promise<CreateRoomResult>;

  getRoomById(id: string): Promise<RoomWithPlayers | null>;
  getRoomByCode(code: string): Promise<RoomWithPlayers | null>;
  getRoomByInviteToken(token: string): Promise<RoomWithPlayers | null>;

  joinRoom(params: {
    roomId: string;
    userId: string;
    password?: string;
    authorizedByInviteOrCode?: boolean;
  }): Promise<JoinRoomResult>;

  leaveRoom(params: { roomId: string; userId: string }): Promise<{
    success: boolean;
    room?: RoomWithPlayers;
    error?: { code: string; message: string };
  }>;

  cancelRoom(params: { roomId: string; hostUserId: string }): Promise<{
    success: boolean;
    room?: RoomWithPlayers;
    error?: { code: string; message: string };
  }>;

  listPublicRooms(gameSlug?: string): Promise<RoomWithPlayers[]>;
  close?(): Promise<void>;
}

export function generateRoomCode(): string {
  // 6-character unguessable alphanumeric code (excluding ambiguous 0, O, 1, I)
  const charset = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += charset[bytes[i]! % charset.length];
  }
  return code;
}

export function generateInviteToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim().toUpperCase()).digest('hex');
}

export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

export function hashRoomPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyRoomPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export class PostgresRoomRepository implements IRoomRepository {
  private readonly client: ReturnType<typeof postgres>;
  private readonly ownsClient: boolean;

  constructor(clientOrUrl: ReturnType<typeof postgres> | string) {
    if (typeof clientOrUrl === 'string') {
      this.client = postgres(clientOrUrl, { max: 5 });
      this.ownsClient = true;
    } else {
      this.client = clientOrUrl;
      this.ownsClient = false;
    }
  }

  public async createRoom(params: {
    gameId: string;
    hostUserId: string;
    visibility: RoomVisibility;
    maxPlayers?: number;
    durationMinutes?: number;
    password?: string;
  }): Promise<CreateRoomResult> {
    const roomCode = generateRoomCode();
    const inviteToken = generateInviteToken();
    const roomCodeHash = hashToken(roomCode);
    const inviteTokenHash = hashInviteToken(inviteToken);
    const passwordHash = params.password ? hashRoomPassword(params.password) : null;
    const maxPlayers = params.maxPlayers ?? 2;
    const durationMinutes = params.durationMinutes ?? 30;

    let createdId: string;

    await this.client.begin(async (sqlTx) => {
      // 1. Create Room row
      const roomRows = await sqlTx`
        INSERT INTO rooms (
          game_id,
          host_user_id,
          room_code_hash,
          invite_token_hash,
          password_hash,
          status,
          visibility,
          max_players,
          room_version,
          expires_at
        )
        VALUES (
          ${params.gameId},
          ${params.hostUserId},
          ${roomCodeHash},
          ${inviteTokenHash},
          ${passwordHash},
          'WAITING',
          ${params.visibility},
          ${maxPlayers},
          0,
          NOW() + (${durationMinutes} * interval '1 minute')
        )
        RETURNING id;
      `;

      createdId = roomRows[0]!.id;

      // 2. Add host as first player (seat 0)
      await sqlTx`
        INSERT INTO room_players (room_id, user_id, seat, status)
        VALUES (${createdId}, ${params.hostUserId}, 0, 'JOINED');
      `;
    });

    const fullRoom = await this.getRoomById(createdId!);
    if (!fullRoom) {
      throw new Error('Failed to retrieve newly created room');
    }

    return {
      room: fullRoom,
      roomCode,
      inviteToken,
    };
  }

  public async getRoomById(id: string): Promise<RoomWithPlayers | null> {
    const roomRows = await this.client`
      SELECT 
        r.*,
        g.slug AS game_slug,
        g.name AS game_name
      FROM rooms r
      JOIN games g ON r.game_id = g.id
      WHERE r.id = ${id}
      LIMIT 1;
    `;

    if (roomRows.length === 0 || !roomRows[0]) return null;
    return this.hydrateRoom(roomRows[0]);
  }

  public async getRoomByCode(code: string): Promise<RoomWithPlayers | null> {
    const codeHash = hashToken(code);
    const roomRows = await this.client`
      SELECT 
        r.*,
        g.slug AS game_slug,
        g.name AS game_name
      FROM rooms r
      JOIN games g ON r.game_id = g.id
      WHERE r.room_code_hash = ${codeHash}
      LIMIT 1;
    `;

    if (roomRows.length === 0 || !roomRows[0]) return null;
    return this.hydrateRoom(roomRows[0]);
  }

  public async getRoomByInviteToken(token: string): Promise<RoomWithPlayers | null> {
    const tokenHash = hashInviteToken(token);
    const roomRows = await this.client`
      SELECT 
        r.*,
        g.slug AS game_slug,
        g.name AS game_name
      FROM rooms r
      JOIN games g ON r.game_id = g.id
      WHERE r.invite_token_hash = ${tokenHash}
      LIMIT 1;
    `;

    if (roomRows.length === 0 || !roomRows[0]) return null;
    return this.hydrateRoom(roomRows[0]);
  }

  public async joinRoom(params: {
    roomId: string;
    userId: string;
    password?: string;
    authorizedByInviteOrCode?: boolean;
  }): Promise<JoinRoomResult> {
    let assignedSeat: number = -1;

    try {
      await this.client.begin(async (sqlTx) => {
        // 1. Lock room row for update to prevent concurrent race conditions
        const roomRows = await sqlTx`
          SELECT * FROM rooms
          WHERE id = ${params.roomId}
          FOR UPDATE;
        `;

        if (roomRows.length === 0 || !roomRows[0]) {
          throw new Error('ROOM_NOT_FOUND: The requested room does not exist');
        }

        const room = roomRows[0];

        // 2. Lifecycle Checks
        if (room.status !== 'WAITING') {
          throw new Error(`ROOM_NOT_JOINABLE: Room is currently in ${room.status} status`);
        }

        if (new Date(room.expires_at).getTime() <= Date.now()) {
          // Auto-expire
          await sqlTx`UPDATE rooms SET status = 'EXPIRED' WHERE id = ${params.roomId}`;
          throw new Error('ROOM_EXPIRED: This room invitation has expired');
        }

        // 2b. Private-room & password authorization checks
        if (
          room.visibility === 'PRIVATE' &&
          !params.authorizedByInviteOrCode &&
          room.host_user_id !== params.userId
        ) {
          throw new Error(
            'PRIVATE_ROOM_REQUIRES_INVITE: Joining a private room requires an invite token or room code'
          );
        }

        if (room.password_hash) {
          if (
            !params.password ||
            !verifyRoomPassword(params.password, String(room.password_hash))
          ) {
            throw new Error('INVALID_ROOM_PASSWORD: Invalid or missing room password');
          }
        }

        // 3. Existing Membership Check
        const existingPlayer = await sqlTx`
          SELECT * FROM room_players
          WHERE room_id = ${params.roomId} AND user_id = ${params.userId} AND status != 'LEFT';
        `;

        if (existingPlayer.length > 0) {
          throw new Error('ALREADY_IN_ROOM: Player is already a member of this room');
        }

        // 4. Capacity & Seat Allocation
        const currentPlayers = await sqlTx`
          SELECT seat FROM room_players
          WHERE room_id = ${params.roomId} AND status != 'LEFT'
          ORDER BY seat ASC;
        `;

        if (currentPlayers.length >= room.max_players) {
          throw new Error('ROOM_FULL: Room capacity has been reached');
        }

        // Find lowest free seat index (0, 1, 2, ...)
        const takenSeats = new Set(currentPlayers.map((p) => Number(p.seat)));
        let freeSeat = 0;
        while (takenSeats.has(freeSeat)) {
          freeSeat++;
        }
        assignedSeat = freeSeat;

        // 5. Insert player into seat
        await sqlTx`
          INSERT INTO room_players (room_id, user_id, seat, status)
          VALUES (${params.roomId}, ${params.userId}, ${assignedSeat}, 'JOINED')
          ON CONFLICT (room_id, user_id) DO UPDATE SET
            seat = ${assignedSeat},
            status = 'JOINED',
            left_at = NULL;
        `;

        // 6. If room reaches capacity, mark status as READY, otherwise stay WAITING; increment room_version
        const nextStatus = currentPlayers.length + 1 >= room.max_players ? 'READY' : 'WAITING';
        await sqlTx`
          UPDATE rooms
          SET 
            status = ${nextStatus},
            room_version = room_version + 1
          WHERE id = ${params.roomId};
        `;
      });

      const updatedRoom = await this.getRoomById(params.roomId);
      return {
        success: true,
        seat: assignedSeat,
        room: updatedRoom!,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const [code, ...rest] = msg.split(': ');
      return {
        success: false,
        error: {
          code: code || 'JOIN_FAILED',
          message: rest.join(': ') || msg,
        },
      };
    }
  }

  public async leaveRoom(params: { roomId: string; userId: string }): Promise<{
    success: boolean;
    room?: RoomWithPlayers;
    error?: { code: string; message: string };
  }> {
    try {
      await this.client.begin(async (sqlTx) => {
        const roomRows = await sqlTx`
          SELECT * FROM rooms WHERE id = ${params.roomId} FOR UPDATE;
        `;
        if (roomRows.length === 0 || !roomRows[0]) {
          throw new Error('ROOM_NOT_FOUND: Room does not exist');
        }
        const room = roomRows[0];

        // Update player status to LEFT
        await sqlTx`
          UPDATE room_players
          SET status = 'LEFT', left_at = NOW()
          WHERE room_id = ${params.roomId} AND user_id = ${params.userId};
        `;

        // If host leaves a WAITING room, cancel the room
        if (room.host_user_id === params.userId && ['WAITING', 'READY'].includes(room.status)) {
          await sqlTx`
            UPDATE rooms
            SET status = 'CANCELLED', room_version = room_version + 1
            WHERE id = ${params.roomId};
          `;
        } else {
          // Re-evaluate if room drops from READY back to WAITING
          const activePlayers = await sqlTx`
            SELECT count(*)::int AS count FROM room_players
            WHERE room_id = ${params.roomId} AND status != 'LEFT';
          `;
          const activeCount = activePlayers[0]?.count ?? 0;
          const nextStatus =
            activeCount < room.max_players && room.status === 'READY' ? 'WAITING' : room.status;

          await sqlTx`
            UPDATE rooms
            SET status = ${nextStatus}, room_version = room_version + 1
            WHERE id = ${params.roomId};
          `;
        }
      });

      const updated = await this.getRoomById(params.roomId);
      return { success: true, room: updated! };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        error: { code: 'LEAVE_FAILED', message: msg },
      };
    }
  }

  public async cancelRoom(params: { roomId: string; hostUserId: string }): Promise<{
    success: boolean;
    room?: RoomWithPlayers;
    error?: { code: string; message: string };
  }> {
    try {
      const room = await this.getRoomById(params.roomId);
      if (!room) {
        return { success: false, error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } };
      }

      if (room.hostUserId !== params.hostUserId) {
        return {
          success: false,
          error: { code: 'UNAUTHORIZED_HOST', message: 'Only the room host may cancel this room' },
        };
      }

      await this.client`
        UPDATE rooms
        SET status = 'CANCELLED', room_version = room_version + 1
        WHERE id = ${params.roomId};
      `;

      const updated = await this.getRoomById(params.roomId);
      return { success: true, room: updated! };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: { code: 'CANCEL_FAILED', message: msg } };
    }
  }

  public async listPublicRooms(gameSlug?: string): Promise<RoomWithPlayers[]> {
    const rows = gameSlug
      ? await this.client`
          SELECT 
            r.*,
            g.slug AS game_slug,
            g.name AS game_name
          FROM rooms r
          JOIN games g ON r.game_id = g.id
          WHERE r.visibility = 'PUBLIC'
            AND r.status IN ('WAITING', 'READY')
            AND r.expires_at > NOW()
            AND g.slug = ${gameSlug}
          ORDER BY r.created_at DESC
          LIMIT 20;
        `
      : await this.client`
          SELECT 
            r.*,
            g.slug AS game_slug,
            g.name AS game_name
          FROM rooms r
          JOIN games g ON r.game_id = g.id
          WHERE r.visibility = 'PUBLIC'
            AND r.status IN ('WAITING', 'READY')
            AND r.expires_at > NOW()
          ORDER BY r.created_at DESC
          LIMIT 20;
        `;

    const results: RoomWithPlayers[] = [];
    for (const row of rows) {
      const hydrated = await this.hydrateRoom(row);
      results.push(hydrated);
    }
    return results;
  }

  public async close(): Promise<void> {
    if (this.ownsClient) {
      await this.client.end({ timeout: 2 });
    }
  }

  private async hydrateRoom(row: Record<string, unknown>): Promise<RoomWithPlayers> {
    const roomId = String(row.id);
    const playerRows = await this.client`
      SELECT 
        rp.room_id,
        rp.user_id,
        rp.seat,
        rp.status,
        rp.joined_at,
        rp.left_at,
        u.display_name,
        u.telegram_username,
        u.avatar_url
      FROM room_players rp
      JOIN users u ON rp.user_id = u.id
      WHERE rp.room_id = ${roomId} AND rp.status != 'LEFT'
      ORDER BY rp.seat ASC;
    `;

    const players: RoomPlayerRecord[] = playerRows.map((p) => ({
      roomId: String(p.room_id),
      userId: String(p.user_id),
      displayName: String(p.display_name),
      telegramUsername: p.telegram_username ? String(p.telegram_username) : null,
      avatarUrl: p.avatar_url ? String(p.avatar_url) : null,
      seat: Number(p.seat),
      status: p.status as RoomPlayerStatus,
      joinedAt: new Date(String(p.joined_at)),
      leftAt: p.left_at ? new Date(String(p.left_at)) : null,
    }));

    return {
      id: roomId,
      gameId: String(row.game_id),
      hostUserId: String(row.host_user_id),
      roomCodeHash: String(row.room_code_hash),
      inviteTokenHash: String(row.invite_token_hash),
      status: row.status as RoomStatus,
      visibility: row.visibility as RoomVisibility,
      hasPassword: Boolean(row.password_hash),
      maxPlayers: Number(row.max_players),
      roomVersion: Number(row.room_version),
      expiresAt: new Date(String(row.expires_at)),
      createdAt: new Date(String(row.created_at)),
      startedAt: row.started_at ? new Date(String(row.started_at)) : null,
      endedAt: row.ended_at ? new Date(String(row.ended_at)) : null,
      gameSlug: String(row.game_slug),
      gameName: String(row.game_name),
      players,
    };
  }
}

/**
 * High-performance In-Memory Room Repository for fast, deterministic tests and local development.
 */
export class InMemoryRoomRepository implements IRoomRepository {
  private readonly rooms = new Map<string, RoomRecord & { gameSlug: string; gameName: string }>();
  private readonly passwordHashes = new Map<string, string>();
  private readonly players = new Map<string, RoomPlayerRecord[]>(); // roomId -> players
  private readonly codeIndex = new Map<string, string>(); // codeHash -> roomId
  private readonly tokenIndex = new Map<string, string>(); // tokenHash -> roomId

  public async createRoom(params: {
    gameId: string;
    hostUserId: string;
    visibility: RoomVisibility;
    maxPlayers?: number;
    durationMinutes?: number;
    hostDisplayName?: string;
    password?: string;
  }): Promise<CreateRoomResult> {
    const id = crypto.randomUUID();
    const roomCode = generateRoomCode();
    const inviteToken = generateInviteToken();
    const roomCodeHash = hashToken(roomCode);
    const inviteTokenHash = hashInviteToken(inviteToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (params.durationMinutes ?? 30) * 60 * 1000);

    const roomData: RoomRecord & { gameSlug: string; gameName: string } = {
      id,
      gameId: params.gameId,
      hostUserId: params.hostUserId,
      roomCodeHash,
      inviteTokenHash,
      status: 'WAITING',
      visibility: params.visibility,
      hasPassword: Boolean(params.password),
      maxPlayers: params.maxPlayers ?? 2,
      roomVersion: 0,
      expiresAt,
      createdAt: now,
      startedAt: null,
      endedAt: null,
      gameSlug: 'xo',
      gameName: 'XO (Tic-Tac-Toe)',
    };

    if (params.password) {
      this.passwordHashes.set(id, hashRoomPassword(params.password));
    }

    const hostPlayer: RoomPlayerRecord = {
      roomId: id,
      userId: params.hostUserId,
      displayName: params.hostDisplayName || 'Host Player',
      telegramUsername: 'host_user',
      avatarUrl: null,
      seat: 0,
      status: 'JOINED',
      joinedAt: now,
      leftAt: null,
    };

    this.rooms.set(id, roomData);
    this.players.set(id, [hostPlayer]);
    this.codeIndex.set(roomCodeHash, id);
    this.tokenIndex.set(inviteTokenHash, id);

    const roomWithPlayers: RoomWithPlayers = {
      ...roomData,
      players: [hostPlayer],
    };

    return {
      room: roomWithPlayers,
      roomCode,
      inviteToken,
    };
  }

  public async getRoomById(id: string): Promise<RoomWithPlayers | null> {
    const room = this.rooms.get(id);
    if (!room) return null;
    const players = (this.players.get(id) || []).filter((p) => p.status !== 'LEFT');
    return {
      ...room,
      players,
    };
  }

  public async getRoomByCode(code: string): Promise<RoomWithPlayers | null> {
    const hash = hashToken(code);
    const roomId = this.codeIndex.get(hash);
    if (!roomId) return null;
    return this.getRoomById(roomId);
  }

  public async getRoomByInviteToken(token: string): Promise<RoomWithPlayers | null> {
    const hash = hashInviteToken(token);
    const roomId = this.tokenIndex.get(hash);
    if (!roomId) return null;
    return this.getRoomById(roomId);
  }

  public async joinRoom(params: {
    roomId: string;
    userId: string;
    displayName?: string;
    telegramUsername?: string;
    password?: string;
    authorizedByInviteOrCode?: boolean;
  }): Promise<JoinRoomResult> {
    const room = this.rooms.get(params.roomId);
    if (!room) {
      return { success: false, error: { code: 'ROOM_NOT_FOUND', message: 'Room does not exist' } };
    }

    if (room.status !== 'WAITING') {
      return {
        success: false,
        error: { code: 'ROOM_NOT_JOINABLE', message: `Room is in ${room.status} status` },
      };
    }

    if (room.expiresAt.getTime() <= Date.now()) {
      room.status = 'EXPIRED';
      return { success: false, error: { code: 'ROOM_EXPIRED', message: 'Room has expired' } };
    }

    if (
      room.visibility === 'PRIVATE' &&
      !params.authorizedByInviteOrCode &&
      room.hostUserId !== params.userId
    ) {
      return {
        success: false,
        error: {
          code: 'PRIVATE_ROOM_REQUIRES_INVITE',
          message: 'Joining a private room requires an invite token or room code',
        },
      };
    }

    const storedPasswordHash = this.passwordHashes.get(params.roomId);
    if (storedPasswordHash) {
      if (!params.password || !verifyRoomPassword(params.password, storedPasswordHash)) {
        return {
          success: false,
          error: {
            code: 'INVALID_ROOM_PASSWORD',
            message: 'Invalid or missing room password',
          },
        };
      }
    }

    const currentPlayers = this.players.get(params.roomId) || [];
    const activePlayers = currentPlayers.filter((p) => p.status !== 'LEFT');

    if (activePlayers.some((p) => p.userId === params.userId)) {
      return {
        success: false,
        error: { code: 'ALREADY_IN_ROOM', message: 'Player is already in this room' },
      };
    }

    if (activePlayers.length >= room.maxPlayers) {
      return { success: false, error: { code: 'ROOM_FULL', message: 'Room is full' } };
    }

    // Allocate lowest free seat
    const takenSeats = new Set(activePlayers.map((p) => p.seat));
    let freeSeat = 0;
    while (takenSeats.has(freeSeat)) {
      freeSeat++;
    }

    const newPlayer: RoomPlayerRecord = {
      roomId: params.roomId,
      userId: params.userId,
      displayName: params.displayName || `Player_${params.userId.slice(0, 6)}`,
      telegramUsername: params.telegramUsername || null,
      avatarUrl: null,
      seat: freeSeat,
      status: 'JOINED',
      joinedAt: new Date(),
      leftAt: null,
    };

    activePlayers.push(newPlayer);
    this.players.set(params.roomId, activePlayers);

    // Monotonic room_version increment
    room.roomVersion += 1;
    if (activePlayers.length >= room.maxPlayers) {
      room.status = 'READY';
    }

    return {
      success: true,
      seat: freeSeat,
      room: {
        ...room,
        players: activePlayers,
      },
    };
  }

  public async leaveRoom(params: { roomId: string; userId: string }): Promise<{
    success: boolean;
    room?: RoomWithPlayers;
    error?: { code: string; message: string };
  }> {
    const room = this.rooms.get(params.roomId);
    if (!room) {
      return { success: false, error: { code: 'ROOM_NOT_FOUND', message: 'Room does not exist' } };
    }

    const currentPlayers = this.players.get(params.roomId) || [];
    const player = currentPlayers.find((p) => p.userId === params.userId && p.status !== 'LEFT');

    if (!player) {
      return { success: false, error: { code: 'NOT_IN_ROOM', message: 'Player is not in room' } };
    }

    player.status = 'LEFT';
    player.leftAt = new Date();
    room.roomVersion += 1;

    // If host leaves WAITING room, cancel it
    if (room.hostUserId === params.userId && ['WAITING', 'READY'].includes(room.status)) {
      room.status = 'CANCELLED';
    } else {
      const activeCount = currentPlayers.filter((p) => p.status !== 'LEFT').length;
      if (activeCount < room.maxPlayers && room.status === 'READY') {
        room.status = 'WAITING';
      }
    }

    return {
      success: true,
      room: {
        ...room,
        players: currentPlayers.filter((p) => p.status !== 'LEFT'),
      },
    };
  }

  public async cancelRoom(params: { roomId: string; hostUserId: string }): Promise<{
    success: boolean;
    room?: RoomWithPlayers;
    error?: { code: string; message: string };
  }> {
    const room = this.rooms.get(params.roomId);
    if (!room) {
      return { success: false, error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } };
    }

    if (room.hostUserId !== params.hostUserId) {
      return {
        success: false,
        error: { code: 'UNAUTHORIZED_HOST', message: 'Only host can cancel room' },
      };
    }

    room.status = 'CANCELLED';
    room.roomVersion += 1;

    return {
      success: true,
      room: {
        ...room,
        players: (this.players.get(params.roomId) || []).filter((p) => p.status !== 'LEFT'),
      },
    };
  }

  public async listPublicRooms(gameSlug?: string): Promise<RoomWithPlayers[]> {
    const result: RoomWithPlayers[] = [];
    const now = Date.now();

    for (const room of this.rooms.values()) {
      if (
        room.visibility === 'PUBLIC' &&
        ['WAITING', 'READY'].includes(room.status) &&
        room.expiresAt.getTime() > now
      ) {
        if (!gameSlug || room.gameSlug === gameSlug) {
          const players = (this.players.get(room.id) || []).filter((p) => p.status !== 'LEFT');
          result.push({
            ...room,
            players,
          });
        }
      }
    }

    return result.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  public clear(): void {
    this.rooms.clear();
    this.players.clear();
    this.codeIndex.clear();
    this.tokenIndex.clear();
  }
}
