import type { ErrorCode } from '@brainrot/contracts';

/** An expected failure the client should hear about (as opposed to a bug). */
export class DomainError extends Error {
  constructor(public code: Exclude<ErrorCode, 'internal'>, message: string) {
    super(message);
  }
}

export const HTTP_STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  illegal_move: 422,
  rate_limited: 429,
  internal: 500,
};

/** Postgres unique_violation, whether or not the driver/ORM wrapped the error. */
export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === '23505' || err?.cause?.code === '23505';
}
