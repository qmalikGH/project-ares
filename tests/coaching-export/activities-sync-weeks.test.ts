// Sprint 3.4 (#28), Phase A4 — the export's raw activities, sync health and
// planned-vs-done per week. Other sections fall back to their defaults.
import { beforeEach, describe, expect, it, vi } from "vitest";

const workoutFindMany = vi.hoisted(() => vi.fn());
const activityFindMany = vi.hoisted(() => vi.fn());
const logFindFirst = vi.hoisted(() => vi.fn());
const sensorFindMany = vi.hoisted(() => vi.fn());
const weeklyPlanFindMany = vi.hoisted(() => vi.fn());
const today = vi.hoisted(() => ({ value: new Date("2026-11-27T00:00:00.000Z") }));

vi.mock("@/lib/db/client", () => ({
  db: {
    workout: { findMany: workoutFindMany },
    garminActivity: { findMany: activityFindMany },
    garminSyncLog: { findFirst: logFindFirst },
    dailySensorData: { findMany: sensorFindMany },
    weeklyPlan: { findMany: weeklyPlanFindMany },
  },
}));
vi.mock("@/lib/date", () => ({ userTodayDynamic: async () => today.value }));
vi.mock("@/lib/db/queries/settings", () => ({ getEffectiveVdot: vi.fn(async () => 40) }));

import { buildCoachingExport } from "@/lib/coaching-export/build-export";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const w = (iso: string, type: string, status: string, extra: Record<string, unknown> = {}) => ({
  id: `${iso}-${type}`, date: d(iso), type, status,
  plannedSession: { type, durationMin: 30, ...((extra.plan as object) ?? {}) },
  executedSession: null, rpe: null, notes: null, modulations: null,
  durationActualMin: (extra.actualMin as number | undefined) ?? null,
});

beforeEach(() => {
  vi.clearAllMocks();
  weeklyPlanFindMany.mockResolvedValue([]);
  workoutFindMany.mockImplementation(async (args: { where: { status?: string; OR?: Array<Record<string, unknown>> } }) => {
    if (args.where.status) return [];
    // Sprint 3.4 (D2): the owners of activity workout ids — 9001 is ours.
    if (args.where.OR?.some((c) => "garminWorkoutId" in c)) {
      return [{ garminWorkoutId: "9001", previousGarminWorkoutIds: [] }];
    }
    return [
      // ISO week 2026-W47 (16.–22.11.)
      w("2026-11-16", "strength_a", "completed"),
      w("2026-11-16", "easy_run", "completed", { actualMin: 22 }),
      w("2026-11-17", "threshold_run", "planned", { plan: { durationMin: 40 } }),
      w("2026-11-19", "strength_b", "planned"),
      w("2026-11-21", "long_run", "completed", { plan: { durationMin: 50 }, actualMin: 45 }),
      // a free run: done, never planned
      w("2026-11-22", "easy_run", "completed", { plan: { durationMin: 18, unplanned: true }, actualMin: 18 }),
      w("2026-11-18", "mobility", "completed"), // home routine — neither run nor strength
    ];
  });
  activityFindMany.mockResolvedValue([
    {
      localDate: d("2026-11-16"), startTimeLocal: "2026-11-16 18:05:00", category: "run",
      garminType: "running", durationSec: 1320, distanceM: 3456, averagePaceSecPerKm: 382,
      averageHr: 140, workoutId: "9001",
      workout: { date: d("2026-11-16"), type: "easy_run", status: "completed" },
    },
    {
      localDate: d("2026-11-20"), startTimeLocal: "2026-11-20 07:10:00", category: "run",
      garminType: "street_running", durationSec: 600, distanceM: null, averagePaceSecPerKm: null,
      averageHr: null, workoutId: null, workout: null,
    },
  ]);
  // Rows as the cron writes them: yesterday first, then a sweep day (D-6).
  const logs = [
    { status: "PARTIAL", syncedAt: new Date("2026-11-27T05:00:10.000Z"), targetDate: d("2026-11-26") },
    { status: "PARTIAL", syncedAt: new Date("2026-11-27T05:00:30.000Z"), targetDate: d("2026-11-21") },
  ];
  logFindFirst.mockImplementation(
    async (args: { where: { OR?: unknown }; orderBy: unknown }) => {
      if (args.where.OR) {
        return { syncedAt: new Date("2026-11-27T05:00:45.000Z"), errorType: "NETWORK", errorMessage: "hrv: Garmin timeout after 15000 ms: hrv" };
      }
      const byDay = Array.isArray(args.orderBy);
      const sorted = [...logs].sort((a, b) =>
        byDay
          ? b.targetDate.getTime() - a.targetDate.getTime() || b.syncedAt.getTime() - a.syncedAt.getTime()
          : b.syncedAt.getTime() - a.syncedAt.getTime(),
      );
      return sorted[0];
    },
  );
  // Watch data on 20.11. and 21.11. only.
  sensorFindMany.mockResolvedValue([
    { date: d("2026-11-20"), garmin: { rhr: 1 } },
    { date: d("2026-11-21"), garmin: { sleepScore: 1 } },
    { date: d("2026-11-25"), garmin: { rhr: null, sleepScore: null } },
  ]);
});

