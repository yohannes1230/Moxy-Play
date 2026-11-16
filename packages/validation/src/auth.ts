import { z } from 'zod';

export const telegramAuthHeaderSchema = z.object({
  authorization: z.string().startsWith('Bearer ', {
    message: 'Authorization header must start with Bearer',
  }),
});

export const devMockAuthQuerySchema = z.object({
  mockUser: z.coerce.number().int().min(1).max(4),
});

export const userConsentSchema = z.object({
  consentType: z.enum(['TERMS_OF_SERVICE', 'PRIVACY_POLICY', 'ANALYTICS']),
  policyVersion: z.string().min(1),
});
