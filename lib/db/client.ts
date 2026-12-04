// Prisma singleton — globalThis trick prevents new instances during dev hot-reload.
// See CLAUDE.md "Prisma" section.
//
// Public read-only view: inside a visitor request (lib/auth/visitor-context.ts)
// every write and every raw query throws before it reaches the database. Reads
// pass through unchanged. The extended client is typed as a plain PrismaClient
// so the rest of the code base keeps its types; the methods it uses
// (models, $transaction, $connect, $disconnect) exist on both.
import { PrismaClient } from "@prisma/client";

import { assertNotVisitor } from "@/lib/auth/visitor-context";

const WRITE_OPERATIONS = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
]);

/** Exported for tests: which operations the read-only view refuses. */
export function isRefusedForVisitors(operation: string): boolean {
  return WRITE_OPERATIONS.has(operation) || operation.startsWith("$");
}

function createClient(): PrismaClient {
  return new PrismaClient().$extends({
    name: "public-view-read-only",
    query: {
      async $allOperations({ model, operation, args, query }) {
        if (isRefusedForVisitors(operation)) {
          assertNotVisitor(model ? `${model}.${operation}` : operation);
        }
        return query(args);
      },
    },
  }) as unknown as PrismaClient;
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
}
