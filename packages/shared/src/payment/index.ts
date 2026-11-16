/**
 * Section 13: Payments Capability Contract and Approval-Gated Architecture
 *
 * Real-money monetization is strictly disabled for the free-to-play MVP.
 * Any attempt to invoke deposit or payout functionality must fail fast at runtime.
 */

export const MVP_MONETIZATION_ENABLED = false;

export class PaymentMonetizationDisabledError extends Error {
  constructor(message = 'Payment monetization is strictly disabled for the MVP release.') {
    super(message);
    this.name = 'PaymentMonetizationDisabledError';
  }
}

export function assertMonetizationEnabled(): void {
  if (!MVP_MONETIZATION_ENABLED) {
    throw new PaymentMonetizationDisabledError(
      '[FATAL FINANCIAL GUARD] Real-money monetization is hard-disabled for the MVP release. Authorization denied.'
    );
  }
}

export interface PaymentProviderCapabilities {
  readonly deposits: boolean;
  readonly payouts: boolean;
  readonly signedWebhooks: boolean;
  readonly refunds: boolean;
}

export interface CreateCheckoutInput {
  readonly userId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly productCode: string;
}

export interface CheckoutSession {
  readonly checkoutUrl: string;
  readonly providerOrderId: string;
}

export interface VerifyCheckoutInput {
  readonly providerOrderId: string;
}

export interface VerifiedCheckout {
  readonly status: 'SUCCEEDED' | 'FAILED' | 'PENDING';
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly providerTransactionId?: string;
}

export interface PayoutInput {
  readonly userId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly destinationAccount: string;
}

export interface PayoutSession {
  readonly payoutId: string;
  readonly status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
}

export interface VerifyPayoutInput {
  readonly payoutId: string;
}

export interface VerifiedPayout {
  readonly status: 'SUCCEEDED' | 'FAILED' | 'PENDING';
}

export interface VerifyWebhookInput {
  readonly rawBody: string;
  readonly signature: string;
}

export interface VerifiedProviderWebhook {
  readonly isValid: boolean;
  readonly eventType: string;
  readonly providerOrderId?: string;
}

export interface PaymentProvider {
  readonly providerName: string;
  readonly capabilities: PaymentProviderCapabilities;

  createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession>;
  verifyCheckout(input: VerifyCheckoutInput): Promise<VerifiedCheckout>;

  initiatePayout?(input: PayoutInput): Promise<PayoutSession>;
  verifyPayout?(input: VerifyPayoutInput): Promise<VerifiedPayout>;
  verifyWebhook?(input: VerifyWebhookInput): Promise<VerifiedProviderWebhook>;
}

/**
 * Null/Disabled Payment Provider implementation.
 * All operations fail fast at runtime to prevent unauthorized financial transactions.
 */
export class DisabledPaymentProvider implements PaymentProvider {
  public readonly providerName = 'DisabledProvider';
  public readonly capabilities: PaymentProviderCapabilities = {
    deposits: false,
    payouts: false,
    signedWebhooks: false,
    refunds: false,
  };

  public async createCheckout(_input: CreateCheckoutInput): Promise<CheckoutSession> {
    assertMonetizationEnabled();
    throw new PaymentMonetizationDisabledError();
  }

  public async verifyCheckout(_input: VerifyCheckoutInput): Promise<VerifiedCheckout> {
    assertMonetizationEnabled();
    throw new PaymentMonetizationDisabledError();
  }

  public async initiatePayout(_input: PayoutInput): Promise<PayoutSession> {
    assertMonetizationEnabled();
    throw new PaymentMonetizationDisabledError();
  }

  public async verifyPayout(_input: VerifyPayoutInput): Promise<VerifiedPayout> {
    assertMonetizationEnabled();
    throw new PaymentMonetizationDisabledError();
  }

  public async verifyWebhook(_input: VerifyWebhookInput): Promise<VerifiedProviderWebhook> {
    assertMonetizationEnabled();
    throw new PaymentMonetizationDisabledError();
  }
}