describe("trainingHistory.weeks", () => {
  it("counts planned and done runs and strength per ISO week; free runs are done, not planned", async () => {
    const { trainingHistory } = await buildCoachingExport("u1");
    expect(trainingHistory.weeks).toEqual([
      {
        week: "2026-W47",
        plannedRuns: 3,
        runsDone: 3,
        plannedRunMin: 30 + 40 + 50,
        runMinDone: 22 + 45 + 18,
        plannedStrength: 2,
        strengthDone: 1,
      },
    ]);
  });
});

describe("activities", () => {
  it("lists every activity of the last 28 days, linked or raw only", async () => {
    const { activities } = await buildCoachingExport("u1");
    expect(activityFindMany.mock.calls[0][0].where.localDate.gte).toEqual(d("2026-10-30"));
    expect(activities.days).toBe(28);
    expect(activities.items).toEqual([
      {
        date: "2026-11-16", startTimeLocal: "2026-11-16 18:05:00", category: "run", garminType: "running",
        durationMin: 22, distanceKm: 3.5, pace: "6:22", averageHr: 140, fromPushedWorkout: true, fromGarminSuggestion: false,
        linkedSession: { date: "2026-11-16", type: "easy_run", status: "completed" },
      },
      {
        date: "2026-11-20", startTimeLocal: "2026-11-20 07:10:00", category: "run", garminType: "street_running",
        durationMin: 10, distanceKm: null, pace: null, averageHr: null, fromPushedWorkout: false, fromGarminSuggestion: false,
        linkedSession: null,
      },
    ]);
  });
});

describe("sync", () => {
  it("shows the last good sync, the days without watch data and the last error", async () => {
    const { sync } = await buildCoachingExport("u1");
    expect(sync.lastSuccessfulSyncAt).toBe("2026-11-27T05:00:30.000Z");
    // Review fix (#28): yesterday, not the sweep day written after it.
    expect(sync.lastSyncedDay).toBe("2026-11-26");
    // 14 days up to yesterday (13.11.–26.11.), watch data only on 20. and 21.
    expect(sync.daysWithoutGarminData).toHaveLength(12);
    expect(sync.daysWithoutGarminData).not.toContain("2026-11-20");
    expect(sync.daysWithoutGarminData[0]).toBe("2026-11-13");
    expect(sync.missingDataStreak).toBe(5); // 22.–26.11.
    expect(sync.missingDataAlert).toBe(true);
    expect(sync.lastError).toEqual({
      at: "2026-11-27T05:00:45.000Z", type: "NETWORK", message: "hrv: Garmin timeout after 15000 ms: hrv",
    });
  });

  // Coach, 28.11.: an error older than the last good sync is no news.
  it("hides an error older than the last successful sync", async () => {
    logFindFirst.mockImplementation(async (args: { where: { OR?: unknown } }) =>
      args.where.OR
        ? { syncedAt: new Date("2026-08-13T05:00:00.000Z"), errorType: "AUTH_FAILURE", errorMessage: "403" }
        : { syncedAt: new Date("2026-11-27T05:00:30.000Z"), targetDate: d("2026-11-26") },
    );
    const { sync } = await buildCoachingExport("u1");
    expect(sync.lastError).toBeNull();
  });

  it("falls back to an empty section when the store is unavailable", async () => {
    logFindFirst.mockRejectedValue(new Error("db down"));
    const { sync } = await buildCoachingExport("u1");
    expect(sync).toMatchObject({ lastSuccessfulSyncAt: null, missingDataAlert: false });
  });
});

