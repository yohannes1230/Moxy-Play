export interface IntegrationTestContext {
  skip: (note?: string) => void;
}

/**
 * Enforces CI parity for integration tests.
 * When FAIL_ON_SKIPPED_INTEGRATION=1 or CI=true, an unavailable dependency throws
 * instead of silently skipping. Otherwise it skips cleanly via ctx.skip().
 */
export function requireIntegration(
  ctx: IntegrationTestContext,
  dependencyName: string,
  available: boolean,
  detail?: string
): boolean {
  if (available) {
    return true;
  }

  const strict =
    process.env.FAIL_ON_SKIPPED_INTEGRATION === '1' ||
    process.env.CI === 'true' ||
    process.env.CI === '1';

  const msg = `[INTEGRATION REQUIRED] ${dependencyName} is unavailable${detail ? `: ${detail}` : ''}.`;
  if (strict) {
    throw new Error(
      `${msg} (FAIL_ON_SKIPPED_INTEGRATION=1 or CI=true forbids skipping integration tests.)`
    );
  }

  ctx.skip(msg);
  return false;
}
