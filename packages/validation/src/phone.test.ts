import { describe, it, expect } from 'vitest';
import { normalizeEthiopianPhone, isValidEthiopianPhone } from './phone.js';

describe('Ethiopian Phone Normalization', () => {
  describe('Ethio telecom (09 / +2519)', () => {
    it('normalizes local 09 format to E.164', () => {
      expect(normalizeEthiopianPhone('0911223344')).toBe('+251911223344');
    });

    it('normalizes international +2519 format to E.164', () => {
      expect(normalizeEthiopianPhone('+251911223344')).toBe('+251911223344');
    });

    it('normalizes raw 9 format without leading zero', () => {
      expect(normalizeEthiopianPhone('911223344')).toBe('+251911223344');
    });

    it('normalizes formatted phone with spaces, dashes, or parentheses', () => {
      expect(normalizeEthiopianPhone('+251 (911) 22-33-44')).toBe('+251911223344');
      expect(normalizeEthiopianPhone('09 11 22 33 44')).toBe('+251911223344');
    });
  });

  describe('Safaricom Ethiopia (07 / +2517)', () => {
    it('normalizes local 07 format to E.164', () => {
      expect(normalizeEthiopianPhone('0711223344')).toBe('+251711223344');
    });

    it('normalizes international +2517 format to E.164', () => {
      expect(normalizeEthiopianPhone('+251711223344')).toBe('+251711223344');
    });

    it('normalizes raw 7 format without leading zero', () => {
      expect(normalizeEthiopianPhone('711223344')).toBe('+251711223344');
    });
  });

  describe('Invalid Inputs Rejection', () => {
    it('rejects numbers with non-Ethiopian mobile prefixes (e.g. 08, 05)', () => {
      expect(() => normalizeEthiopianPhone('0811223344')).toThrow(/Invalid Ethiopian phone number/);
      expect(() => normalizeEthiopianPhone('0511223344')).toThrow(/Invalid Ethiopian phone number/);
    });

    it('rejects numbers with incorrect digit lengths', () => {
      expect(() => normalizeEthiopianPhone('091122334')).toThrow(); // 8 digits
      expect(() => normalizeEthiopianPhone('091122334455')).toThrow(); // 12 digits
    });

    it('rejects numbers with non-digit letters or invalid symbols', () => {
      expect(() => normalizeEthiopianPhone('091122334a')).toThrow();
    });

    it('returns false for isValidEthiopianPhone on invalid numbers', () => {
      expect(isValidEthiopianPhone('12345')).toBe(false);
      expect(isValidEthiopianPhone('0911223344')).toBe(true);
      expect(isValidEthiopianPhone('0711223344')).toBe(true);
    });
  });
});
