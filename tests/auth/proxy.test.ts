// Sprint 2.5 — the edge gate.
//
// Before 2.5 there was no gate at all: `GET /api/progress` on the public Vercel
// URL returned 200 to anyone. The property under test is that DENY is the
// default — an unlisted route without a credential never reaches a handler.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

import { proxy } from "@/proxy";
import { PUBLIC_API_ROUTES, PUBLIC_PAGES } from "@/lib/auth/public-view";
import { SESSION_COOKIE, encryptSession, sessionExpiry } from "@/lib/auth/session";

const SECRET = "a".repeat(32);
const CRON_SECRET = "cron-secret-value";

function request(path: string, opts: { cookie?: string; bearer?: string } = {}): NextRequest {
  const headers = new Headers();
  if (opts.cookie) headers.set("cookie", `${SESSION_COOKIE}=${opts.cookie}`);
  if (opts.bearer) headers.set("authorization", `Bearer ${opts.bearer}`);
  return new NextRequest(new URL(path, "https://ares.test"), { headers });
}

async function validCookie(): Promise<string> {
  return encryptSession({ userId: "user-123", expiresAt: sessionExpiry() });
}

/** The gate lets a request through by returning a plain `next()` response. */
function passedThrough(res: Response): boolean {
  return res.status === 200 && res.headers.get("x-middleware-next") === "1";
}

describe("proxy gate", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    process.env.CRON_SECRET = CRON_SECRET;
  });
  afterEach(() => {
    delete process.env.AUTH_SECRET;
    delete process.env.CRON_SECRET;
  });

  it("denies an unauthenticated API request with 401", async () => {
    const res = await proxy(request("/api/progress"));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
  });

  it("denies unauthenticated admin and debug routes", async () => {
    for (const path of [
      "/api/admin/shift-illness",
      "/api/admin/resync-nutrition",
      "/api/debug/regenerate-from-now",
      "/api/settings",
      "/api/sessions/complete",
    ]) {
      const res = await proxy(request(path));
      expect(res.status, path).toBe(401);
    }
  });

  it("redirects an unauthenticated page request to /login and keeps the target", async () => {
    const res = await proxy(request("/today?tab=plan"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/today?tab=plan");
  });

  it("lets a valid session through", async () => {
    const res = await proxy(request("/api/progress", { cookie: await validCookie() }));
    expect(passedThrough(res)).toBe(true);
  });

  it("lets the cron bearer through without a cookie", async () => {
    const res = await proxy(request("/api/cron/garmin-sync-daily", { bearer: CRON_SECRET }));
    expect(passedThrough(res)).toBe(true);
  });

  it("rejects a wrong bearer", async () => {
    const res = await proxy(request("/api/progress", { bearer: "not-the-secret" }));
    expect(res.status).toBe(401);
  });

  it("rejects a session cookie signed with another secret", async () => {
    const foreign = await encryptSession({ userId: "x", expiresAt: sessionExpiry() });
    process.env.AUTH_SECRET = "b".repeat(32);
    const res = await proxy(request("/api/progress", { cookie: foreign }));
    expect(res.status).toBe(401);
  });

  it("leaves the login and auth routes public", async () => {
    for (const path of ["/login", "/api/auth/login", "/api/auth/logout"]) {
      expect(passedThrough(await proxy(request(path))), path).toBe(true);
    }
  });

  it("keeps the legal notice public, with the public view off and on", async () => {
    for (const flag of [undefined, "1"]) {
      if (flag === undefined) delete process.env.PUBLIC_VIEW;
      else process.env.PUBLIC_VIEW = flag;
      const res = await proxy(request("/impressum"));
      expect(passedThrough(res), `PUBLIC_VIEW=${flag}`).toBe(true);
      // Not a data page: no noindex header from the visitor branch; the page
      // itself carries robots noindex in its metadata.
      expect(res.headers.get("x-robots-tag")).toBeNull();
    }
    delete process.env.PUBLIC_VIEW;
  });

  it("lets the self-authenticating coaching routes reach their own token check", async () => {
    for (const path of ["/api/coaching-export", "/api/coaching-update"]) {
      expect(passedThrough(await proxy(request(path))), path).toBe(true);
    }
  });

  it("does not treat an unset CRON_SECRET as a valid bearer", async () => {
    delete process.env.CRON_SECRET;
    const res = await proxy(request("/api/progress", { bearer: "undefined" }));
    expect(res.status).toBe(401);
  });

  it("is not fooled by a path that merely starts with a public prefix", async () => {
    const res = await proxy(request("/loginsomething"));
    expect(res.status).toBe(307);
  });
});

