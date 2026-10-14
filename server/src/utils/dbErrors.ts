/**
 * Central detection of *transient* database/connection failures.
 *
 * Neon (like any pooled Postgres) closes idle connections. The first query that lands on a
 * connection which was dropped in the meantime fails with one of the shapes below. Those
 * failures are safe to retry, and they must never be reported as a generic
 * "Internal server error" — a masked 500 is what made this class of failure undiagnosable
 * in earlier packaged builds.
 */

const TRANSIENT_PRISMA_CODES = new Set([
  'P1001', // Can't reach database server
  'P1002', // Database server was reached but timed out
  'P1008', // Operations timed out
  'P1017', // Server has closed the connection
  'P2024', // Timed out fetching a new connection from the connection pool
]);

const TRANSIENT_MESSAGE_FRAGMENTS = [
  "Can't reach database server", // PrismaClientInitializationError (P1001)
  '10054', // Windows: "An existing connection was forcibly closed by the remote host"
  'ConnectionReset',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'kind: Closed', // prisma engine: Error { kind: Closed, cause: None }
  'closed the connection',
  'Connection closed',
  'Connection lost',
  'connection terminated',
  'socket has been ended',
  'Timed out',
  'socket hang up',
];

export function isTransientDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;

  // PrismaClientKnownRequestError exposes `code`, while PrismaClientInitializationError
  // exposes `errorCode` — connection failures can arrive as either.
  const { code, errorCode, name } = err as {
    code?: unknown;
    errorCode?: unknown;
    name?: unknown;
  };

  for (const value of [code, errorCode]) {
    if (typeof value === 'string' && TRANSIENT_PRISMA_CODES.has(value)) {
      return true;
    }
  }

  if (name === 'PrismaClientInitializationError') {
    return true;
  }

  const source = err as { message?: unknown; stack?: unknown };
  const text = `${String(source.message ?? '')} ${String(source.stack ?? '')}`;

  return TRANSIENT_MESSAGE_FRAGMENTS.some((fragment) => text.includes(fragment));
}
