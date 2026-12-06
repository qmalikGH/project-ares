// The public view has two locks that must agree:
//   1. the path is listed in lib/auth/public-view.ts (edge gate), and
//   2. the route's GET is wrapped in publicGet() (data layer).
// A route that has only one of them is a mistake: listed but strict means a
// broken page for visitors; wrapped but unlisted means someone opened a route
// by accident and only the gate still holds. This test reads the files.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { PUBLIC_API_ROUTES, PUBLIC_PAGES, isPublicViewPath } from "@/lib/auth/public-view";

const ROOT = path.resolve(__dirname, "../..");
const APP = path.join(ROOT, "app");

const SAMPLE_SEGMENT: Record<string, string> = {
  date: "2026-12-02",
  id: "cm1abc23def",
  phaseId: "cm1abc23def",
};

function walk(dir: string, file: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, file, out);
    else if (entry.name === file) out.push(full);
  }
  return out;
}

/** app/api/day/[date]/route.ts → /api/day/2026-12-02 ; app/(app)/today/page.tsx → /today */
function urlFor(file: string): string {
  const rel = path.relative(APP, path.dirname(file)).split(path.sep);
  const parts = rel
    .filter((p) => p !== "" && !(p.startsWith("(") && p.endsWith(")")))
    .map((p) => {
      const m = p.match(/^\[(\w+)\]$/);
      if (!m) return p;
      const sample = SAMPLE_SEGMENT[m[1]];
      if (!sample) throw new Error(`No sample value for dynamic segment ${p} in ${file}`);
      return sample;
    });
  return "/" + parts.join("/");
}

const routeFiles = walk(path.join(APP, "api"), "route.ts");
const pageFiles = walk(APP, "page.tsx");

describe("public API routes", () => {
  it("found the route files", () => {
    expect(routeFiles.length).toBeGreaterThan(50);
  });

  it.each(routeFiles.map((f) => [path.relative(ROOT, f), f]))(
    "%s: listed for visitors iff its GET uses publicGet()",
    (_rel, file) => {
      const src = fs.readFileSync(file, "utf8");
      const wrapped = /export const GET = publicGet\b/.test(src);
      // publicGet wraps GET and nothing else (never POST, PATCH, ...).
      const uses = src.match(/publicGet\s*[<(]/g)?.length ?? 0;
      expect(uses, "publicGet() calls in this file").toBe(wrapped ? 1 : 0);
      expect(isPublicViewPath(urlFor(file)), "listed in lib/auth/public-view.ts").toBe(wrapped);
    },
  );

  it("every listed API route exists", () => {
    const urls = new Set(routeFiles.map(urlFor));
    for (const route of PUBLIC_API_ROUTES) expect(urls.has(route), route).toBe(true);
  });
});

describe("public pages", () => {
  it("is exactly the agreed set: everything except settings, confirm, onboarding, evaluate", () => {
    const publicPages = pageFiles.map(urlFor).filter(isPublicViewPath).sort();
    expect(publicPages).toEqual(
      [...PUBLIC_PAGES, "/blocks/cm1abc23def/review", "/day/2026-12-02"].sort(),
    );
    // Outside the public view. /login and /impressum are still reachable for
    // everyone: proxy.ts opens them (PUBLIC_PATHS) whether or not the switch is on.
    const privatePages = pageFiles.map(urlFor).filter((u) => !isPublicViewPath(u)).sort();
    expect(privatePages).toEqual([
      "/confirm",
      "/goals/evaluate",
      "/impressum",
      "/login",
      "/onboarding",
      "/settings",
    ]);
  });
});
