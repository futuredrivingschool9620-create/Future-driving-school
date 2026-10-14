import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';
import { isTransientDatabaseError } from '../utils/dbErrors.js';

function createPrismaClient() {
  const baseClient = new PrismaClient({
    log: env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

  return baseClient.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          // The first query after Neon/pooler drops an idle connection is the one that fails
          // (for the desktop app this is usually the login right after the app has been left
          // open for a while), so give it a couple of extra chances with a short backoff.
          const maxRetries = 3;
          let lastError: any;
          for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
              return await query(args);
            } catch (err: any) {
              lastError = err;

              if (isTransientDatabaseError(err) && attempt < maxRetries) {
                console.warn(
                  `[Prisma Retry] Transient database error on ${model}.${operation} (attempt ${attempt + 1}/${maxRetries}). Retrying...`
                );
                await new Promise((resolve) =>
                  setTimeout(resolve, 150 * (attempt + 1) + Math.floor(Math.random() * 100))
                );
                continue;
              }
              throw err;
            }
          }
          throw lastError;
        },
      },
    },
  });
}

type ExtendedPrisma = ReturnType<typeof createPrismaClient>;

const globalForPrisma = globalThis as unknown as {
  prisma: ExtendedPrisma | undefined;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

// Always cache Prisma instance on globalThis (including production)
// to reuse connection pools across warm lambdas and local server reloads
globalForPrisma.prisma = prisma;
