import { z } from 'zod';

export const ACTIVE_TERMS_POLICY_VERSION = 'TERMS_DRAFT_2026_V1';

export const updateProfileSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1, { message: 'Display name cannot be empty' })
      .max(64, { message: 'Display name cannot exceed 64 characters' })
      .optional(),
    locale: z.enum(['en', 'am', 'om', 'ti']).optional(),
  })
  .strict();

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const acceptTermsSchema = z
  .object({
    policyVersion: z
      .literal(ACTIVE_TERMS_POLICY_VERSION, {
        errorMap: () => ({
          message: `Policy version must match active server policy ${ACTIVE_TERMS_POLICY_VERSION}`,
        }),
      })
      .default(ACTIVE_TERMS_POLICY_VERSION),
    acceptedTerms: z.literal(true, {
      errorMap: () => ({
        message: 'Terms of service must be accepted to activate account',
      }),
    }),
    acceptedPrivacy: z
      .literal(true, {
        errorMap: () => ({
          message: 'Privacy policy must be accepted to activate account',
        }),
      })
      .default(true),
  })
  .strict();

export type AcceptTermsInput = z.infer<typeof acceptTermsSchema>;

export const requestDeletionSchema = z
  .object({
    confirmation: z.literal('DELETE_MY_ACCOUNT', {
      errorMap: () => ({ message: 'Must confirm deletion with DELETE_MY_ACCOUNT' }),
    }),
    reason: z.string().max(500).optional(),
  })
  .strict();

export type RequestDeletionInput = z.infer<typeof requestDeletionSchema>;

export const cancelDeletionSchema = z
  .object({
    confirmation: z.literal('CANCEL_DELETION', {
      errorMap: () => ({ message: 'Must confirm cancellation with CANCEL_DELETION' }),
    }),
  })
  .strict();

export type CancelDeletionInput = z.infer<typeof cancelDeletionSchema>;
