import { describe, expect, it } from 'vitest';
import { withUpdatedAt } from './utils.js';
import { users, userStats } from './schema.js';

describe('Updated At Strategy', () => {
  it('attaches updatedAt timestamp using withUpdatedAt helper', () => {
    const original = {
      displayName: 'Abebe',
      locale: 'am',
    };

    const updated = withUpdatedAt(original);

    expect(updated.displayName).toBe('Abebe');
    expect(updated.locale).toBe('am');
    expect(updated.updatedAt).toBeInstanceOf(Date);
    // Ensure timestamp is within the last few seconds
    const diffMs = Math.abs(Date.now() - updated.updatedAt.getTime());
    expect(diffMs).toBeLessThan(5000);
  });

  it('defines updatedAt column with $onUpdate in users and userStats schema definitions', () => {
    interface ColumnWithOnUpdate {
      readonly onUpdateFn?: () => unknown;
    }

    // Verify users.updatedAt has an onUpdateFn defined by Drizzle
    expect(users.updatedAt).toBeDefined();
    const usersCol = users.updatedAt as unknown as ColumnWithOnUpdate;
    expect(typeof usersCol.onUpdateFn).toBe('function');
    const userUpdateVal = usersCol.onUpdateFn?.();
    expect(userUpdateVal).toBeInstanceOf(Date);

    // Verify userStats.updatedAt has an onUpdateFn defined by Drizzle
    expect(userStats.updatedAt).toBeDefined();
    const statsCol = userStats.updatedAt as unknown as ColumnWithOnUpdate;
    expect(typeof statsCol.onUpdateFn).toBe('function');
    const statsUpdateVal = statsCol.onUpdateFn?.();
    expect(statsUpdateVal).toBeInstanceOf(Date);
  });
});
