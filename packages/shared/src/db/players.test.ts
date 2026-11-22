import { describe, it, expect, beforeEach } from 'vitest';
import {
  InMemoryPlayerRepository,
  toPlayerProfileDto,
  ACTIVE_TERMS_POLICY_VERSION,
} from './players.js';

describe('Player Baseline Service & Repository (Unit Tests)', () => {
  let repo: InMemoryPlayerRepository;

  beforeEach(() => {
    repo = new InMemoryPlayerRepository();
  });

  it('bootstraps a new player account with status NEW and isNew=true', async () => {
    const telegramUser = {
      id: 99887766,
      first_name: 'Dawit',
      last_name: 'Tadesse',
      username: 'dawit_t',
      photo_url: 'https://t.me/i/userpic/320/dawit.jpg',
    };

    const { player, isNew } = await repo.bootstrapPlayer(telegramUser);
    expect(isNew).toBe(true);
    expect(player.telegramUserId).toBe(99887766);
    expect(player.displayName).toBe('Dawit Tadesse');
    expect(player.telegramUsername).toBe('dawit_t');
    expect(player.avatarUrl).toBe('https://t.me/i/userpic/320/dawit.jpg');
    expect(player.status).toBe('NEW');
    expect(player.locale).toBe('en');
    expect(player.id).toBeDefined();
    expect(player.createdAt).toBeInstanceOf(Date);
  });

  it('retrieves existing player on subsequent login and preserves custom display name', async () => {
    const telegramUser = {
      id: 11223344,
      first_name: 'Sara',
      username: 'sara_original',
    };

    const first = await repo.bootstrapPlayer(telegramUser);
    expect(first.isNew).toBe(true);

    // Player updates custom display name in profile
    await repo.updateProfile(first.player.id, { displayName: 'Sara The Champion' });

    // Subsequent login with updated Telegram username and avatar
    const second = await repo.bootstrapPlayer({
      id: 11223344,
      first_name: 'Sara NewName',
      username: 'sara_updated',
      photo_url: 'https://example.com/avatar2.jpg',
    });

    expect(second.isNew).toBe(false);
    expect(second.player.id).toBe(first.player.id);
    // Custom display name must be preserved!
    expect(second.player.displayName).toBe('Sara The Champion');
    expect(second.player.telegramUsername).toBe('sara_updated');
    expect(second.player.avatarUrl).toBe('https://example.com/avatar2.jpg');
    expect(second.player.lastSeenAt.getTime()).toBeGreaterThanOrEqual(
      first.player.lastSeenAt.getTime()
    );
  });

  it('allows onboarding terms acceptance with active policy version and transitions to ACTIVE', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 33445566,
      first_name: 'Solomon',
    });
    expect(player.status).toBe('NEW');

    const result = await repo.acceptTerms(player.id, ACTIVE_TERMS_POLICY_VERSION);
    expect(result.success).toBe(true);
    expect(result.player?.status).toBe('ACTIVE');

    // Verify both terms and privacy consents were recorded
    const consents = repo.getConsents();
    expect(consents.length).toBe(2);
    expect(consents.some((c) => c.consentType === 'TERMS_OF_SERVICE')).toBe(true);
    expect(consents.some((c) => c.consentType === 'PRIVACY_POLICY')).toBe(true);
    expect(consents.every((c) => c.policyVersion === ACTIVE_TERMS_POLICY_VERSION)).toBe(true);
  });

  it('rejects onboarding terms with invalid or outdated policy version', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 33445577,
      first_name: 'PolicyTestUser',
    });

    const result = await repo.acceptTerms(player.id, 'OLD_POLICY_V0');
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe('INVALID_POLICY_VERSION');
    expect(result.player).toBeUndefined();
  });

  it('rejects terms acceptance for suspended or deletion-pending players', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 44556677,
      first_name: 'SuspendedUser',
    });

    // Manually set to SUSPENDED
    const p = await repo.findById(player.id);
    if (p) p.status = 'SUSPENDED';

    const result = await repo.acceptTerms(player.id, ACTIVE_TERMS_POLICY_VERSION);
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe('ACCOUNT_STATUS_INVALID');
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

  it('handles account deletion request with 30-day scheduled grace period and cancellation', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 66778899,
      first_name: 'LeavingUser',
    });

    const pending = await repo.requestDeletion(player.id, 'No longer using Telegram');
    expect(pending?.status).toBe('DELETION_PENDING');
    expect(pending?.deletionRequestedAt).toBeInstanceOf(Date);
    expect(pending?.deletionScheduledAt).toBeInstanceOf(Date);
    expect(pending?.deletionReason).toBe('No longer using Telegram');

    // Scheduled date should be ~30 days in the future
    const daysDiff =
      (pending!.deletionScheduledAt!.getTime() - pending!.deletionRequestedAt!.getTime()) /
      (1000 * 60 * 60 * 24);
    expect(Math.round(daysDiff)).toBe(30);

    // Cancel deletion restores to ACTIVE
    const restored = await repo.cancelDeletion(player.id);
    expect(restored?.status).toBe('ACTIVE');
    expect(restored?.deletionRequestedAt).toBeNull();
    expect(restored?.deletionScheduledAt).toBeNull();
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

  it('toPlayerProfileDto strictly omits telegramUserId and internal fields', async () => {
    const { player } = await repo.bootstrapPlayer({
      id: 88990011,
      first_name: 'DtoUser',
      username: 'dto_user',
    });

    const dto = toPlayerProfileDto(player, {
      gamesPlayed: 5,
      wins: 3,
      losses: 2,
      draws: 0,
    });

    expect((dto as unknown as Record<string, unknown>).telegramUserId).toBeUndefined();
    expect(dto.id).toBe(player.id);
    expect(dto.displayName).toBe(player.displayName);
    expect(dto.stats?.gamesPlayed).toBe(5);

    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain('88990011');
  });
});
