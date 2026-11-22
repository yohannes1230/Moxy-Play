import { describe, it, expect, beforeEach } from 'vitest';
import { InMemoryPlayerRepository } from './players.js';

describe('Player Baseline Service & Repository (Unit Tests)', () => {
  let repo: InMemoryPlayerRepository;

  beforeEach(() => {
    repo = new InMemoryPlayerRepository();
  });

  it('bootstraps a new player account with status NEW', async () => {
    const telegramUser = {
      id: 99887766,
      first_name: 'Dawit',
      last_name: 'Tadesse',
      username: 'dawit_t',
    };

    const { player, isNew } = await repo.bootstrapPlayer(telegramUser);
    expect(isNew).toBe(true);
    expect(player.telegramUserId).toBe(99887766);
    expect(player.displayName).toBe('Dawit Tadesse');
    expect(player.telegramUsername).toBe('dawit_t');
    expect(player.status).toBe('NEW');
    expect(player.locale).toBe('en');
    expect(player.id).toBeDefined();
    expect(player.createdAt).toBeInstanceOf(Date);
  });

  it('retrieves and updates existing player on subsequent authentication', async () => {
    const telegramUser = {
      id: 11223344,
      first_name: 'Sara',
      username: 'sara_original',
    };

    const first = await repo.bootstrapPlayer(telegramUser);
    expect(first.isNew).toBe(true);

    // Re-authenticate with updated username
    const second = await repo.bootstrapPlayer({
      ...telegramUser,
      username: 'sara_updated',
    });

    expect(second.isNew).toBe(false);
    expect(second.player.id).toBe(first.player.id);
    expect(second.player.telegramUsername).toBe('sara_updated');
    expect(second.player.lastSeenAt.getTime()).toBeGreaterThanOrEqual(
      first.player.lastSeenAt.getTime()
    );
  });

  it('allows onboarding terms acceptance and transitions to ACTIVE', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 33445566,
      first_name: 'Solomon',
    });
    expect(player.status).toBe('NEW');

    const activated = await repo.acceptTerms(player.id, '1.4');
    expect(activated).not.toBeNull();
    expect(activated?.status).toBe('ACTIVE');
  });

  it('prevents suspended or deleted players from reactivating via terms acceptance', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 44556677,
      first_name: 'SuspendedUser',
    });

    // Manually set to SUSPENDED
    const p = await repo.findById(player.id);
    if (p) p.status = 'SUSPENDED';

    const result = await repo.acceptTerms(player.id, '1.4');
    expect(result?.status).toBe('SUSPENDED');
  });

  it('updates display name and locale with validation', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 55667788,
      first_name: 'Old Name',
    });

    const updated = await repo.updateProfile(player.id, {
      displayName: 'New Awesome Name',
      locale: 'am',
    });

    expect(updated?.displayName).toBe('New Awesome Name');
    expect(updated?.locale).toBe('am');
  });

  it('handles account deletion request by transitioning to DELETION_PENDING', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 66778899,
      first_name: 'LeavingUser',
    });

    const pending = await repo.requestDeletion(player.id);
    expect(pending?.status).toBe('DELETION_PENDING');
  });

  it('returns public profile strictly excluding private identifiers', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 77889900,
      first_name: 'PublicUser',
      username: 'public_handle',
    });

    const publicProfile = await repo.getPublicProfile(player.id);
    expect(publicProfile).not.toBeNull();
    expect(publicProfile?.displayName).toBe('PublicUser');
    expect(publicProfile?.telegramUsername).toBe('public_handle');
    expect(publicProfile?.stats).toEqual({
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
    });

    // Verify private data is absent from public profile
    const rawJson = JSON.stringify(publicProfile);
    expect(rawJson).not.toContain('77889900'); // telegramUserId not in public profile
    expect(rawJson).not.toContain('phone');
  });
});
