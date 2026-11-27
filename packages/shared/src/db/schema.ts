import {
  pgTable,
  uuid,
  bigint,
  text,
  timestamp,
  integer,
  boolean,
  jsonb,
  primaryKey,
  unique,
  check,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// 1. Users
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    telegramUserId: bigint('telegram_user_id', { mode: 'number' }).unique().notNull(),
    telegramUsername: text('telegram_username'),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    status: text('status', {
      enum: ['NEW', 'TERMS_PENDING', 'ACTIVE', 'SUSPENDED', 'DELETION_PENDING', 'DELETED'],
    })
      .notNull()
      .default('NEW'),
    locale: text('locale').notNull().default('en'),
    deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
    deletionScheduledAt: timestamp('deletion_scheduled_at', { withTimezone: true }),
    deletionReason: text('deletion_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'chk_users_status',
      sql`${table.status} IN ('NEW', 'TERMS_PENDING', 'ACTIVE', 'SUSPENDED', 'DELETION_PENDING', 'DELETED')`
    ),
  ]
);

// 2. User Consents
export const userConsents = pgTable(
  'user_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    consentType: text('consent_type').notNull(),
    policyVersion: text('policy_version').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [index('idx_user_consents_user_id').on(table.userId)]
);

// 3. Phone Verifications
export const phoneVerifications = pgTable(
  'phone_verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    phoneE164Encrypted: text('phone_e164_encrypted').notNull(),
    phoneHash: text('phone_hash').notNull(),
    status: text('status', { enum: ['PENDING', 'VERIFIED', 'FAILED', 'REVOKED'] })
      .notNull()
      .default('PENDING'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    providerReference: text('provider_reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_phone_verifications_user_id').on(table.userId),
    index('idx_phone_verifications_hash').on(table.phoneHash),
    check(
      'chk_phone_verifications_status',
      sql`${table.status} IN ('PENDING', 'VERIFIED', 'FAILED', 'REVOKED')`
    ),
  ]
);

// 4. Games Catalogue
export const games = pgTable(
  'games',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').unique().notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    minPlayers: integer('min_players').notNull().default(2),
    maxPlayers: integer('max_players').notNull().default(2),
    category: text('category', { enum: ['BOARD', 'STRATEGY', 'QUICK', 'PARTY', 'CARD'] }).notNull(),
    rulesVersion: text('rules_version').notNull().default('v1'),
    isEnabled: boolean('is_enabled').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    check(
      'chk_games_players',
      sql`${table.minPlayers} > 0 AND ${table.maxPlayers} >= ${table.minPlayers}`
    ),
    check(
      'chk_games_category',
      sql`${table.category} IN ('BOARD', 'STRATEGY', 'QUICK', 'PARTY', 'CARD')`
    ),
    check('chk_games_sort_order', sql`${table.sortOrder} >= 0`),
  ]
);

// 5. Rooms (Persistent Social & Lobby Container)
export const rooms = pgTable(
  'rooms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id),
    hostUserId: uuid('host_user_id')
      .notNull()
      .references(() => users.id),
    roomCodeHash: text('room_code_hash').unique().notNull(),
    inviteTokenHash: text('invite_token_hash').unique().notNull(),
    passwordHash: text('password_hash'),
    status: text('status', {
      enum: ['WAITING', 'READY', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED'],
    })
      .notNull()
      .default('WAITING'),
    visibility: text('visibility', { enum: ['PUBLIC', 'PRIVATE'] })
      .notNull()
      .default('PUBLIC'),
    maxPlayers: integer('max_players').notNull(),
    roomVersion: integer('room_version').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_rooms_game_id').on(table.gameId),
    index('idx_rooms_host_user_id').on(table.hostUserId),
    check(
      'chk_rooms_status',
      sql`${table.status} IN ('WAITING', 'READY', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED')`
    ),
    check('chk_rooms_visibility', sql`${table.visibility} IN ('PUBLIC', 'PRIVATE')`),
    check('chk_rooms_max_players', sql`${table.maxPlayers} >= 2`),
    check('chk_rooms_room_version', sql`${table.roomVersion} >= 0`),
  ]
);

