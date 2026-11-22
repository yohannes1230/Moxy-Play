import { z } from 'zod';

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
    policyVersion: z.string().min(1).default('1.0'),
    acceptedTerms: z.literal(true, {
      errorMap: () => ({
        message: 'Terms and Privacy Notice must be accepted to activate account',
      }),
    }),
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
