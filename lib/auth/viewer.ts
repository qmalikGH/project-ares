// Who is reading: the owner with a session, or a visitor of the public view.
//
// `publicGet()` is the ONLY way a route handler gets a user id without a
// session. Everything that writes keeps using `getCurrentUserId()`, which
// stays strict (see current-user.ts).
import { NextResponse } from "next/server";

import { getCurrentUserIdOrNull, getServiceUserId } from "@/lib/auth/current-user";
import { isPublicViewEnabled } from "@/lib/auth/public-view";
import { runAsVisitor } from "@/lib/auth/visitor-context";

export interface Viewer {
  /** Whose data is shown. For a visitor: the owner's. */
  userId: string;
  /** True with a valid session. Visitors may read, never write. */
  isOwner: boolean;
}

/** Session → owner. No session + PUBLIC_VIEW=1 → visitor. Otherwise null. */
export async function resolveViewer(): Promise<Viewer | null> {
  const sessionUserId = await getCurrentUserIdOrNull();
  if (sessionUserId) return { userId: sessionUserId, isOwner: true };
  if (!isPublicViewEnabled()) return null;
  return { userId: await getServiceUserId(), isOwner: false };
}

/** Like resolveViewer(), for server components: never throws. */
export async function resolveViewerOrNull(): Promise<Viewer | null> {
  try {
    return await resolveViewer();
  } catch {
    return null;
  }
}

type Handler<Ctx> = (req: Request, viewer: Viewer, ctx: Ctx) => Promise<Response>;

function noStore(res: Response): Response {
  const out = new NextResponse(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
  out.headers.set("Cache-Control", "private, no-store");
  return out;
}

/**
 * Wraps a GET handler so the public view may call it.
 *
 * - Owner: runs as before.
 * - Visitor: runs inside the read-only context (writes, Garmin and Anthropic
 *   throw); any failure becomes a generic 500 without details.
 * - Neither (no session, switch off): 401, as the strict path would.
 *
 * A route is public only if its file says `export const GET = publicGet(`
 * AND its path is listed in lib/auth/public-view.ts. A test checks both.
 */
export function publicGet<Ctx = unknown>(handler: Handler<Ctx>) {
  return async function GET(req: Request, ctx: Ctx): Promise<Response> {
    let viewer: Viewer | null;
    try {
      viewer = await resolveViewer();
    } catch (err) {
      console.error("[public-view] could not resolve the viewer", err);
      return noStore(NextResponse.json({ error: "internal error" }, { status: 500 }));
    }
    if (!viewer) {
      return noStore(NextResponse.json({ error: "unauthorized" }, { status: 401 }));
    }
    if (viewer.isOwner) return noStore(await handler(req, viewer, ctx));

    const v = viewer;
    try {
      return noStore(await runAsVisitor(() => handler(req, v, ctx)));
    } catch (err) {
      console.error(`[public-view] ${new URL(req.url).pathname} failed for a visitor`, err);
      return noStore(NextResponse.json({ error: "internal error" }, { status: 500 }));
    }
  };
}
