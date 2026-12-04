import { describe, expect, it } from "vitest";

import { assertLocalDatabase, assertOnlySeedUser, NotLocalDatabaseError } from "@/lib/dev-seed/guard";

const local = "postgresql://ares:pw@127.0.0.1:5432/ares_dev";

describe("assertLocalDatabase", () => {
  it.each([
    ["127.0.0.1", local],
    ["localhost", "postgresql://u:p@localhost:5432/db"],
    ["IPv6 loopback", "postgresql://u:p@[::1]:5432/db"],
  ])("accepts %s", (_label, url) => {
    expect(() => assertLocalDatabase({ DATABASE_URL: url, DIRECT_URL: url })).not.toThrow();
  });

  it("refuses a remote host", () => {
    expect(() =>
      assertLocalDatabase({ DATABASE_URL: "postgresql://u:p@ep-example.eu-central-1.aws.neon.tech/db" }),
    ).toThrow(NotLocalDatabaseError);
  });

  it("refuses when only DIRECT_URL is remote", () => {
    expect(() =>
      assertLocalDatabase({ DATABASE_URL: local, DIRECT_URL: "postgresql://u:p@db.example.com/db" }),
    ).toThrow(/DIRECT_URL/);
  });

  it("refuses a host that merely starts with localhost", () => {
    expect(() => assertLocalDatabase({ DATABASE_URL: "postgresql://u:p@localhost.example.com/db" })).toThrow(
      NotLocalDatabaseError,
    );
  });

  it("refuses on Vercel even with a local URL", () => {
    expect(() => assertLocalDatabase({ DATABASE_URL: local, VERCEL: "1" })).toThrow(/Vercel/);
    expect(() => assertLocalDatabase({ DATABASE_URL: local, VERCEL_ENV: "preview" })).toThrow(/Vercel/);
  });

  it("refuses a missing or unparseable URL", () => {
    expect(() => assertLocalDatabase({})).toThrow(/DATABASE_URL/);
    expect(() => assertLocalDatabase({ DATABASE_URL: "not a url" })).toThrow(NotLocalDatabaseError);
  });

  it("does not echo credentials in the error", () => {
    try {
      assertLocalDatabase({ DATABASE_URL: "postgresql://user:s3cret@db.example.com/db" });
    } catch (e) {
      expect(String(e)).not.toContain("s3cret");
    }
  });
});

describe("assertOnlySeedUser", () => {
  it("accepts an empty database or only the seed user", () => {
    expect(() => assertOnlySeedUser([], "athlete@example.com")).not.toThrow();
    expect(() => assertOnlySeedUser(["Athlete@Example.com"], "athlete@example.com")).not.toThrow();
  });

  it("refuses a database that holds anyone else", () => {
    expect(() => assertOnlySeedUser(["athlete@example.com", "someone@else.dev"], "athlete@example.com")).toThrow(
      /1 other user/,
    );
  });
});