// Coach, 28.11.: planned, automatically recognised and free runs must be
// distinguishable in trainingHistory.sessions.
describe("trainingHistory.sessions[].actual provenance", () => {
  it("carries source and autoMatch for runs and strength", async () => {
    const run = {
      type: "run", source: "garmin_auto", autoMatch: "free_run", garminActivityId: 1,
      startTimeLocal: "2026-11-18 19:52:00", durationSec: 1800, distanceM: null, averagePaceSecPerKm: null,
      averageHr: null, maxHr: null, elevationGainM: null, calories: null, splits: [],
    };
    const strength = {
      type: "strength", source: "garmin_auto", autoMatch: "same_day", garminActivityId: 2,
      startTimeLocal: "2026-11-19 12:00:00", durationActualMin: 45, exercises: [],
      averageHr: null, maxHr: null, calories: null,
    };
    const attested = {
      type: "run", source: "attested", garminActivityId: null, startTimeLocal: "2026-11-20 18:00:00",
      durationSec: 1200, distanceM: null, averagePaceSecPerKm: null, averageHr: null, maxHr: null,
      elevationGainM: null, calories: null, splits: [],
    };
    workoutFindMany.mockImplementation(async (args: { where: { status?: string } }) => {
      if (args.where.status) return [];
      return [
        { ...w("2026-11-18", "easy_run", "completed"), executedSession: run },
        { ...w("2026-11-19", "strength_b", "completed"), executedSession: strength },
        { ...w("2026-11-20", "easy_run", "completed"), executedSession: attested },
      ];
    });
    const { trainingHistory } = await buildCoachingExport("u1");
    const actual = trainingHistory.sessions.map((s) => s.actual);
    expect(actual[0]).toMatchObject({ source: "garmin_auto", autoMatch: "free_run" });
    expect(actual[1]).toMatchObject({ source: "garmin_auto", autoMatch: "same_day" });
    expect(actual[2]).toMatchObject({ source: "attested" });
    expect(actual[2]).not.toHaveProperty("autoMatch");
  });
});