// 6. Room Players
export const roomPlayers = pgTable(
  'room_players',
  {
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seat: integer('seat').notNull(),
    status: text('status', {
      enum: ['JOINED', 'READY', 'PLAYING', 'LEFT', 'DISCONNECTED'],
    })
      .notNull()
      .default('JOINED'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp('left_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.userId] }),
    unique('uq_room_seat').on(table.roomId, table.seat),
    index('idx_room_players_user_id').on(table.userId),
    check(
      'chk_room_players_status',
      sql`${table.status} IN ('JOINED', 'READY', 'PLAYING', 'LEFT', 'DISCONNECTED')`
    ),
    check('chk_room_players_seat', sql`${table.seat} >= 0`),
  ]
);

// 7. Matches (Authoritative Game Sessions)
export const matches = pgTable(
  'matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'restrict' }),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'restrict' }),
    rulesetVersion: text('ruleset_version').notNull(),
    stateVersion: integer('state_version').notNull().default(0),
    activeDeadlineAt: timestamp('active_deadline_at', { withTimezone: true }),
    status: text('status', {
      enum: ['IN_PROGRESS', 'COMPLETED', 'ABANDONED', 'DISPUTED', 'FAILED_ACTIVATION'],
    })
      .notNull()
      .default('IN_PROGRESS'),
    result: jsonb('result'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_matches_room_id').on(table.roomId),
    index('idx_matches_game_id').on(table.gameId),
    check(
      'chk_matches_status',
      sql`${table.status} IN ('IN_PROGRESS', 'COMPLETED', 'ABANDONED', 'DISPUTED', 'FAILED_ACTIVATION')`
    ),
    check('chk_matches_state_version', sql`${table.stateVersion} >= 0`),
  ]
);

// 8. Game Events (Immutable Event Log with Actor Integrity)
export const gameEvents = pgTable(
  'game_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    sequenceNumber: integer('sequence_number').notNull(),
    actionId: text('action_id').notNull(),
    actorType: text('actor_type', { enum: ['PLAYER', 'SYSTEM'] }).notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'restrict' }),
    eventType: text('event_type').notNull(),
    payloadJson: jsonb('payload_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_match_sequence').on(table.matchId, table.sequenceNumber),
    unique('uq_match_action').on(table.matchId, table.actionId),
    index('idx_game_events_actor_user_id').on(table.actorUserId),
    index('idx_game_events_replay').on(table.matchId, table.sequenceNumber),
    check(
      'chk_actor_integrity',
      sql`(${table.actorType} = 'PLAYER' AND ${table.actorUserId} IS NOT NULL) OR (${table.actorType} = 'SYSTEM' AND ${table.actorUserId} IS NULL)`
    ),
    check('chk_game_events_actor_type', sql`${table.actorType} IN ('PLAYER', 'SYSTEM')`),
    check('chk_game_events_sequence', sql`${table.sequenceNumber} >= 0`),
  ]
);

// 9. Match Snapshots
export const matchSnapshots = pgTable(
  'match_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    stateVersion: integer('state_version').notNull(),
    stateJson: jsonb('state_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_match_snapshot_version').on(table.matchId, table.stateVersion),
    check('chk_match_snapshots_state_version', sql`${table.stateVersion} >= 0`),
  ]
);

// 10. User Stats
export const userStats = pgTable(
  'user_stats',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    gamesPlayed: integer('games_played').notNull().default(0),
    wins: integer('wins').notNull().default(0),
    losses: integer('losses').notNull().default(0),
    draws: integer('draws').notNull().default(0),
    rating: integer('rating').notNull().default(1200),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.gameId] }),
    index('idx_user_stats_game_id').on(table.gameId),
    check(
      'chk_user_stats_non_negative',
      sql`${table.gamesPlayed} >= 0 AND ${table.wins} >= 0 AND ${table.losses} >= 0 AND ${table.draws} >= 0 AND ${table.rating} >= 0`
    ),
  ]
);