// Public read-only view (PUBLIC_VIEW=1): a visitor without a session may GET
// the listed pages and routes, nothing else. With the switch off, nothing
// changes for anyone.
describe("proxy gate — public read-only view", () => {
  const LISTED = [
    ...PUBLIC_PAGES,
    ...PUBLIC_API_ROUTES,
    "/day/2026-12-02",
    "/blocks/cm1abc23def/review",
    "/api/day/2026-12-02",
    "/api/coach/conversations/cm1abc23def",
  ];
  const UNLISTED = [
    "/settings",
    "/confirm",
    "/onboarding",
    "/goals/evaluate",
    "/api/settings",
    "/api/settings/exercise-max",
    "/api/sessions/open",
    "/api/sessions/open/candidates",
    "/api/sensors/garmin-sync",
    "/api/notifications",
    "/api/admin/shift-illness",
    "/api/debug/regenerate-from-now",
  ];
  const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

  function visitor(path: string, method = "GET"): NextRequest {
    return new NextRequest(new URL(path, "https://ares.test"), { method });
  }

  function denied(res: Response, path: string): boolean {
    return path.startsWith("/api/") ? res.status === 401 : res.status === 307;
  }

  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    process.env.CRON_SECRET = CRON_SECRET;
  });
  afterEach(() => {
    delete process.env.AUTH_SECRET;
    delete process.env.CRON_SECRET;
    delete process.env.PUBLIC_VIEW;
  });

  it("switch off: every listed path still needs a login", async () => {
    for (const value of [undefined, "", "0", "true"]) {
      if (value === undefined) delete process.env.PUBLIC_VIEW;
      else process.env.PUBLIC_VIEW = value;
      for (const path of LISTED) {
        const res = await proxy(visitor(path));
        expect(denied(res, path), `${value} ${path}`).toBe(true);
      }
    }
  });

  it("switch on: GET and HEAD on every listed path pass", async () => {
    process.env.PUBLIC_VIEW = "1";
    for (const path of LISTED) {
      for (const method of ["GET", "HEAD"]) {
        expect(passedThrough(await proxy(visitor(path, method))), `${method} ${path}`).toBe(true);
      }
    }
  });

  it("switch on: every write method on every listed path is denied", async () => {
    process.env.PUBLIC_VIEW = "1";
    for (const path of LISTED) {
      for (const method of WRITE_METHODS) {
        const res = await proxy(visitor(path, method));
        expect(denied(res, path), `${method} ${path}`).toBe(true);
      }
    }
  });

  it("switch on: unlisted paths stay closed for every method", async () => {
    process.env.PUBLIC_VIEW = "1";
    for (const path of UNLISTED) {
      for (const method of ["GET", "HEAD", ...WRITE_METHODS]) {
        const res = await proxy(visitor(path, method));
        expect(denied(res, path), `${method} ${path}`).toBe(true);
      }
    }
  });

  it("marks data pages noindex and leaves the landing page indexable", async () => {
    process.env.PUBLIC_VIEW = "1";
    expect((await proxy(visitor("/today"))).headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect((await proxy(visitor("/api/progress"))).headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect((await proxy(visitor("/"))).headers.get("x-robots-tag")).toBeNull();
  });

  it("the owner never takes the visitor branch", async () => {
    process.env.PUBLIC_VIEW = "1";
    const res = await proxy(request("/settings", { cookie: await validCookie() }));
    expect(passedThrough(res)).toBe(true);
    expect(res.headers.get("x-robots-tag")).toBeNull();
  });
});
