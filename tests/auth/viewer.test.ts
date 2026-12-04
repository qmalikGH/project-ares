// publicGet(): the only way a route handler gets a user id without a session.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionUser = vi.fn<() => Promise<string | null>>();
const ownerUser = vi.fn<() => Promise<string>>();

vi.mock("@/lib/auth/current-user", () => ({
  getCurrentUserIdOrNull: () => sessionUser(),
  getServiceUserId: () => ownerUser(),
}));

import { publicGet, type Viewer } from "@/lib/auth/viewer";
import { isVisitorContext } from "@/lib/auth/visitor-context";

const req = () => new Request("https://ares.test/api/progress");

describe("publicGet", () => {
  beforeEach(() => {
    sessionUser.mockReset();
    ownerUser.mockReset();
    ownerUser.mockResolvedValue("owner-id");
  });
  afterEach(() => {
    delete process.env.PUBLIC_VIEW;
  });

  it("owner with a session: runs the handler outside the visitor context", async () => {
    sessionUser.mockResolvedValue("session-user");
    let seen: (Viewer & { visitorCtx: boolean }) | null = null;
    const GET = publicGet(async (_r, viewer) => {
      seen = { ...viewer, visitorCtx: isVisitorContext() };
      return Response.json({ ok: true });
    });
    const res = await GET(req(), undefined);
    expect(res.status).toBe(200);
    expect(seen).toEqual({ userId: "session-user", isOwner: true, visitorCtx: false });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(ownerUser).not.toHaveBeenCalled();
  });

  it("no session, switch off: 401 and the handler never runs", async () => {
    sessionUser.mockResolvedValue(null);
    const handler = vi.fn();
    for (const value of [undefined, "0", "true"]) {
      if (value === undefined) delete process.env.PUBLIC_VIEW;
      else process.env.PUBLIC_VIEW = value;
      const res = await publicGet(handler)(req(), undefined);
      expect(res.status).toBe(401);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("no session, switch on: the owner's data, read-only, inside the visitor context", async () => {
    process.env.PUBLIC_VIEW = "1";
    sessionUser.mockResolvedValue(null);
    let seen: (Viewer & { visitorCtx: boolean }) | null = null;
    const res = await publicGet(async (_r, viewer) => {
      seen = { ...viewer, visitorCtx: isVisitorContext() };
      return Response.json({ ok: true });
    })(req(), undefined);
    expect(res.status).toBe(200);
    expect(seen).toEqual({ userId: "owner-id", isOwner: false, visitorCtx: true });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(isVisitorContext()).toBe(false);
  });

  it("a visitor gets a generic error, never the message", async () => {
    process.env.PUBLIC_VIEW = "1";
    sessionUser.mockResolvedValue(null);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await publicGet(async () => {
      throw new Error("secret detail: connection string postgres://u:p@host");
    })(req(), undefined);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("secret");
    expect(JSON.parse(text)).toEqual({ error: "internal error" });
    spy.mockRestore();
  });

  it("an owner's error is not swallowed", async () => {
    sessionUser.mockResolvedValue("session-user");
    await expect(
      publicGet(async () => {
        throw new Error("boom");
      })(req(), undefined),
    ).rejects.toThrow("boom");
  });

  it("passes the route context through", async () => {
    sessionUser.mockResolvedValue("session-user");
    const GET = publicGet<{ params: Promise<{ id: string }> }>(async (_r, _v, ctx) =>
      Response.json({ id: (await ctx.params).id }),
    );
    const res = await GET(req(), { params: Promise.resolve({ id: "abc" }) });
    await expect(res.json()).resolves.toEqual({ id: "abc" });
  });
});
