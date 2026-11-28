// Sprint 3.4 (#28, D1): the day a session was actually done.
import { describe, expect, it } from "vitest";

import { performedDateOf, performedTrainingDays } from "@/lib/coach-engine/performed-date";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("performedDateOf", () => {
  it("takes the day from a Garmin recording", () => {
    expect(performedDateOf({ source: "garmin_auto", startTimeLocal: "2026-11-18 19:52:00" }, d("2026-11-17"))).toEqual(d("2026-11-18"));
    expect(performedDateOf({ source: "garmin_import", startTimeLocal: "2026-10-23T07:10:00" }, d("2026-10-22"))).toEqual(d("2026-10-23"));
  });

  it("keeps the planned date for everything without a recording", () => {
    // /confirm stamps noon UTC of the planned day; the wizard the moment of logging.
    expect(performedDateOf({ source: "attested", startTimeLocal: "2026-11-17T12:00:00.000Z" }, d("2026-11-17"))).toEqual(d("2026-11-17"));
    expect(performedDateOf({ source: "manual", startTimeLocal: "2026-11-19T00:30:00.000Z" }, d("2026-11-18"))).toEqual(d("2026-11-18"));
    expect(performedDateOf(null, d("2026-11-17"))).toEqual(d("2026-11-17"));
    expect(performedDateOf({ source: "garmin_auto", startTimeLocal: "" }, d("2026-11-17"))).toEqual(d("2026-11-17"));
  });
});

describe("performedTrainingDays", () => {
  it("counts a session on the day it was run and drops what is not done by today", () => {
    const rows = [
      // Thursday's run, done on Tuesday
      { date: d("2026-11-19"), type: "easy_run", executedSession: { source: "garmin_auto", startTimeLocal: "2026-11-17 18:00:00" } },
      // dated in the future, no recording: not done yet as far as anybody knows
      { date: d("2026-11-20"), type: "easy_run", executedSession: { source: "attested" } },
    ];
    expect(performedTrainingDays(rows, d("2026-11-18"))).toEqual([{ date: d("2026-11-17"), type: "easy_run" }]);
  });
});
