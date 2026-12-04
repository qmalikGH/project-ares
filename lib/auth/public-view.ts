// Public read-only view: which requests a visitor WITHOUT a session may make.
//
// Imported by proxy.ts, so this file must stay free of DB, Node-only and
// next/headers imports. The lists are the whole contract:
//
//   - Off unless PUBLIC_VIEW is exactly "1". Unset, "0", "true": everything
//     still requires a login, exactly as before this file existed.
//   - GET and HEAD only. Every other method from a visitor is denied, even on
//     a listed path (POST /api/goals/vision stays private).
//   - Exact paths, or anchored patterns for one dynamic segment. Never a
//     prefix: `/goals` must not open `/goals/evaluate`, and
//     `/api/coach/conversations` must not open a future sub-route.
//
// Being listed here only lets a request PAST the edge gate. The data layer
// decides again: an API route is public only if its GET is wrapped in
// `publicGet()` (lib/auth/viewer.ts). tests/auth/public-routes.test.ts keeps the
// two in step.

export function isPublicViewEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.PUBLIC_VIEW === "1";
}

/** Pages a visitor may open. Each page loads its data from the API list below. */
export const PUBLIC_PAGES: readonly string[] = [
  "/",
  "/today",
  "/week",
  "/progress",
  "/sensors",
  "/history",
  "/nutrition",
  "/goals",
  "/coach",
];

const PUBLIC_PAGE_PATTERNS: readonly RegExp[] = [
  /^\/day\/\d{4}-\d{2}-\d{2}$/,
  /^\/blocks\/[A-Za-z0-9_-]{1,64}\/review$/,
];

/** API routes a visitor may GET. Settings, admin, debug and Garmin stay private. */
export const PUBLIC_API_ROUTES: readonly string[] = [
  "/api/sessions/today",
  "/api/workouts",
  "/api/plan/range",
  "/api/progress",
  "/api/progress/strength",
  "/api/nutrition/today",
  "/api/sensors/weight-history",
  "/api/sensors/garmin-status",
  "/api/sensors/insights",
  "/api/goals/vision",
  "/api/goals/annual",
  "/api/coach/conversations",
  "/api/coach/block-review",
  "/api/history",
];

const PUBLIC_API_PATTERNS: readonly RegExp[] = [
  /^\/api\/coach\/conversations\/[A-Za-z0-9_-]{1,64}$/,
  /^\/api\/day\/\d{4}-\d{2}-\d{2}$/,
];

/** Pages that may appear in search results and link previews. */
export const INDEXABLE_PAGES: readonly string[] = ["/"];

export function isPublicViewPath(pathname: string): boolean {
  return (
    PUBLIC_PAGES.includes(pathname) ||
    PUBLIC_API_ROUTES.includes(pathname) ||
    PUBLIC_PAGE_PATTERNS.some((re) => re.test(pathname)) ||
    PUBLIC_API_PATTERNS.some((re) => re.test(pathname))
  );
}

/** True when a visitor without a session may make this request. Ignores the switch. */
export function isPublicViewRequest(method: string, pathname: string): boolean {
  return (method === "GET" || method === "HEAD") && isPublicViewPath(pathname);
}
