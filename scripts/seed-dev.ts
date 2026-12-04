// Synthetic dev seed — a complete, invented athlete for local development,
// screenshots and demos. NEVER touches production: see lib/dev-seed/guard.ts.
//
//   npm run seed:dev
//
// Builds twelve weeks of history the same way production does:
//   - the macrocycle and weekly plans come from the real periodization,
//     run and strength engines (as in /api/onboarding/complete);
//   - watch data goes through the real Garmin writer (persistGarminSync);
//   - recorded activities go through the real auto-import (identity match on
//     the pushed workout id, plus one unplanned "free run"); four weeks of
//     base running before the plan arrive the same way, as free runs, so the
//     load model has a chronic baseline from day one;
//   - readiness, load (ACWR) and knee status per day come from the same
//     engine functions /api/sessions/today uses, anchored on each day.
// Only the raw inputs (wellness, runs, sets) are generated, from a fixed seed.
//
// The script owns the whole local database: it truncates every table first.
import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db/client";
import { userToday } from "@/lib/date";
import { generateMacrocycle } from "@/lib/coach-engine/periodization";
import { generateWeekRunPlan } from "@/lib/coach-engine/run-coach";
import { generateWeekStrengthPlan } from "@/lib/coach-engine/strength-coach";
import { computeInitialVdotFromGoal } from "@/lib/coach-engine/vdot-table";
import { constraintsFromUserSettings, planWeekSchedule } from "@/lib/coach-engine/schedule-strategy";
import { materializeWorkouts } from "@/lib/coach-engine/materialize";
import type {
  DailySensorInputs,
  ExecutedSession,
  SessionPlan,
  TherapyPhase,
  UserMorningInputs,
} from "@/lib/coach-engine/types";
import { computeBaselines, computeReadiness } from "@/lib/coach-engine/readiness";
import { buildLoadOutput } from "@/lib/coach-engine/load-monitoring";
import { computeKneeStatus } from "@/lib/coach-engine/limitations";
import { dailyLoadsFrom, rowsToKneeLogs, rowsToSensorInputs } from "@/lib/db/queries/sensors";
import { persistGarminSync } from "@/lib/garmin/persist";
import type { SyncResult } from "@/lib/garmin/sync";
import { autoImportFromStore } from "@/lib/garmin/auto-import";
import { computeBlockReview, findReviewPhase } from "@/lib/db/queries/block-review";
import {
  buildExerciseLogRows,
  replaceExerciseLogsForWorkout,
  resolveWeekInBlockSnapshot,
} from "@/lib/db/queries/exercise-log-write";
import { templateDayPlan } from "@/lib/nutrition/template";
import { ensureNutritionIntegrity } from "@/lib/nutrition/ensure-integrity";
import type { DayType } from "@/lib/nutrition/types";
import { assertLocalDatabase, assertOnlySeedUser } from "@/lib/dev-seed/guard";
import { createRng } from "@/lib/dev-seed/random";
import {
  SEED_ATHLETE,
  dailyWellness,
  runActivity,
  sessionRpe,
  strengthSets,
} from "@/lib/dev-seed/synthetic";
import {
  SEED_BLOCK_REVIEWS,
  SEED_CONVERSATIONS,
  SEED_NOTIFICATIONS,
  fillTemplate,
} from "@/lib/dev-seed/content";

const RNG_SEED = 20261204;
const DAY = 86400000;
/** Today falls in the last (deload) week of block 3: two blocks are reviewed. */
const WEEKS_OF_HISTORY = 11;
const QUALITY = new Set(["threshold_run", "vo2max_intervals", "time_trial_5k", "calibration_run"]);
/** Base running before the macrocycle: weeks, then [weekday from Monday, minutes]. */
const PRE_PLAN_WEEKS = 4;
const PRE_PLAN_RUNS: ReadonlyArray<readonly [number, number]> = [
  [1, 45],
  [2, 40],
  [3, 50],
  [5, 40],
  [6, 75],
];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

function mondayOf(date: Date): Date {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  const day = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (day === 0 ? -6 : 1 - day));
  return d;
}

function localStamp(day: Date, hour: number, minute: number): string {
  return `${iso(day)} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`;
}