// Sprint 3.4 (#28, Nachtrag D).
describe("Nachtrag D in the export", () => {
  it("a Garmin daily suggestion is not 'from a pushed workout'", async () => {
    activityFindMany.mockResolvedValue([
      {
        localDate: d("2026-11-18"), startTimeLocal: "2026-11-18 19:52:00", category: "run",
        garminType: "running", durationSec: 1800, distanceM: null, averagePaceSecPerKm: null,
        averageHr: null, workoutId: "garmin-suggested", workout: null,
      },
    ]);
    const { activities } = await buildCoachingExport("u1");
    expect(activities.items[0]).toMatchObject({ fromPushedWorkout: false, fromGarminSuggestion: true });
  });

  it("a replaced id of ours still counts as ours", async () => {
    workoutFindMany.mockImplementation(async (args: { where: { status?: string; OR?: Array<Record<string, unknown>> } }) => {
      if (args.where.OR?.some((c) => "garminWorkoutId" in c)) {
        return [{ garminWorkoutId: "new-2", previousGarminWorkoutIds: ["old-1"] }];
      }
      return [];
    });
    activityFindMany.mockResolvedValue([
      {
        localDate: d("2026-11-18"), startTimeLocal: "2026-11-18 19:52:00", category: "run",
        garminType: "running", durationSec: 1800, distanceM: null, averagePaceSecPerKm: null,
        averageHr: null, workoutId: "old-1", workout: null,
      },
    ]);
    const { activities } = await buildCoachingExport("u1");
    expect(activities.items[0]).toMatchObject({ fromPushedWorkout: true, fromGarminSuggestion: false });
  });

  it("shows the day a session was run (performedOn) when it differs from its date", async () => {
    workoutFindMany.mockImplementation(async (args: { where: { status?: string; OR?: Array<Record<string, unknown>> } }) => {
      if (args.where.status) return [];
      if (args.where.OR?.some((c) => "garminWorkoutId" in c)) return [];
      return [
        {
          ...w("2026-11-17", "threshold_run", "completed"),
          executedSession: {
            type: "run", source: "garmin_auto", autoMatch: "identity", garminActivityId: 1,
            startTimeLocal: "2026-11-18 19:52:00", durationSec: 2400, distanceM: null, averagePaceSecPerKm: null,
            averageHr: null, maxHr: null, elevationGainM: null, calories: null, splits: [],
          },
        },
      ];
    });
    const { trainingHistory } = await buildCoachingExport("u1");
    expect(trainingHistory.sessions[0]).toMatchObject({
      date: "2026-11-17",
      actual: { source: "garmin_auto", autoMatch: "identity", performedOn: "2026-11-18" },
    });
  });
});

// Coach, 28.11.: ids replaced before D2 existed are unknown although they were
// ours — the name decides. One test per state.
describe("activities: pushed by us vs. Garmin suggestion", () => {
  function act(workoutId: string | null, activityName: string) {
    return {
      localDate: d("2026-11-20"), startTimeLocal: "2026-11-20 18:00:00", activityName, category: "run",
      garminType: "running", durationSec: 1800, distanceM: null, averagePaceSecPerKm: null,
      averageHr: null, workoutId, workout: null,
    };
  }
  beforeEach(() => {
    workoutFindMany.mockImplementation(async (args: { where: { status?: string; OR?: Array<Record<string, unknown>> } }) =>
      args.where.OR?.some((c) => "garminWorkoutId" in c) ? [{ garminWorkoutId: "known", previousGarminWorkoutIds: [] }] : [],
    );
  });

  it("a known id is ours, whatever the name", async () => {
    activityFindMany.mockResolvedValue([act("known", "Berlin - Lauf")]);
    const { activities } = await buildCoachingExport("u1");
    expect(activities.items[0]).toMatchObject({ activityName: "Berlin - Lauf", fromPushedWorkout: true, fromGarminSuggestion: false });
  });

  it("an unknown id with our name scheme is ours (replaced before D2)", async () => {
    activityFindMany.mockResolvedValue([act("replaced-long-ago", "Berlin - Easy Run 26min")]);
    const { activities } = await buildCoachingExport("u1");
    expect(activities.items[0]).toMatchObject({ fromPushedWorkout: true, fromGarminSuggestion: false });
  });

  it("an unknown id with another name is a Garmin suggestion", async () => {
    activityFindMany.mockResolvedValue([act("garmin-own", "Berlin - Base")]);
    const { activities } = await buildCoachingExport("u1");
    expect(activities.items[0]).toMatchObject({ activityName: "Berlin - Base", fromPushedWorkout: false, fromGarminSuggestion: true });
  });

  it("no workout id: neither", async () => {
    activityFindMany.mockResolvedValue([act(null, "Berlin Running")]);
    const { activities } = await buildCoachingExport("u1");
    expect(activities.items[0]).toMatchObject({ fromPushedWorkout: false, fromGarminSuggestion: false });
  });
});
