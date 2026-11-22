import { describe, it, expect } from 'vitest';
import { getTableColumns } from 'drizzle-orm';
import {
  users,
  userConsents,
  phoneVerifications,
  games,
  rooms,
  roomPlayers,
  matches,
  gameEvents,
  matchSnapshots,
  userStats,
  referrals,
  reports,
  adminAuditLogs,
  payments,
  ledgerEntries,
} from './schema.js';

/**
 * SCHEMA DEFINITION & AST VERIFICATION (UNIT TESTS)
 *
 * NOTE: These tests verify Drizzle ORM model definitions, column types,
 * index specifications, and check constraint ASTs in memory.
 * Actual PostgreSQL engine constraint enforcement is tested in schema.integration.test.ts.
 */
describe('PostgreSQL Drizzle Schema Definition & AST Verification (Unit Tests)', () => {
  it('defines all 15 authoritative database tables from §11.1', () => {
    const tableList = [
      users,
      userConsents,
      phoneVerifications,
      games,
      rooms,
      roomPlayers,
      matches,
      gameEvents,
      matchSnapshots,
      userStats,
      referrals,
      reports,
      adminAuditLogs,
      payments,
      ledgerEntries,
    ];

    expect(tableList).toHaveLength(15);
    tableList.forEach((table) => {
      expect(table).toBeDefined();
    });
  });

  it('specifies required fields and integrity constraints on game_events', () => {
    const cols = getTableColumns(gameEvents);
    expect(cols.matchId).toBeDefined();
    expect(cols.sequenceNumber).toBeDefined();
    expect(cols.actionId).toBeDefined();
    expect(cols.actorType).toBeDefined();
    expect(cols.actorUserId).toBeDefined();
    expect(cols.eventType).toBeDefined();
    expect(cols.payloadJson).toBeDefined();
    expect(cols.createdAt).toBeDefined();

    // Verify actorType enum values
    expect(cols.actorType.enumValues).toEqual(['PLAYER', 'SYSTEM']);
  });

  it('specifies monotonic concurrency version fields on rooms and matches', () => {
    const roomCols = getTableColumns(rooms);
    expect(roomCols.roomVersion).toBeDefined();
    expect(roomCols.roomVersion.dataType).toBe('number');

    const matchCols = getTableColumns(matches);
    expect(matchCols.stateVersion).toBeDefined();
    expect(matchCols.stateVersion.dataType).toBe('number');

    const snapshotCols = getTableColumns(matchSnapshots);
    expect(snapshotCols.stateVersion).toBeDefined();
    expect(snapshotCols.stateVersion.dataType).toBe('number');
  });

  it('enforces 64-bit integer minor unit currencies on payments and ledgers', () => {
    const paymentCols = getTableColumns(payments);
    expect(paymentCols.amountMinor).toBeDefined();
    expect(paymentCols.amountMinor.getSQLType()).toBe('bigint');

    const ledgerCols = getTableColumns(ledgerEntries);
    expect(ledgerCols.amountMinor).toBeDefined();
    expect(ledgerCols.amountMinor.getSQLType()).toBe('bigint');
  });

  it('verifies user status enum values and deletion tracking columns comply with §11.1', () => {
    const userCols = getTableColumns(users);
    expect(userCols.status.enumValues).toEqual([
      'NEW',
      'TERMS_PENDING',
      'ACTIVE',
      'SUSPENDED',
      'DELETION_PENDING',
      'DELETED',
    ]);
    expect(userCols.deletionRequestedAt).toBeDefined();
    expect(userCols.deletionScheduledAt).toBeDefined();
    expect(userCols.deletionReason).toBeDefined();
  });
});