async function resetDatabase(): Promise<void> {
  const tables = await db.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

async function main() {
  assertLocalDatabase(process.env);
  const email = process.env.OWNER_EMAIL?.trim();
  if (!email) {
    throw new Error(
      "Set OWNER_EMAIL (e.g. athlete@example.com) in .env.local — the seed creates the athlete that login resolves to.",
    );
  }
  const existing = await db.user.findMany({ select: { email: true } });
  assertOnlySeedUser(existing.map((u) => u.email), email);

  await resetDatabase();
  const rng = createRng(RNG_SEED);
  const today = userToday();
  const start = addDays(mondayOf(today), -7 * WEEKS_OF_HISTORY);
  const dayIndexOf = (d: Date) => Math.round((d.getTime() - start.getTime()) / DAY);
  console.log(`[seed] today ${iso(today)}, macrocycle starts ${iso(start)}`);

  // ── Athlete, settings, goal hierarchy ────────────────────────────────────
  const user = await db.user.create({ data: { email, name: SEED_ATHLETE.name } });
  const userId = user.id;
  const initialVdot = Math.round(computeInitialVdotFromGoal("5k_time", SEED_ATHLETE.current5k));

  const vision = await db.vision.create({
    data: {
      userId,
      targets: { "5k": "20:30", "10k": "43:00", hm: "1:35:00", hexBarDl: 180, bench: 100, weight: 76 },
      timeHorizon: "3–5 Jahre",
      notes: "Schneller Hybrid-Athlet: unter 20:30 auf 5 km, ohne Kraft zu verlieren.",
    },
  });
  const annualGoal = await db.annualGoal.create({
    data: {
      visionId: vision.id,
      userId,
      targets: { "5k": SEED_ATHLETE.target5k, "10k": "46:00", hexBarDl: 160, bench: 92.5, weight: SEED_ATHLETE.targetWeightKg },
      startDate: start,
      targetDate: addDays(start, 52 * 7),
      notes: "Erstes Jahr: aerobe Basis und Schwelle, Kraft halten.",
    },
  });

  const macroPlan = generateMacrocycle({
    primaryType: "5k_time",
    currentValue: { time: SEED_ATHLETE.current5k, date: start },
    targetValue: { time: SEED_ATHLETE.target5k, date: addDays(start, 20 * 7) },
    modality: "hybrid",
    constraints: [],
    preferences: {},
    startDate: start,
    vdotInitial: initialVdot,
  });

  const settings = await db.userSettings.create({
    data: {
      userId,
      hrMax: SEED_ATHLETE.hrMax,
      hrRest: SEED_ATHLETE.hrRest,
      hrZonesSource: "manual",
      hrZonesUpdatedAt: start,
      vdotOverride: SEED_BLOCK_REVIEWS[2].achievedVdot,
      vdotOverrideAt: macroPlan.phases[1].plannedEndDate,
      vdotOverrideRationale: `Block-2-Test: ${SEED_BLOCK_REVIEWS[2].achievedTime} auf 5 km.`,
      vdotSource: "block_test",
      exerciseMaxEstimates: SEED_ATHLETE.trainingMaxes,
      exerciseMaxSource: "manual",
      exerciseMaxUpdatedAt: start,
      targetWeightKg: SEED_ATHLETE.targetWeightKg,
      timezone: process.env.USER_TIMEZONE ?? "Europe/Berlin",
      garminWorkoutPushEnabled: true,
    },
  });

  const goal = await db.goal.create({
    data: {
      userId,
      primaryType: "5k_time",
      currentValue: { time: SEED_ATHLETE.current5k, date: start.toISOString() },
      targetValue: { time: SEED_ATHLETE.target5k, date: macroPlan.endDate.toISOString() },
      modality: "hybrid",
      constraints: [],
      preferences: {},
      startDate: start,
      targetDate: macroPlan.endDate,
    },
  });
  const macro = await db.macrocycle.create({
    data: {
      userId,
      goalId: goal.id,
      annualGoalId: annualGoal.id,
      focusMode: "balanced",
      startDate: macroPlan.startDate,
      endDate: macroPlan.endDate,
      totalWeeks: macroPlan.totalWeeks,
    },
  });

  // Weekly plans: each block is planned with the VDOT known when it started,
  // as the block review's regeneration would have done.
  const vdotForBlock = (n: number) =>
    n <= 1 ? initialVdot : n === 2 ? SEED_BLOCK_REVIEWS[1].achievedVdot : SEED_BLOCK_REVIEWS[2].achievedVdot;
  const constraints = constraintsFromUserSettings({
    forcedRestDaysIso: settings.forcedRestDays,
    preferredLongRunDayIso: settings.preferredLongRunDay,
  });
  const phaseIds: Record<number, string> = {};
  for (const phase of macroPlan.phases) {
    const done = phase.plannedEndDate.getTime() <= mondayOf(today).getTime();
    const row = await db.phase.create({
      data: {
        macrocycleId: macro.id,
        blockNumber: phase.blockNumber,
        name: phase.phaseName,
        startDate: phase.startDate,
        plannedEndDate: phase.plannedEndDate,
        actualEndDate: done ? phase.plannedEndDate : null,
        durationWeeks: phase.config.durationWeeks,
        config: phase.config as unknown as Prisma.InputJsonValue,
        status: done ? "completed" : "active",
      },
    });
    phaseIds[phase.blockNumber] = row.id;
    for (let w = 0; w < phase.config.durationWeeks; w++) {
      const weekStart = addDays(phase.startDate, 7 * w);
      const weekNumber = phase.startWeek + w;
      const vdot = vdotForBlock(phase.blockNumber);
      const runPlan = generateWeekRunPlan(phase.config, weekNumber, vdot, weekStart, {
        hrMax: SEED_ATHLETE.hrMax,
        hrRest: SEED_ATHLETE.hrRest,
      });
      const strengthPlan = generateWeekStrengthPlan(
        phase.config,
        weekNumber,
        weekStart,
        null,
        null,
        SEED_ATHLETE.trainingMaxes,
      );
      const sessions = planWeekSchedule(runPlan.sessions, strengthPlan.sessions, weekStart, constraints);
      await db.weeklyPlan.create({
        data: {
          phaseId: row.id,
          weekNumber,
          startDate: weekStart,
          endDate: addDays(weekStart, 7),
          plannedSessions: sessions as unknown as Prisma.InputJsonValue,
        },
      });
    }
  }
  const materialized = await materializeWorkouts(userId, start, addDays(today, 35));
  console.log(`[seed] plan: ${macroPlan.phases.length} blocks, ${materialized.created} sessions`);

  // ── Watch data, day by day ───────────────────────────────────────────────
  const planned = await db.workout.findMany({ where: { userId }, orderBy: { date: "asc" } });
  const typesByDay = new Map<string, string[]>();
  for (const w of planned) typesByDay.set(iso(w.date), [...(typesByDay.get(iso(w.date)) ?? []), w.type]);
  const loadOf = (d: Date): 0 | 1 | 2 => {
    const types = typesByDay.get(iso(d)) ?? [];
    if (types.some((t) => QUALITY.has(t) || t === "long_run")) return 2;
    return types.length > 0 ? 1 : 0;
  };

  const weights: Array<{ date: Date; kg: number }> = [];
  for (let d = start; d.getTime() <= today.getTime(); d = addDays(d, 1)) {
    const daysAgo = Math.round((today.getTime() - d.getTime()) / DAY);
    const wellness = dailyWellness(rng, dayIndexOf(d), loadOf(addDays(d, -1)));
    const partial = daysAgo === 5; // one night without an HRV reading
    const result: SyncResult = {
      status: partial ? "PARTIAL" : "SUCCESS",
      flags: {
        hrvSyncOk: !partial,
        sleepSyncOk: true,
        bodyBatterySyncOk: true,
        rhrSyncOk: true,
        activitiesSyncOk: true,
        energySyncOk: true,
      },
      snapshot: partial ? { ...wellness.snapshot, hrvStatus: null, hrvRmssd: null } : wellness.snapshot,
      activitiesCount: (typesByDay.get(iso(d)) ?? []).length,
      errors: partial ? [{ datatype: "hrv", message: "no overnight HRV reading" }] : [],
    };
    const outcome = await persistGarminSync({
      userId,
      date: d,
      result,
      todayOverride: today,
      writeLog: daysAgo <= 13,
      refreshReadiness: false,
    });
    if (outcome.syncLogId) {
      await db.garminSyncLog.update({
        where: { id: outcome.syncLogId },
        data: { syncedAt: new Date(d.getTime() + 5 * 3600 * 1000) },
      });
    }
    await db.dailySensorData.update({
      where: { date: d },
      data: {
        ...(wellness.morning ? { userMorning: wellness.morning as unknown as Prisma.InputJsonValue } : {}),
        ...(wellness.bodyWeightKg !== null ? { bodyWeightKg: wellness.bodyWeightKg, bodyWeightSource: "scale" } : {}),
        garminLastSyncAt: new Date(d.getTime() + 5 * 3600 * 1000),
      },
    });
    if (wellness.bodyWeightKg !== null) weights.push({ date: d, kg: wellness.bodyWeightKg });
  }

  // ── Recorded activities → real auto-import ───────────────────────────────
  let activityCounter = 0;
  let skipped = 0;
  for (const w of planned) {
    if (w.date.getTime() >= today.getTime()) continue;
    if (rng.chance(0.06)) {
      await db.workout.update({ where: { id: w.id }, data: { status: "skipped" } });
      skipped++;
      continue;
    }
    const session = w.plannedSession as unknown as SessionPlan;
    const pushedId = String(9_100_000_000 + activityCounter);
    await db.workout.update({
      where: { id: w.id },
      data: {
        garminWorkoutId: pushedId,
        garminPushStatus: "synced",
        garminScheduledAt: new Date(w.date.getTime() - 5 * 3600 * 1000),
      },
    });
    const activityId = String(21_000_000_000 + activityCounter++);
    const isStrength = w.type.startsWith("strength");
    const hour = isStrength ? 18 : (typesByDay.get(iso(w.date)) ?? []).some((t) => t.startsWith("strength")) ? 7 : 18;
    const startLocal = localStamp(w.date, hour, rng.int(0, 45));
    const common = {
      userId,
      activityId,
      startTimeLocal: startLocal,
      localDate: w.date,
      startTimeGMT: new Date(`${startLocal.replace(" ", "T")}.000Z`),
      workoutId: pushedId,
      raw: { synthetic: true },
      detailFetchedAt: new Date(w.date.getTime() + 20 * 3600 * 1000),
    };
    if (isStrength) {
      const durationSec = Math.round((session.durationMin ?? 55) * 60 * (0.95 + rng.next() * 0.15));
      await db.garminActivity.create({
        data: {
          ...common,
          activityName: "Krafttraining",
          category: "strength",
          garminType: "strength_training",
          durationSec,
          averageHr: rng.int(104, 118),
          maxHr: rng.int(142, 158),
          calories: Math.round((durationSec / 60) * 6.5),
        },
      });
    } else {
      const run = runActivity(rng, session, dayIndexOf(w.date));
      await db.garminActivity.create({
        data: {
          ...common,
          activityName: QUALITY.has(w.type) ? "Intervalle" : w.type === "long_run" ? "Langer Lauf" : "Laufen",
          category: "run",
          garminType: "running",
          durationSec: run.durationSec,
          distanceM: run.distanceM,
          averageHr: run.averageHr,
          maxHr: run.maxHr,
          averagePaceSecPerKm: run.averagePaceSecPerKm,
          elevationGainM: run.elevationGainM,
          calories: run.calories,
          splits: run.splits as unknown as Prisma.InputJsonValue,
          hrZones: run.hrZones as unknown as Prisma.InputJsonValue,
        },
      });
    }
  }
  // One unplanned run on a rest day: the import turns it into a "free run".
  const freeRunDay = [...Array(14).keys()]
    .map((i) => addDays(today, -(i + 8)))
    .find((d) => (typesByDay.get(iso(d)) ?? []).length === 0);
  if (freeRunDay) {
    const run = runActivity(rng, { date: freeRunDay, type: "easy_run", durationMin: 32 } as SessionPlan, dayIndexOf(freeRunDay));
    const startLocal = localStamp(freeRunDay, 10, 15);
    await db.garminActivity.create({
      data: {
        userId,
        activityId: String(21_000_000_000 + activityCounter++),
        activityName: "Laufen",
        startTimeLocal: startLocal,
        localDate: freeRunDay,
        startTimeGMT: new Date(`${startLocal.replace(" ", "T")}.000Z`),
        category: "run",
        garminType: "running",
        durationSec: run.durationSec,
        distanceM: run.distanceM,
        averageHr: run.averageHr,
        maxHr: run.maxHr,
        averagePaceSecPerKm: run.averagePaceSecPerKm,
        elevationGainM: run.elevationGainM,
        calories: run.calories,
        splits: run.splits as unknown as Prisma.InputJsonValue,
        hrZones: run.hrZones as unknown as Prisma.InputJsonValue,
        raw: { synthetic: true },
        detailFetchedAt: freeRunDay,
      },
    });
  }
  // Before the plan: the athlete did not start from zero. Four weeks of base
  // running give the load model a chronic baseline, so the ACWR means
  // something from the first day of block 1 instead of sitting at the
  // inflated cold-start ratio (BASELINE_BUILDING) for two weeks. A separate
  // random stream keeps everything generated above unchanged.
  const preRng = createRng(RNG_SEED + 1);
  const preStart = addDays(start, -7 * PRE_PLAN_WEEKS);
  for (let week = 0; week < PRE_PLAN_WEEKS; week++) {
    for (const [weekday, minutes] of PRE_PLAN_RUNS) {
      const day = addDays(preStart, 7 * week + weekday);
      const run = runActivity(
        preRng,
        { date: day, type: weekday === 6 ? "long_run" : "easy_run", durationMin: minutes } as SessionPlan,
        0,
      );
      const startLocal = localStamp(day, 18, preRng.int(0, 45));
      await db.garminActivity.create({
        data: {
          userId,
          activityId: String(21_000_000_000 + activityCounter++),
          activityName: weekday === 6 ? "Langer Lauf" : "Laufen",
          startTimeLocal: startLocal,
          localDate: day,
          startTimeGMT: new Date(`${startLocal.replace(" ", "T")}.000Z`),
          category: "run",
          garminType: "running",
          durationSec: run.durationSec,
          distanceM: run.distanceM,
          averageHr: run.averageHr,
          maxHr: run.maxHr,
          averagePaceSecPerKm: run.averagePaceSecPerKm,
          elevationGainM: run.elevationGainM,
          calories: run.calories,
          splits: run.splits as unknown as Prisma.InputJsonValue,
          hrZones: run.hrZones as unknown as Prisma.InputJsonValue,
          raw: { synthetic: true },
          detailFetchedAt: new Date(day.getTime() + 20 * 3600 * 1000),
        },
      });
    }
  }
  const imported = await autoImportFromStore(userId, { from: preStart, to: addDays(today, -1) }, { today });
  if (imported.errors.length > 0) console.warn("[seed] import errors:", imported.errors);
  console.log(
    `[seed] activities: ${activityCounter}, imported ${imported.imported.length}, raw ${imported.rawOnly.length}, skipped sessions ${skipped}`,
  );
  // The pre-plan runs were rated afterwards, like any session the athlete
  // confirms; the free run inside the plan stays unrated (auto-import only).
  const prePlanRuns = await db.workout.findMany({ where: { userId, date: { lt: start } } });
  for (const w of prePlanRuns) {
    const minutes = w.durationActualMin ?? 0;
    await db.workout.update({ where: { id: w.id }, data: { rpe: minutes >= 60 ? 6 : preRng.int(4, 5) } });
  }

  // ── What the athlete confirmed afterwards (RPE, sets, shin) ──────────────
  // The two most recent sessions stay unrated, as they would in real life.
  const completed = await db.workout.findMany({ where: { userId, status: "completed" }, orderBy: { date: "asc" } });
  const toRate = completed.slice(0, Math.max(0, completed.length - 2));
  for (const w of toRate) {
    const session = w.plannedSession as unknown as SessionPlan & { unplanned?: boolean };
    if (session.unplanned) continue;
    const executed = w.executedSession as unknown as ExecutedSession;
    if (executed.type === "strength") {
      const exercises = strengthSets(rng, session);
      await db.workout.update({
        where: { id: w.id },
        data: {
          rpe: sessionRpe(rng, w.type),
          executedSession: { ...executed, exercises } as unknown as Prisma.InputJsonValue,
        },
      });
      const snap = await resolveWeekInBlockSnapshot(userId, w.date);
      const rows = buildExerciseLogRows({
        userId,
        workoutId: w.id,
        slot: w.type,
        date: w.date,
        weekInBlock: snap.weekInBlock,
        isDeload: snap.isDeload,
        exercises,
      });
      await replaceExerciseLogsForWorkout(userId, w.id, rows);
    } else {
      await db.workout.update({
        where: { id: w.id },
        data: {
          rpe: sessionRpe(rng, w.type),
          executedSession: {
            ...executed,
            shinPainNrs: rng.chance(0.85) ? 0 : 1,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }
  }

  // ── Readiness, load and knee status per day ─────────────────────────────
  // The same engine functions /api/sessions/today uses (via
  // buildModulationContext), but anchored on each historical day: the DB
  // helpers behind that context window their queries from the real "now",
  // which is right for today and wrong for a day eleven weeks ago.
  // dailyLoadAu is the day's actual training load (the today route caches it
  // before the session, so it stores 0 there).
  const sensorRows = await db.dailySensorData.findMany({ where: { userId }, orderBy: { date: "asc" } });
  const allWorkouts = await db.workout.findMany({
    where: { userId },
    select: { date: true, status: true, rpe: true, durationActualMin: true, plannedSession: true, executedSession: true },
  });
  const allLoads = dailyLoadsFrom(allWorkouts.filter((w) => w.status === "completed"));
  let therapyPhase: TherapyPhase = "SPORT_SPECIFIC"; // the invented athlete has no injury history
  for (const row of sensorRows) {
    const d = row.date;
    const recent = sensorRows.filter((r) => r.date.getTime() > d.getTime() - 30 * DAY && r.date.getTime() <= d.getTime());
    const morning = (row.userMorning ?? null) as UserMorningInputs | null;
    const readiness = computeReadiness(
      {
        date: d,
        garmin: (row.garmin as unknown as DailySensorInputs["garmin"]) ?? undefined,
        userMorning: morning ?? undefined,
      },
      computeBaselines(rowsToSensorInputs(recent)),
    );
    const loadsUntil = allLoads.filter((l) => l.date.getTime() <= d.getTime());
    const dayLoad = loadsUntil.filter((l) => l.date.getTime() === d.getTime()).reduce((a, l) => a + l.load, 0);
    const load = buildLoadOutput(loadsUntil, dayLoad, d);
    const limitations = computeKneeStatus(
      { morning: morning ?? { subjectiveRecovery: 8, morningStiffness: 1, stairsScore: 1 } },
      rowsToKneeLogs(recent),
      therapyPhase,
      null,
      allWorkouts
        .filter((w) => w.date.getTime() <= d.getTime() && w.date.getTime() > d.getTime() - 21 * DAY)
        .map((w) => ({ date: w.date, status: w.status })),
      d,
    );
    therapyPhase = limitations.therapyPhase;
    await db.dailySensorData.update({
      where: { id: row.id },
      data: {
        readinessScore: readiness.score,
        readinessBand: readiness.band,
        readinessComponents: readiness.components as unknown as Prisma.InputJsonValue,
        loadMetrics: {
          dailyLoadAu: load.dailyLoadAu,
          acute7d: load.acute7d,
          chronic28d: load.chronic28d,
          acwrRolling: load.acwrRolling,
          acwrEwma: load.acwrEwma,
          band: load.band,
        },
        ...(morning ? { kneeScore: limitations.kneeScoreToday } : {}),
        therapyPhase: limitations.therapyPhase,
        computedAt: d,
      },
    });
  }

  // ── Block reviews for the finished blocks ────────────────────────────────
  for (const blockNumber of [1, 2] as const) {
    const phase = macroPlan.phases[blockNumber - 1];
    const from = phase.startDate;
    const to = phase.plannedEndDate;
    // The figures come from the same function the review page calls
    // (GET /api/coach/block-review), so the stored summary quotes exactly
    // what the page shows next to it.
    const reviewPhase = await findReviewPhase(userId, phaseIds[blockNumber]);
    if (!reviewPhase) throw new Error(`[seed] phase of block ${blockNumber} not found`);
    const { reviewInput } = await computeBlockReview(userId, reviewPhase);
    const sessions = await db.workout.findMany({ where: { userId, date: { gte: from, lt: to } } });
    const plannedOnly = sessions.filter(
      (s) => s.type !== "mobility" && !(s.plannedSession as { unplanned?: boolean }).unplanned,
    );
    const done = plannedOnly.filter((s) => s.status === "completed").length;
    const review = SEED_BLOCK_REVIEWS[blockNumber];
    const missed = reviewInput.missedSessionsCount;
    const stats = {
      adherence: Math.round((100 * done) / Math.max(1, done + missed)),
      readiness: reviewInput.averageReadiness,
      acwr: reviewInput.averageACWR.toFixed(2).replace(".", ","),
      missed,
      missedSentence:
        missed === 0
          ? "Keine geplante Einheit fiel aus."
          : missed === 1
            ? "Eine geplante Einheit fiel aus."
            : `${missed} geplante Einheiten fielen aus.`,
    };
    const row = await db.blockReview.create({
      data: {
        performanceMarkerResult: {
          test: review.testName,
          target: { vdot: phase.vdotTarget },
          achieved: { vdot: review.achievedVdot, time: review.achievedTime },
        },
        actualTID: reviewInput.actualTID,
        averageACWR: reviewInput.averageACWR,
        averageReadiness: reviewInput.averageReadiness,
        kneeScoreTrend: reviewInput.kneeScoreTrend,
        missedSessionsCount: missed,
        decision: "PROCEED",
        decisionRationale: review.rationale,
        aiSummary: fillTemplate(review.aiSummary, stats),
        createdAt: to,
      },
    });
    await db.phase.update({
      where: { id: phaseIds[blockNumber] },
      data: {
        blockReviewId: row.id,
        performanceMarker: { targetVdot: phase.vdotTarget, achievedVdot: review.achievedVdot },
      },
    });
  }
  // At the block-2 review the athlete checked the 1RM estimates again, so the
  // review page does not flag them as stale.
  await db.userSettings.update({
    where: { userId },
    data: { exerciseMaxUpdatedAt: macroPlan.phases[1].plannedEndDate },
  });

  // ── Shin check-ins, notifications, coach conversations ───────────────────
  for (let d = start; d.getTime() < today.getTime(); d = addDays(d, 7)) {
    await db.shinReport.create({ data: { userId, date: d, painNrs: rng.chance(0.8) ? 0 : 1, source: "today_card" } });
  }
  for (const n of SEED_NOTIFICATIONS) {
    const createdAt = addDays(today, -n.daysAgo);
    await db.notification.create({
      data: {
        userId,
        type: n.type,
        title: n.title,
        message: n.message,
        severity: n.severity,
        read: n.read,
        readAt: n.read ? createdAt : null,
        actionUrl: n.actionUrl,
        createdAt,
      },
    });
  }
  for (const c of SEED_CONVERSATIONS) {
    const at = new Date(addDays(today, -c.daysAgo).getTime() + 19 * 3600 * 1000);
    await db.aIConversation.create({
      data: {
        userId,
        type: "free_chat",
        messages: c.messages,
        modelUsed: "claude-opus-4-7",
        tokensInput: 5200 + 900 * c.messages.length,
        tokensOutput: 180 * c.messages.length,
        costUsd: 0.04 + 0.01 * c.messages.length,
        createdAt: at,
        updatedAt: at,
      },
    });
  }

  // ── Nutrition plan (templates + the real integrity cascade) ──────────────
  const mealPlan = await db.mealPlan.create({
    data: {
      userId,
      name: "Block 3 Standard",
      proteinTarget: 165,
      deficitKcal: 400,
      calibrationStatus: "calibrated",
      calibratedAt: addDays(today, -20),
    },
  });
  for (const dayType of ["strength_run", "threshold", "long_run", "rest"] as DayType[]) {
    const t = templateDayPlan(dayType);
    await db.dayPlan.create({
      data: {
        mealPlanId: mealPlan.id,
        dayType,
        tdeeEstimate: t.tdeeEstimate,
        calorieTarget: t.calorieTarget,
        proteinG: t.proteinG,
        carbsG: t.carbsG,
        fatG: t.fatG,
        slots: t.slots as unknown as Prisma.InputJsonValue,
      },
    });
  }
  const integrity = await ensureNutritionIntegrity(mealPlan.id);
  if (!integrity.ok) console.warn("[seed] nutrition cascade:", integrity.errors);

  // ── Cached body weight (7-day mean, as the morning input maintains it) ───
  const lastWeek = weights.filter((w) => w.date.getTime() > today.getTime() - 7 * DAY);
  if (lastWeek.length > 0) {
    const mean = lastWeek.reduce((a, w) => a + w.kg, 0) / lastWeek.length;
    await db.userSettings.update({
      where: { userId },
      data: { currentWeightKg: Math.round(mean * 10) / 10, currentWeightUpdatedAt: today },
    });
  }

  console.log(`[seed] done — log in locally with the password behind AUTH_PASSWORD_HASH (owner: ${email}).`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
