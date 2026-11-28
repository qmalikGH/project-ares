// Garmin candidates for /confirm — Sprint 3.2a. Pure matcher.
import { describe, expect, it } from "vitest";

import type { ActivitySummary } from "@/lib/garmin/activities";
import {
  disciplineOf,
  matchConfirmCandidates,
  MAX_CANDIDATES,
  unplannedRunActivities,
} from "@/lib/garmin/confirm-candidates";

function act(over: Partial<ActivitySummary>): ActivitySummary {
  return {
    activityId: 1,
    activityName: "Berlin Running",
    startTimeLocal: "2026-09-01 07:12:00",
    startTimeGMT: "2026-09-01 05:12:00",
    category: "run",
    durationSec: 780,
    distanceM: 2300,
    averageHr: 150,
    maxHr: 165,
    averagePaceSecPerKm: 339,
    elevationGainM: 4,
    calories: 160,
    workoutId: null,
    ...over,
  };
}

// The real week of 30.08.–01.09. as Garmin recorded it.
const WEEK: ActivitySummary[] = [
  act({ activityId: 10, startTimeLocal: "2026-08-28 19:57:00", durationSec: 840, workoutId: 1678569838 }),
  act({ activityId: 11, startTimeLocal: "2026-08-28 18:00:00", category: "strength", activityName: "Strength", durationSec: 6600 }),
  act({ activityId: 20, startTimeLocal: "2026-08-30 17:40:00", durationSec: 1020 }),
  act({ activityId: 21, startTimeLocal: "2026-08-30 18:10:00", category: "strength", activityName: "Strength", durationSec: 2880 }),
  act({ activityId: 30, startTimeLocal: "2026-09-01 07:12:00", durationSec: 780 }),
  act({ activityId: 31, startTimeLocal: "2026-09-01 18:30:00", category: "strength", activityName: "Strength", durationSec: 3840 }),
];

describe("matchConfirmCandidates", () => {
  it("offers Tuesday's ad-hoc run for Monday's planned run (±1 day)", () => {
    const out = matchConfirmCandidates(
      [{ id: "mon-run", date: "2026-08-31", discipline: "run", plannedDurationMin: 30 }],
      WEEK,
      new Set(),
    );
    // Sunday 17 min and Tuesday 13 min are both one day away; 17 is closer to 30.
    expect(out["mon-run"].map((c) => c.activityId)).toEqual([20, 30]);
    expect(out["mon-run"][1]).toMatchObject({ date: "2026-09-01", dayOffset: 1, durationMin: 13 });
  });

  it("prefers the same day over a closer duration on a neighbouring day", () => {
    const out = matchConfirmCandidates(
      [{ id: "tue-run", date: "2026-09-01", discipline: "run", plannedDurationMin: 17 }],
      WEEK,
      new Set(),
    );
    expect(out["tue-run"][0].activityId).toBe(30);
  });

  it("matches strength to strength only", () => {
    const out = matchConfirmCandidates(
      [{ id: "mon-str", date: "2026-08-31", discipline: "strength", plannedDurationMin: 59 }],
      WEEK,
      new Set(),
    );
    expect(out["mon-str"].every((c) => [21, 31].includes(c.activityId))).toBe(true);
  });

  it("never offers an activity that is already linked", () => {
    const out = matchConfirmCandidates(
      [{ id: "fri-run", date: "2026-08-28", discipline: "run", plannedDurationMin: 34 }],
      WEEK,
      new Set(["10"]),
    );
    expect(out["fri-run"]).toBeUndefined();
  });

  it("ignores anything more than a day away", () => {
    const out = matchConfirmCandidates(
      [{ id: "wed-run", date: "2026-09-03", discipline: "run", plannedDurationMin: 30 }],
      WEEK,
      new Set(),
    );
    expect(out["wed-run"]).toBeUndefined();
  });

  it(`returns at most ${MAX_CANDIDATES} per session`, () => {
    const many = [1, 2, 3, 4].map((i) =>
      act({ activityId: 100 + i, startTimeLocal: `2026-09-01 0${i}:00:00` }),
    );
    const out = matchConfirmCandidates(
      [{ id: "s", date: "2026-09-01", discipline: "run", plannedDurationMin: 13 }],
      many,
      new Set(),
    );
    expect(out.s).toHaveLength(MAX_CANDIDATES);
  });

  it("skips sessions that are neither run nor strength", () => {
    const out = matchConfirmCandidates(
      [{ id: "x", date: "2026-09-01", discipline: "other", plannedDurationMin: null }],
      WEEK,
      new Set(),
    );
    expect(out).toEqual({});
  });
});

