// Backstop of the public read-only view: inside a visitor request every write,
// every raw query, every Garmin login and every Anthropic call throws.
//
// The first block needs no database (the guard fires before Prisma connects).
// The second runs against a LOCAL Postgres when ARES_TEST_DATABASE_URL is set
// (e.g. the dev-seed database) and is skipped otherwise; it covers the
// interactive transaction, which has to connect before its first query.
import { beforeAll, describe, expect, it } from "vitest";

import { ReadOnlyViolationError, runAsVisitor } from "@/lib/auth/visitor-context";
import { assertLocalDatabase } from "@/lib/dev-seed/guard";

const TEST_DB = process.env.ARES_TEST_DATABASE_URL;

async function loadDb(url: string) {
  process.env.DATABASE_URL = url;
  const { db, isRefusedForVisitors } = await import("@/lib/db/client");
  return { db, isRefusedForVisitors };
}

describe("read-only guard (no database needed)", () => {
  let db: Awaited<ReturnType<typeof loadDb>>["db"];
  let isRefusedForVisitors: (op: string) => boolean;

  beforeAll(async () => {
    // Unreachable on purpose: a refused call must fail before connecting.
    ({ db, isRefusedForVisitors } = await loadDb(TEST_DB ?? "postgresql://u:p@127.0.0.1:1/unreachable"));
  });

  it("classifies operations", () => {
    for (const op of ["create", "createMany", "update", "updateMany", "upsert", "delete", "deleteMany", "$executeRaw", "$queryRawUnsafe"]) {
      expect(isRefusedForVisitors(op), op).toBe(true);
    }
    for (const op of ["findMany", "findFirst", "findUnique", "count", "aggregate", "groupBy"]) {
      expect(isRefusedForVisitors(op), op).toBe(false);
    }
  });

  it("refuses single writes and batch transactions in the visitor context", async () => {
    await expect(runAsVisitor(async () => db.user.create({ data: { email: "x@example.com" } }))).rejects.toBeInstanceOf(
      ReadOnlyViolationError,
    );
    await expect(
      runAsVisitor(async () => db.dailySensorData.update({ where: { id: "nope" }, data: { kneeScore: 1 } })),
    ).rejects.toBeInstanceOf(ReadOnlyViolationError);
    await expect(runAsVisitor(async () => db.$transaction([db.workout.deleteMany({})]))).rejects.toBeInstanceOf(
      ReadOnlyViolationError,
    );
    await expect(runAsVisitor(async () => db.$executeRaw`SELECT 1`)).rejects.toBeInstanceOf(ReadOnlyViolationError);
  });

  it("keeps the context across awaits, timers and parallel work", async () => {
    await expect(
      runAsVisitor(async () => {
        await new Promise((r) => setTimeout(r, 5));
        await Promise.all([Promise.resolve(1), db.notification.updateMany({ data: { read: true } })]);
      }),
    ).rejects.toBeInstanceOf(ReadOnlyViolationError);
  });

  it("refuses Garmin and Anthropic", async () => {
    const { getGarminClient } = await import("@/lib/garmin/client");
    const { getAnthropic } = await import("@/lib/ai-coach/client");
    await expect(runAsVisitor(() => getGarminClient())).rejects.toBeInstanceOf(ReadOnlyViolationError);
    await expect(runAsVisitor(async () => getAnthropic())).rejects.toBeInstanceOf(ReadOnlyViolationError);
  });
});

describe.skipIf(!TEST_DB)("read-only guard against a local database", () => {
  let db: Awaited<ReturnType<typeof loadDb>>["db"];

  beforeAll(async () => {
    assertLocalDatabase({ DATABASE_URL: TEST_DB });
    ({ db } = await loadDb(TEST_DB!));
  });

  it("lets a visitor read", async () => {
    await expect(runAsVisitor(async () => db.user.count())).resolves.toBeTypeOf("number");
  });

  it("refuses a write inside an interactive transaction", async () => {
    await expect(
      runAsVisitor(async () =>
        db.$transaction(async (tx) => {
          await tx.user.findMany({ take: 1 });
          await tx.user.updateMany({ where: { id: "no-such-user" }, data: { name: "x" } });
        }),
      ),
    ).rejects.toBeInstanceOf(ReadOnlyViolationError);
  });

  it("does not affect writes outside the visitor context", async () => {
    // Matches no row: proves the call is allowed without changing data.
    await expect(db.user.updateMany({ where: { id: "no-such-user" }, data: { name: "x" } })).resolves.toEqual({
      count: 0,
    });
  });
});
