import { describe, expect, it } from "vitest";

import type { SessionPlan } from "@/lib/coach-engine/types";
import { createRng } from "@/lib/dev-seed/random";
import { dailyWellness, paceToSec, runActivity, sessionRpe, strengthSets } from "@/lib/dev-seed/synthetic";
import { fillTemplate } from "@/lib/dev-seed/content";

const easy: SessionPlan = {
  date: new Date("2026-11-09T00:00:00.000Z"),
  type: "easy_run",
  durationMin: 40,
  paceTarget: { from: "5:58", to: "6:31" },
  hrTarget: { from: 134, to: 155 },
};

describe("createRng", () => {
  it("is deterministic for a seed", () => {
    const a = createRng(42);
    const b = createRng(42);
    expect(Array.from({ length: 5 }, () => a.next())).toEqual(Array.from({ length: 5 }, () => b.next()));
  });

  it("stays inside its ranges", () => {
    const r = createRng(7);
    for (let i = 0; i < 500; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      const n = r.int(3, 6);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(6);
    }
  });
});

describe("dailyWellness", () => {
  it("produces plausible watch values", () => {
    const r = createRng(1);
    for (let day = 0; day < 84; day++) {
      const { snapshot } = dailyWellness(r, day, (day % 3) as 0 | 1 | 2);
      expect(snapshot.hrvRmssd).toBeGreaterThanOrEqual(38);
      expect(snapshot.hrvRmssd).toBeLessThanOrEqual(85);
      expect(snapshot.rhr).toBeGreaterThanOrEqual(44);
      expect(snapshot.rhr).toBeLessThanOrEqual(62);
      expect(snapshot.totalKilocalories).toBe((snapshot.bmrKilocalories ?? 0) + (snapshot.activeKilocalories ?? 0));
    }
  });

  it("lowers HRV on average after a hard day", () => {
    const mean = (load: 0 | 2) => {
      const r = createRng(99);
      let sum = 0;
      for (let i = 0; i < 300; i++) sum += dailyWellness(r, 40, load).snapshot.hrvRmssd ?? 0;
      return sum / 300;
    };
    expect(mean(2)).toBeLessThan(mean(0));
  });
});

describe("runActivity", () => {
  it("matches the plan: duration, pace near the target, consistent distance and splits", () => {
    const run = runActivity(createRng(3), easy, 10);
    expect(run.durationSec / 60).toBeGreaterThan(36);
    expect(run.durationSec / 60).toBeLessThan(46);
    expect(run.averagePaceSecPerKm).toBeGreaterThan(paceToSec("5:40"));
    expect(run.averagePaceSecPerKm).toBeLessThan(paceToSec("6:50"));
    expect(Math.abs(run.distanceM - (run.durationSec / run.averagePaceSecPerKm) * 1000)).toBeLessThan(2);
    expect(run.splits.reduce((a, s) => a + s.distanceM, 0)).toBeGreaterThanOrEqual(run.distanceM - 50);
    const zoneTotal =
      run.hrZones.zone1Sec + run.hrZones.zone2Sec + run.hrZones.zone3Sec + run.hrZones.zone4Sec + run.hrZones.zone5Sec;
    expect(Math.abs(zoneTotal - run.durationSec)).toBeLessThan(5);
  });

  it("puts quality sessions into the upper zones", () => {
    const run = runActivity(createRng(4), { ...easy, type: "threshold_run", hrTarget: { from: 159, to: 172 } }, 30);
    expect(run.hrZones.zone4Sec).toBeGreaterThan(run.hrZones.zone2Sec);
  });
});

describe("strengthSets", () => {
  const session: SessionPlan = {
    date: easy.date,
    type: "strength_a",
    exercises: [
      { name: "Deadlift", sets: 2, reps: 5, loadPct: 70, progressionMode: "training_max", rpeCap: 8 },
      { name: "Chin-ups", sets: 2, reps: 8, progressionMode: "rep_rpe" },
      { name: "Face Pulls", sets: 2, reps: "15", progressionMode: "rep_rpe" },
    ],
  };

  it("logs every prescribed set with a load derived from the training max", () => {
    const [deadlift, chinups] = strengthSets(createRng(5), session);
    expect(deadlift.actualSets).toHaveLength(2);
    expect(deadlift.actualSets[0].loadKg).toBe(97.5); // 70 % of 140, to the plate
    expect(chinups.actualSets.every((s) => s.loadKg === null)).toBe(true);
  });

  it("reports RPE in range", () => {
    for (const ex of strengthSets(createRng(6), session)) {
      for (const set of ex.actualSets) if (set.rpe !== null) expect(set.rpe).toBeGreaterThanOrEqual(5);
    }
    expect(sessionRpe(createRng(8), "threshold_run")).toBeGreaterThanOrEqual(2);
  });
});

describe("fillTemplate", () => {
  it("fills known placeholders and leaves unknown ones visible", () => {
    expect(fillTemplate("{a} von {b}, {c}", { a: 9, b: "zehn" })).toBe("9 von zehn, {c}");
  });
});
