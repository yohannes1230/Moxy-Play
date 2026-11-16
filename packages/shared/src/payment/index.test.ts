import { describe, it, expect } from 'vitest';
import {
  MVP_MONETIZATION_ENABLED,
  DisabledPaymentProvider,
  assertMonetizationEnabled,
  PaymentMonetizationDisabledError,
} from './index.js';

describe('Payment & Monetization Architecture (Section 13 Compliance)', () => {
  it('hard-disables real-money monetization for MVP', () => {
    expect(MVP_MONETIZATION_ENABLED).toBe(false);
  });

  it('assertMonetizationEnabled throws PaymentMonetizationDisabledError when monetization is disabled', () => {
    expect(() => assertMonetizationEnabled()).toThrow(PaymentMonetizationDisabledError);
  });

  it('provides capabilities aligned with section 13.1 specification', () => {
    const provider = new DisabledPaymentProvider();
    expect(provider.providerName).toBe('DisabledProvider');
    expect(provider.capabilities).toEqual({
      deposits: false,
      payouts: false,
      signedWebhooks: false,
      refunds: false,
    });
  });

  it('fails fast on all payment provider runtime method invocations', async () => {
    const provider = new DisabledPaymentProvider();

    await expect(
      provider.createCheckout({
        userId: 'usr_1',
        amountMinor: 1000n,
        currency: 'ETB',
        productCode: 'COINS_100',
      })
    ).rejects.toThrow(PaymentMonetizationDisabledError);

    await expect(
      provider.verifyCheckout({
        providerOrderId: 'ord_123',
      })
    ).rejects.toThrow(PaymentMonetizationDisabledError);

    await expect(
      provider.initiatePayout({
        userId: 'usr_1',
        amountMinor: 1000n,
        currency: 'ETB',
        destinationAccount: '0911223344',
      })
    ).rejects.toThrow(PaymentMonetizationDisabledError);

    await expect(
      provider.verifyPayout({
        payoutId: 'pay_123',
      })
    ).rejects.toThrow(PaymentMonetizationDisabledError);

    await expect(
      provider.verifyWebhook({
        rawBody: '{}',
        signature: 'sig',
      })
    ).rejects.toThrow(PaymentMonetizationDisabledError);
  });
});
