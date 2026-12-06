// Edge auth gate (Sprint 2.5).
//
// Next 16 renamed `middleware.ts` → `proxy.ts`; the function is unchanged.
// The Next auth guide is explicit that this layer is an OPTIMISTIC check and
// not a substitute for authorization at the data layer — so `getCurrentUserId()`
// verifies the session again server-side. This file is what stops an
// unauthenticated request from reaching a route handler at all.
//
// ONE gate, two accepted credentials:
//   - a session cookie (the browser)
//   - `Authorization: Bearer $CRON_SECRET` (Vercel cron + the ops scripts)
// Everything else is denied. Deny is the default: a new route is protected
// unless someone deliberately adds it to a list below.
//
// Public read-only view (PUBLIC_VIEW=1): a visitor without a session may GET
// the pages and API routes listed in lib/auth/public-view.ts — nothing else,
// and no other method. The route handlers decide again (publicGet()).
import { NextResponse, type NextRequest } from "next/server";

import { INDEXABLE_PAGES, isPublicViewEnabled, isPublicViewRequest } from "@/lib/auth/public-view";
import { SESSION_COOKIE, decryptSession } from "@/lib/auth/session";

/**
 * No credential of any kind required. /impressum is the legal notice and
 * privacy policy: static, no data, reachable whether or not the public view
 * is on.
 */
const PUBLIC_PATHS = ["/login", "/api/auth/login", "/api/auth/logout", "/impressum"];

/**
 * Routes that carry their OWN shared secret (COACHING_EXPORT_TOKEN, verified
 * in-route) rather than a session or the cron bearer. They are exempt from the
 * gate but not from authentication — see the handlers.
 */
const SELF_AUTHENTICATING = ["/api/coaching-export", "/api/coaching-update"];

function matches(pathname: string, list: string[]): boolean {
  return list.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function hasServiceBearer(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (matches(pathname, PUBLIC_PATHS) || matches(pathname, SELF_AUTHENTICATING)) {
    return NextResponse.next();
  }

  // Vercel cron and the ops scripts. Checked before the cookie so a service
  // call never depends on browser state.
  if (hasServiceBearer(request)) return NextResponse.next();

  const session = await decryptSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (session) return NextResponse.next();

  // Checked after the session so the owner never takes this branch.
  if (isPublicViewEnabled() && isPublicViewRequest(request.method, pathname)) {
    const res = NextResponse.next();
    // Data pages stay out of search results; only the landing page may appear.
    if (!INDEXABLE_PAGES.includes(pathname)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }

  // APIs get a machine-readable 401; pages go to the login form with a return
  // path so a deep link survives the round trip.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const login = new URL("/login", request.url);
  login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except Next internals and static assets — /api/* included.
  // robots.txt and the link-preview image carry no data and must load for
  // crawlers and chat apps without a session.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icons/|sw.js|robots\\.txt$|opengraph-image\\.png$).*)",
  ],
};
