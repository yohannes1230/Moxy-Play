/**
 * Application-level utility to guarantee updated_at is consistently updated on record mutations.
 */
export function withUpdatedAt<T extends Record<string, unknown>>(data: T): T & { updatedAt: Date } {
  return {
    ...data,
    updatedAt: new Date(),
  };
}
