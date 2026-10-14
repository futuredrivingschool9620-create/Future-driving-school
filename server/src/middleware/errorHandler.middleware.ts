import { Request, Response, NextFunction } from 'express';
import { AppError, ValidationError } from '../utils/errors.js';
import { env } from '../config/env.js';
import { isTransientDatabaseError } from '../utils/dbErrors.js';

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const timestamp = new Date().toISOString();
  const path = req.originalUrl || req.url;
  const method = req.method;

  // A transient connection failure that survived every retry in lib/prisma.ts. It is not a
  // bug in the request, so answer 503 with something the user can act on instead of the
  // opaque "Internal server error" that used to hide these failures completely.
  const isDbError = isTransientDatabaseError(err);

  let statusCode = isDbError ? 503 : 500;
  if (err instanceof ValidationError || err instanceof AppError) {
    statusCode = err.statusCode;
  }

  // Structured diagnostic logging for both dev and production (without logging customer PII)
  console.error(
    `[SERVER-ERROR] [${timestamp}] [${method} ${path}] status=${statusCode} ` +
    `${isDbError ? '[DB-FAILURE] ' : ''}msg="${err.message?.replace(/[\r\n]+/g, ' ')}"`
  );

  if (err instanceof ValidationError) {
    res.status(err.statusCode).json({
      error: err.message,
      errors: err.errors,
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
    });
    return;
  }

  if (isDbError) {
    res.status(503).json({
      error:
        env.NODE_ENV === 'development'
          ? err.message
          : 'The database is temporarily unavailable. Please try again in a few seconds.',
    });
    return;
  }

  // Unknown errors — don't leak stack traces in production response
  res.status(500).json({
    error: env.NODE_ENV === 'development' ? err.message : 'Internal server error',
  });
}
