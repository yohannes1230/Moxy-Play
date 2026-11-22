import { describe, it, expect } from 'vitest';
import { updateProfileSchema, acceptTermsSchema, requestDeletionSchema } from './player.js';

describe('Player Baseline Validation Schemas', () => {
  describe('updateProfileSchema', () => {
    it('accepts valid display name and locale', () => {
      const result = updateProfileSchema.safeParse({
        displayName: 'Abebe Bikila',
        locale: 'am',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.displayName).toBe('Abebe Bikila');
        expect(result.data.locale).toBe('am');
      }
    });

    it('trims whitespace from display name', () => {
      const result = updateProfileSchema.safeParse({
        displayName: '  Clean Name  ',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.displayName).toBe('Clean Name');
      }
    });

    it('rejects empty display name string', () => {
      const result = updateProfileSchema.safeParse({
        displayName: '   ',
      });
      expect(result.success).toBe(false);
    });

    it('rejects display name exceeding 64 characters', () => {
      const result = updateProfileSchema.safeParse({
        displayName: 'a'.repeat(65),
      });
      expect(result.success).toBe(false);
    });

    it('rejects invalid locale', () => {
      const result = updateProfileSchema.safeParse({
        locale: 'invalid_locale',
      });
      expect(result.success).toBe(false);
    });

    it('rejects unrecognized extra fields (strict schema)', () => {
      const result = updateProfileSchema.safeParse({
        displayName: 'Valid',
        unauthorizedField: 123,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('acceptTermsSchema', () => {
    it('accepts valid terms acceptance payload', () => {
      const result = acceptTermsSchema.safeParse({
        acceptedTerms: true,
        policyVersion: '1.4',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.acceptedTerms).toBe(true);
        expect(result.data.policyVersion).toBe('1.4');
      }
    });

    it('defaults policyVersion to 1.0 when omitted', () => {
      const result = acceptTermsSchema.safeParse({
        acceptedTerms: true,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.policyVersion).toBe('1.0');
      }
    });

    it('rejects acceptedTerms: false', () => {
      const result = acceptTermsSchema.safeParse({
        acceptedTerms: false,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('requestDeletionSchema', () => {
    it('accepts correct deletion confirmation', () => {
      const result = requestDeletionSchema.safeParse({
        confirmation: 'DELETE_MY_ACCOUNT',
        reason: 'No longer playing',
      });
      expect(result.success).toBe(true);
    });

    it('rejects incorrect deletion confirmation string', () => {
      const result = requestDeletionSchema.safeParse({
        confirmation: 'yes',
      });
      expect(result.success).toBe(false);
    });
  });
});
