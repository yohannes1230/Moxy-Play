import { z } from 'zod';

/**
 * Normalizes an Ethiopian phone number to canonical E.164 format (+2519XXXXXXXX or +2517XXXXXXXX).
 * Supports:
 * - Ethio telecom (+251 9... / 09... / 9...)
 * - Safaricom Ethiopia (+251 7... / 07... / 7...)
 *
 * Rejects invalid prefixes, non-digit characters (other than leading +), or incorrect lengths.
 */
export function normalizeEthiopianPhone(input: string): string {
  if (!input || typeof input !== 'string') {
    throw new Error('Invalid phone number: input must be a non-empty string');
  }

  // Remove whitespace, hyphens, and parentheses
  const cleaned = input.trim().replace(/[\s\-()]/g, '');

  let nationalNumber: string;

  if (cleaned.startsWith('+251')) {
    nationalNumber = cleaned.slice(4);
  } else if (cleaned.startsWith('251')) {
    nationalNumber = cleaned.slice(3);
  } else if (cleaned.startsWith('0')) {
    nationalNumber = cleaned.slice(1);
  } else {
    nationalNumber = cleaned;
  }

  // National number must be exactly 9 digits, starting with 9 (Ethio telecom) or 7 (Safaricom)
  if (!/^[79]\d{8}$/.test(nationalNumber)) {
    throw new Error(
      `Invalid Ethiopian phone number: must be a 9-digit mobile number starting with 9 or 7, received: "${input}"`
    );
  }

  return `+251${nationalNumber}`;
}

export function isValidEthiopianPhone(input: string): boolean {
  try {
    normalizeEthiopianPhone(input);
    return true;
  } catch {
    return false;
  }
}

export const ethiopianPhoneSchema = z.string().transform((val, ctx) => {
  try {
    return normalizeEthiopianPhone(val);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : 'Invalid Ethiopian phone number',
    });
    return z.NEVER;
  }
});
