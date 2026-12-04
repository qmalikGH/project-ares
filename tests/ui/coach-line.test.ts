import { describe, expect, it } from "vitest";

import { coachLine } from "@/lib/ui/coach-line";

const base = { readinessBand: "GREEN", loadBand: "OPTIMAL", sessionModified: false, restDay: false } as const;

describe("coachLine", () => {
  it("says all clear only when nothing is off", () => {
    expect(coachLine(base)).toBe("Alles im grünen Bereich. Session wie geplant.");
  });

  it("does not call an ORANGE day green", () => {
    expect(coachLine({ ...base, readinessBand: "ORANGE" })).toMatch(/unter deiner Baseline/);
    expect(coachLine({ ...base, readinessBand: "YELLOW", sessionModified: true })).toMatch(/schon angepasst/);
  });

  it("puts load before readiness", () => {
    expect(coachLine({ ...base, loadBand: "DANGER", readinessBand: "RED" })).toMatch(/nur locker oder Pause/);
    expect(coachLine({ ...base, loadBand: "HIGH", readinessBand: "RED" })).toMatch(/ACWR erhöht/);
  });

  it("names a low readiness and a rest day", () => {
    expect(coachLine({ ...base, readinessBand: "RED" })).toMatch(/Readiness niedrig/);
    expect(coachLine({ ...base, restDay: true })).toMatch(/Ruhetag/);
  });

  it("points at the modification on a green day", () => {
    expect(coachLine({ ...base, sessionModified: true })).toMatch(/angepasst/);
  });
});