// 11. Referrals
export const referrals = pgTable(
  'referrals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    referrerUserId: uuid('referrer_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    referredUserId: uuid('referred_user_id')
      .unique()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    referralCodeHash: text('referral_code_hash').notNull(),
    attributedAt: timestamp('attributed_at', { withTimezone: true }).notNull().defaultNow(),
    qualifiedAt: timestamp('qualified_at', { withTimezone: true }),
  },
  (table) => [index('idx_referrals_referrer_user_id').on(table.referrerUserId)]
);

// 12. Reports (Abuse & Moderation)
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reporterUserId: uuid('reporter_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reportedUserId: uuid('reported_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'set null' }),
    reason: text('reason').notNull(),
    details: text('details'),
    status: text('status', { enum: ['PENDING', 'RESOLVED', 'DISMISSED'] })
      .notNull()
      .default('PENDING'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_reports_reporter_user_id').on(table.reporterUserId),
    index('idx_reports_reported_user_id').on(table.reportedUserId),
    index('idx_reports_room_id').on(table.roomId),
    index('idx_reports_reviewed_by').on(table.reviewedBy),
    check('chk_reports_status', sql`${table.status} IN ('PENDING', 'RESOLVED', 'DISMISSED')`),
  ]
);

// 13. Admin Audit Logs
export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminUserId: uuid('admin_user_id')
      .notNull()
      .references(() => users.id),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    reason: text('reason').notNull(),
    metadataJson: jsonb('metadata_json'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_admin_audit_logs_admin_user_id').on(table.adminUserId),
    index('idx_admin_audit_logs_target').on(table.targetType, table.targetId),
  ]
);

// 14. Payments (Feature Hard-Disabled in MVP)
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    providerOrderId: text('provider_order_id').unique().notNull(),
    providerTransactionId: text('provider_transaction_id'),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull().default('ETB'),
    productCode: text('product_code').notNull(),
    status: text('status', {
      enum: ['CREATED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED'],
    }).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_payments_user_id').on(table.userId),
    check(
      'chk_payments_status',
      sql`${table.status} IN ('CREATED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED')`
    ),
    check('chk_payments_amount', sql`${table.amountMinor} >= 0`),
  ]
);

// 15. Ledger Entries (Double-Entry Accounting — Feature Hard-Disabled in MVP)
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    paymentId: uuid('payment_id').references(() => payments.id),
    entryType: text('entry_type', {
      enum: ['DEPOSIT', 'FEE', 'STAKE_RESERVATION', 'PRIZE_PAYOUT', 'REFUND', 'WITHDRAWAL'],
    }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull().default('ETB'),
    reference: text('reference').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_ledger_entries_user_id').on(table.userId),
    index('idx_ledger_entries_payment_id').on(table.paymentId),
    check(
      'chk_ledger_entries_type',
      sql`${table.entryType} IN ('DEPOSIT', 'FEE', 'STAKE_RESERVATION', 'PRIZE_PAYOUT', 'REFUND', 'WITHDRAWAL')`
    ),
    check('chk_ledger_entries_amount', sql`${table.amountMinor} >= 0`),
  ]
);

// 16. Referral Tokens (Opaque SHA-256 Hashed Tokens mapped to Referrer)
export const referralTokens = pgTable(
  'referral_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    telegramUserId: bigint('telegram_user_id', { mode: 'number' }).notNull(),
    tokenHash: text('token_hash').unique().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('idx_referral_tokens_telegram_user').on(table.telegramUserId),
    index('idx_referral_tokens_hash').on(table.tokenHash),
  ]
);

// 17. Auth Sessions (Rotating Refresh Tokens)
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenFamily: uuid('token_family').notNull(),
    refreshTokenHash: text('refresh_token_hash').unique().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedBySessionId: uuid('replaced_by_session_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_auth_sessions_user_id').on(table.userId),
    index('idx_auth_sessions_token_family').on(table.tokenFamily),
    index('idx_auth_sessions_refresh_hash').on(table.refreshTokenHash),
  ]
);