describe("disciplineOf", () => {
  it("maps session types", () => {
    expect(disciplineOf("easy_run")).toBe("run");
    expect(disciplineOf("vo2max_intervals")).toBe("run");
    expect(disciplineOf("strength_b")).toBe("strength");
    expect(disciplineOf("mobility")).toBe("other");
  });
});

// Sprint 3.3b (#25 · 9): Garmin runs with no planned session — the Friday run
// of the four-day week — are offered on the "Freier Lauf" form.
describe("unplannedRunActivities", () => {
  const fri = act({ activityId: 10, startTimeLocal: "2026-10-30 18:05:00" });
  const tue = act({ activityId: 11, startTimeLocal: "2026-10-27 18:30:00" });
  const gym = act({ activityId: 12, startTimeLocal: "2026-10-30 12:00:00", category: "strength" });

  it("offers unlinked runs, not strength", () => {
    const r = unplannedRunActivities([], [fri, tue, gym], new Set(), "2026-10-17");
    expect(r.map((c) => c.activityId)).toEqual([10, 11]);
    expect(r[0]).toMatchObject({ date: "2026-10-30", durationMin: 13, distanceKm: 2.3 });
  });

  // Sprint 3.4 (#28, B3): the ±1-day exclusion hid almost every run.
  it("offers a run the day after an open run card", () => {
    const wed = act({ activityId: 13, startTimeLocal: "2026-10-28 18:00:00" });
    expect(unplannedRunActivities([], [wed], new Set(), "2026-10-17").map((c) => c.activityId)).toEqual([13]);
  });

  it("leaves out linked activities, days with an easy run row and anything before the window", () => {
    expect(unplannedRunActivities([], [fri], new Set(["10"]), "2026-10-17")).toEqual([]);
    expect(unplannedRunActivities(["2026-10-30"], [fri], new Set(), "2026-10-17")).toEqual([]);
    expect(unplannedRunActivities([], [fri], new Set(), "2026-10-31")).toEqual([]);
  });

  it("newest first", () => {
    const r = unplannedRunActivities([], [tue, fri], new Set(), "2026-10-17");
    expect(r.map((c) => c.activityId)).toEqual([10, 11]);
  });
});

// Coach, 27.11. (#28 a): the activity behind an unrated free run.
describe("claimable free runs", () => {
  const run = { id: "w-thr", date: "2026-09-01", discipline: "run" as const, plannedDurationMin: 40 };
  const gym = { id: "w-gym", date: "2026-09-01", discipline: "strength" as const, plannedDurationMin: 60 };
  const auto = act({ activityId: 42, startTimeLocal: "2026-09-01 18:00:00", durationSec: 1500 });

  it("is offered to a run card of the same day, marked fromAutoRun, although linked", () => {
    const r = matchConfirmCandidates([run], [auto], new Set(["42"]), new Set(["42"]));
    expect(r["w-thr"]).toEqual([expect.objectContaining({ activityId: 42, fromAutoRun: true, dayOffset: 0 })]);
  });

  // Sprint 3.4 D3: the cron links every run the next morning; a run moved by
  // a day must stay reachable for its card.
  it("also to a card on the day before or after (D3)", () => {
    const tue = { ...run, id: "w-tue", date: "2026-09-02" };
    const mon = { ...run, id: "w-mon", date: "2026-08-31" };
    const r = matchConfirmCandidates([tue, mon], [auto], new Set(["42"]), new Set(["42"]));
    expect(r["w-tue"]).toEqual([expect.objectContaining({ activityId: 42, fromAutoRun: true, dayOffset: -1 })]);
    expect(r["w-mon"]).toEqual([expect.objectContaining({ activityId: 42, fromAutoRun: true, dayOffset: 1 })]);
  });

  it("not two days away", () => {
    const wed = { ...run, date: "2026-09-03" };
    expect(matchConfirmCandidates([wed], [auto], new Set(["42"]), new Set(["42"]))).toEqual({});
  });

  it("not to a strength card", () => {
    const lifted = act({ ...auto, category: "strength" });
    expect(matchConfirmCandidates([gym], [lifted], new Set(["42"]), new Set(["42"]))).toEqual({});
  });

  it("other linked activities stay excluded", () => {
    expect(matchConfirmCandidates([run], [auto], new Set(["42"]))).toEqual({});
  });
});
