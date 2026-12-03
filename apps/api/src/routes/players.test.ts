import { describe, it, expect, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { loadEnv } from '@moxy-play/config';
import { InMemoryPlayerRepository, ACTIVE_TERMS_POLICY_VERSION } from '@moxy-play/shared';
import { buildServer } from '../server.js';

describe('Player Baseline & Lobby Routes', () => {
  const env = loadEnv();
  let playerRepo: InMemoryPlayerRepository;
  let app: Awaited<ReturnType<typeof buildServer>>['app'];

  beforeEach(async () => {
    playerRepo = new InMemoryPlayerRepository();
    const server = await buildServer({ playerRepo });
    app = server.app;
  });

  function generateTestToken(userId: string, isDevMock = false) {
    return jwt.sign(
      {
        sub: userId,
        displayName: 'Test User',
        isDevMock,
      },
      env.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: 'moxy-play-api',
        audience: 'moxy-play-client',
        expiresIn: 3600,
      }
    );
  }

  describe('GET /api/v1/players/me', () => {
    it('rejects unauthenticated request with 401', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/players/me',
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('AUTH_TOKEN_REQUIRED');
    });

    it('returns player profile strictly omitting private Telegram user ID (ADR-012)', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 99112233,
        first_name: 'Almaz',
        username: 'almaz_tg',
      });

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/players/me',
        headers: {
          authorization: `Bearer ${token}`,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.id).toBe(player.id);
      expect(body.displayName).toBe('Almaz');
      expect(body.telegramUsername).toBe('almaz_tg');
      expect(body.status).toBe('NEW');
      expect(body.stats).toEqual({
        gamesPlayed: 0,
        wins: 0,
        losses: 0,
        draws: 0,
      });

      // Assert private telegramUserId is NOT exposed
      expect(body.telegramUserId).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain('99112233');
    });
  });

  describe('PATCH /api/v1/players/me', () => {
    it('updates player display name and locale with validation, omitting telegramUserId', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 88223344,
        first_name: 'Initial Name',
      });

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/players/me',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          displayName: 'Updated Name',
          locale: 'am',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.displayName).toBe('Updated Name');
      expect(body.locale).toBe('am');
      expect(body.telegramUserId).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain('88223344');

      // Verify repository updated
      const updated = await playerRepo.findById(player.id);
      expect(updated?.displayName).toBe('Updated Name');
      expect(updated?.locale).toBe('am');
    });

    it('rejects invalid locale with 400', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 77334455,
        first_name: 'Test',
      });

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/players/me',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          locale: 'invalid_lang',
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /api/v1/players/me/accept-terms', () => {
    it('transitions new user from NEW to ACTIVE upon terms acceptance', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 66445566,
        first_name: 'NewPlayer',
      });
      expect(player.status).toBe('NEW');

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/players/me/accept-terms',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          acceptedTerms: true,
          acceptedPrivacy: true,
          policyVersion: ACTIVE_TERMS_POLICY_VERSION,
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe('ACTIVE');

      const updated = await playerRepo.findById(player.id);
      expect(updated?.status).toBe('ACTIVE');
    });

    it('rejects terms payload with invalid policyVersion', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 66445567,
        first_name: 'PolicyHacker',
      });

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/players/me/accept-terms',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          acceptedTerms: true,
          policyVersion: 'OUTDATED_V1',
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects terms payload with acceptedTerms: false', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 55556677,
        first_name: 'DecliningUser',
      });

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/players/me/accept-terms',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          acceptedTerms: false,
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /api/v1/players/me/request-deletion and cancel-deletion', () => {
    it('transitions player to DELETION_PENDING with 30-day grace period and cancels back to ACTIVE', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 44667788,
        first_name: 'LeavingPlayer',
      });

      const token = generateTestToken(player.id);

      // 1. Request deletion
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/players/me/request-deletion',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          confirmation: 'DELETE_MY_ACCOUNT',
          reason: 'Switching apps',
        },
      });

      expect(res.statusCode).toBe(200);
      const delBody = res.json();
      expect(delBody.status).toBe('DELETION_PENDING');
      expect(delBody.scheduledAt).toBeDefined();

      const inRepo = await playerRepo.findById(player.id);
      expect(inRepo?.status).toBe('DELETION_PENDING');
      expect(inRepo?.deletionScheduledAt).toBeDefined();

      // 2. Cancel deletion restores to ACTIVE
      const cancelRes = await app.inject({
        method: 'POST',
        url: '/api/v1/players/me/cancel-deletion',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          confirmation: 'CANCEL_DELETION',
        },
      });

      expect(cancelRes.statusCode).toBe(200);
      const cancelBody = cancelRes.json();
      expect(cancelBody.status).toBe('ACTIVE');

      const restoredRepo = await playerRepo.findById(player.id);
      expect(restoredRepo?.status).toBe('ACTIVE');
      expect(restoredRepo?.deletionRequestedAt).toBeNull();
    });

    it('rejects deletion request without exact confirmation keyword', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 33778899,
        first_name: 'TypoPlayer',
      });

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/players/me/request-deletion',
        headers: {
          authorization: `Bearer ${token}`,
        },
        payload: {
          confirmation: 'delete_my_account_please',
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /api/v1/players/:id/public', () => {
    it('returns public profile for valid user ID, omitting private identifiers', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 22889900,
        first_name: 'Public Star',
        username: 'star_player',
      });

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/players/${player.id}/public`,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.id).toBe(player.id);
      expect(body.displayName).toBe('Public Star');
      expect(body.telegramUsername).toBe('star_player');
      expect(body.stats).toBeDefined();

      // Ensure no private telegram IDs or phone numbers exist in public profile
      expect(body.telegramUserId).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain('22889900');
    });

    it('returns 404 for non-existent player ID', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/players/non-existent-uuid/public',
      });

      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('PLAYER_NOT_FOUND');
    });
  });

  describe('GET /api/v1/lobby', () => {
    it('returns authenticated lobby data and game catalogue with PLANNED status', async () => {
      const { player } = await playerRepo.bootstrapPlayer({
        id: 11990011,
        first_name: 'LobbyTester',
      });

      const token = generateTestToken(player.id);

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/lobby',
        headers: {
          authorization: `Bearer ${token}`,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.player.id).toBe(player.id);
      expect(body.player.displayName).toBe('LobbyTester');
      expect(body.catalogue).toBeInstanceOf(Array);
      expect(body.catalogue.length).toBe(6);

      // Verify all games are explicitly indicated as AVAILABLE and playable in Stage 7
      body.catalogue.forEach((game: { status: string; isPlayable: boolean }) => {
        expect(game.status).toBe('AVAILABLE');
        expect(game.isPlayable).toBe(true);
      });

      // Verify onboarding payload is present with terms notice and optional legal URLs
      expect(body.onboarding).toBeDefined();
      expect(body.onboarding.termsNotice).toContain('fair play guidelines');
      expect('termsUrl' in body.onboarding).toBe(true);
      expect('privacyUrl' in body.onboarding).toBe(true);
    });
  });
});
