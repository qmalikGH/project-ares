// The public read-only view's allowlist (lib/auth/public-view.ts).
import { describe, expect, it } from "vitest";

import {
  PUBLIC_API_ROUTES,
  PUBLIC_PAGES,
  isPublicViewEnabled,
  isPublicViewPath,
  isPublicViewRequest,
} from "@/lib/auth/public-view";

describe("isPublicViewEnabled", () => {
  it("is on only for exactly '1'", () => {
    expect(isPublicViewEnabled({ PUBLIC_VIEW: "1" })).toBe(true);
    for (const v of [undefined, "", "0", "true", "yes", " 1", "1 "]) {
      expect(isPublicViewEnabled({ PUBLIC_VIEW: v }), String(v)).toBe(false);
    }
  });
});

describe("isPublicViewPath", () => {
  it("accepts every listed page and route, and the two dynamic shapes", () => {
    for (const p of [...PUBLIC_PAGES, ...PUBLIC_API_ROUTES]) expect(isPublicViewPath(p), p).toBe(true);
    for (const p of [
      "/day/2026-12-02",
      "/blocks/cm1abc23def/review",
      "/api/day/2026-12-02",
      "/api/coach/conversations/cm1abc23def",
    ]) {
      expect(isPublicViewPath(p), p).toBe(true);
    }
  });

  it("keeps settings, onboarding, confirm, admin, debug, cron and Garmin private", () => {
    for (const p of [
      "/settings",
      "/onboarding",
      "/confirm",
      "/goals/evaluate",
      "/api/settings",
      "/api/settings/exercise-max",
      "/api/settings/timezone",
      "/api/admin/shift-illness",
      "/api/debug/regenerate-from-now",
      "/api/cron/garmin-sync-daily",
      "/api/garmin/push-workout",
      "/api/garmin/pushable-workouts",
      "/api/sensors/garmin-sync",
      "/api/sessions/open",
      "/api/sessions/open/candidates",
      "/api/sessions/complete",
      "/api/notifications",
      "/api/shin-report",
      "/api/coach/conversation",
      "/api/coach/tm-confirm",
      "/api/coaching-export",
    ]) {
      expect(isPublicViewPath(p), p).toBe(false);
    }
  });

  it("never matches by prefix or loose shape", () => {
    for (const p of [
      "/goals/",
      "/todayx",
      "/today/extra",
      "/api/progress/",
      "/api/progress/other",
      "/api/coach/conversations/a/b",
      "/api/coach/conversations/../conversation",
      "/api/day/2026-12-02/extra",
      "/api/day/20261202",
      "/day/2026-12-2",
      "/blocks//review",
      "/blocks/abc/review/extra",
      "/blocks/abc/test-result",
      "/api/blocks/abc/test-result",
      "/API/progress",
    ]) {
      expect(isPublicViewPath(p), p).toBe(false);
    }
  });
});

describe("isPublicViewRequest", () => {
  it("allows GET and HEAD only", () => {
    expect(isPublicViewRequest("GET", "/api/goals/vision")).toBe(true);
    expect(isPublicViewRequest("HEAD", "/today")).toBe(true);
    for (const m of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expect(isPublicViewRequest(m, "/api/goals/vision"), m).toBe(false);
    }
  });
});
