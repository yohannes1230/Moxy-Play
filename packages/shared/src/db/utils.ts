/**
 * Application-level utility to guarantee updated_at is consistently updated on record mutations.
 */
export function withUpdatedAt<T extends Record<string, unknown>>(data: T): T & { updatedAt: Date } {
  return {
    ...data,
    updatedAt: new Date(),
  };
}

/**
 * Safely sanitizes database and service connection URLs by stripping passwords, usernames, and query parameters.
 * E.g., 'postgresql://user:moxy_test_password@localhost:5433/moxy_play_test?ssl=true' -> 'postgresql://localhost:5433/moxy_play_test'
 */
export function sanitizeConnectionUrl(rawUrl?: string): string {
  if (!rawUrl) return '[undefined-connection-url]';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    // If not a standard URL, redact any user:pass pattern
    return rawUrl.replace(/:\/\/[^:]+:[^@]+@/, '://[redacted-auth]@');
  }
}
