import { db } from "@/lib/db/client";
import { userTodayDynamic } from "@/lib/date";
import { dayKey, getRecentSensorData } from "@/lib/db/queries/sensors";
import { getEffectiveVdot } from "@/lib/db/queries/settings";
import { ExecutedSessionSchema } from "@/lib/coach-engine/types";
import type { PhaseConfig, SessionPlan } from "@/lib/coach-engine/types";
import { DAY_TYPE_BY_WEEKDAY } from "@/lib/nutrition/day-type";
import { detectLayoff, layoffGaps } from "@/lib/coach-engine/comeback";
import { HR_CALIBRATION_WINDOW_DAYS, rollingRestingHr } from "@/lib/coach-engine/hr-calibration";
import { NON_TRAINING_TYPES } from "@/lib/coach-engine/prevention";
import { RECIPE_TEMPLATES } from "@/lib/nutrition/recipe-templates";
import { isRunType, isStrengthType } from "@/lib/db/queries/progress-helpers";
import { performedDateOf } from "@/lib/coach-engine/performed-date";
import { isOurWorkoutName } from "@/lib/garmin/workout-builder";
import { MISSING_DATA_ALERT_DAYS, watchDataGaps } from "@/lib/garmin/data-gaps";
import type {
  CoachingExport,
  PeriodizationSection,
  PerformanceMarkersSection,
  TrainingHistorySection,
  WellnessSection,
  CaloriesSection,
  CalorieDay,
  HealthSection,
  UpcomingSection,
  AthleteSection,
  NutritionSection,
  NutritionDayLog,
  TrainingSession,
  PlannedSessionData,
  ActualSessionData,
  WellnessDay,
  WellnessBaselines,
  PainEntry,
  UpcomingSession,
  ActivitiesSection,
  ActivityEntry,
  SyncSection,
  TrainingWeek,
} from "./types";
import { getDayType } from "@/lib/nutrition/day-type";
import { ensureNutritionIntegrity } from "@/lib/nutrition/ensure-integrity";
import { DEFICIT_KCAL } from "@/lib/nutrition/daily-adjustment";
import { TDEE_PLAUSIBILITY_FLOOR } from "@/lib/nutrition/constants";
import type { DailyAdjustment } from "@/lib/nutrition/types";

// ── Pure helpers ──────────────────────────────────────────────────────────

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ISO_DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function formatDateStr(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function formatDayOfWeek(date: Date): string {
  return DAY_NAMES[date.getUTCDay()];
}

function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayOfWeek = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayOfWeek);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function computeComplianceRate(completed: number, total: number): number {
  return total > 0 ? Math.round((completed / total) * 100) : 0;
}

function nullAvg(vals: (number | null | undefined)[]): number | null {
  const nums = vals.filter((v): v is number => v != null);
  if (nums.length < 7) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

// ── safeSection ───────────────────────────────────────────────────────────

export async function safeSection<T>(fn: () => Promise<T>, fallback: T): Promise<T>;
export async function safeSection<T>(fn: () => Promise<T>): Promise<T | null>;
export async function safeSection<T>(fn: () => Promise<T>, fallback?: T): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return fallback !== undefined ? fallback : null;
  }
}

// ── Section defaults ─────────────────────────────────────────────────────

// Sprint 3.4 (#28).
const ACTIVITY_EXPORT_DAYS = 28;
const SYNC_GAP_WINDOW_DAYS = 14;
const DEFAULT_ACTIVITIES: ActivitiesSection = { days: ACTIVITY_EXPORT_DAYS, items: [] };
const DEFAULT_SYNC: SyncSection = {
  lastSuccessfulSyncAt: null,
  lastSyncedDay: null,
  daysWithoutGarminData: [],
  missingDataStreak: 0,
  missingDataAlert: false,
  lastError: null,
};

const DEFAULT_TRAINING_HISTORY: TrainingHistorySection = {
  last28Days: { planned: 0, completed: 0, skipped: 0, missed: 0, complianceRate: 0 },
  sessions: [],
  volumeTrends: { weeklyRunKm: [], weeklyStrengthSets: [], weeklyPrevention: [] },
  weeks: [],
};

const DEFAULT_WELLNESS: WellnessSection = { days: [], baselines: null };

const DEFAULT_CALORIES: CaloriesSection = {
  days: [],
  averageByDayType: { strength_run: null, threshold: null, long_run: null, rest: null },
};

const DEFAULT_HEALTH: HealthSection = {
  therapyPhase: null,
  activeInjuries: [],
  painHistory: [],
  preventionExercises: [],
};

const DEFAULT_UPCOMING: UpcomingSection = { sessions: [] };

const DEFAULT_ATHLETE: AthleteSection = {
  weightKg: null,
  targetWeightKg: null,
  timezone: null,
  restDays: [],
  preferredLongRunDay: "Saturday",
  therapyPhase: null,
};

// ── Section builders ─────────────────────────────────────────────────────

async function buildPeriodization(userId: string, today: Date): Promise<PeriodizationSection> {
  const macro = await db.macrocycle.findFirst({
    where: { userId, status: "active" },
    include: {
      goal: true,
      phases: {
        include: { weeklyPlans: true },
        orderBy: { blockNumber: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!macro) throw new Error("No active macrocycle");

  const todayMs = dayKey(today).getTime();
  type MacroPhase = (typeof macro.phases)[number];
  const currentPhase = macro.phases.find(
    (p: MacroPhase) =>
      dayKey(p.startDate).getTime() <= todayMs && todayMs < dayKey(p.plannedEndDate).getTime(),
  );
  if (!currentPhase) throw new Error("No current phase for today");

  // Implement inline to preserve full WeeklyPlan type (findWeekPlanForDate returns constraint type only)
  type MacroWeeklyPlan = (typeof currentPhase.weeklyPlans)[number];
  const currentWeekPlan = currentPhase.weeklyPlans.find((w: MacroWeeklyPlan) => {
    const d = todayMs;
    return dayKey(w.startDate).getTime() <= d && d < dayKey(w.endDate).getTime();
  }) ?? null;
  if (!currentWeekPlan) throw new Error("No current week plan");

  const config = currentPhase.config as unknown as PhaseConfig;
  const goalTarget = macro.goal.targetValue as unknown as { time?: string };
  const firstWeekOfBlock = Math.min(
    ...currentPhase.weeklyPlans.map((w: MacroWeeklyPlan) => w.weekNumber),
  );

  return {
    macrocycle: {
      id: macro.id,
      startDate: formatDateStr(macro.startDate),
      endDate: formatDateStr(macro.endDate),
      totalWeeks: macro.totalWeeks,
      currentWeek: currentWeekPlan.weekNumber,
      trainingWeek: currentWeekPlan.weekNumber,
      calendarWeek: Math.floor((todayMs - dayKey(macro.startDate).getTime()) / (7 * 86400000)) + 1,
      goalRace: macro.goal.primaryType.replace("_time", ""),
      goalTime: goalTarget.time ?? null,
      status: macro.status,
    },
    block: {
      number: currentPhase.blockNumber,
      name: currentPhase.name,
      weekInBlock: currentWeekPlan.weekNumber - firstWeekOfBlock + 1,
      totalWeeksInBlock: currentPhase.durationWeeks,
    },
    currentProgression: {
      volumeProgression: config.volumeProgression,
      strengthMode: config.strengthMode,
      strengthRpeCap: config.strengthRpeCap,
      vdotTarget: config.vdotTarget,
    },
  };
}

/**
 * Sprint 2.4 — a calibration anchor older than this is flagged as stale. Eight
 * weeks is roughly where detraining makes an untouched VDOT or 1RM actively
 * misleading rather than merely old (science_doc 1.3).
 */
const STALENESS_WARN_DAYS = 56;

function ageInDays(from: Date | null | undefined, now: Date): number | null {
  if (!from) return null;
  return Math.floor((now.getTime() - from.getTime()) / 86400000);
}

async function buildPerformanceMarkers(userId: string): Promise<PerformanceMarkersSection> {
  const [vdot, settings] = await Promise.all([
    getEffectiveVdot(userId),
    db.userSettings.findUnique({
      where: { userId },
      select: {
        hrMax: true,
        hrRest: true,
        hrZonesSource: true,
        hrZonesUpdatedAt: true,
        exerciseMaxEstimates: true,
        vdotOverrideAt: true,
        exerciseMaxUpdatedAt: true,
      },
    }),
  ]);

  const hrMax = settings?.hrMax ?? null;
  const hrRest = settings?.hrRest ?? null;
  let zones = null;
  if (hrMax !== null && hrRest !== null) {
    const hrr = hrMax - hrRest;
    zones = {
      z1Ceiling: Math.round(hrRest + 0.75 * hrr),
      z2Ceiling: Math.round(hrRest + 0.87 * hrr),
    };
  }

  const now = new Date();
  const hrRestSource = settings ? await buildHrRestSource(userId, settings, now) : null;
  const vdotAgeDays = ageInDays(settings?.vdotOverrideAt, now);
  const oneRMAgeDays = ageInDays(settings?.exerciseMaxUpdatedAt, now);

  return {
    currentVDOT: vdot,
    hrMax,
    hrRest,
    hrRestSource,
    zones,
    oneRMEstimates: (settings?.exerciseMaxEstimates as Record<string, number> | null) ?? {},
    staleness: {
      vdotSetAt: settings?.vdotOverrideAt?.toISOString() ?? null,
      vdotAgeDays,
      vdotStale: vdotAgeDays !== null && vdotAgeDays > STALENESS_WARN_DAYS,
      oneRMSetAt: settings?.exerciseMaxUpdatedAt?.toISOString() ?? null,
      oneRMAgeDays,
      oneRMStale: oneRMAgeDays !== null && oneRMAgeDays > STALENESS_WARN_DAYS,
    },
  };
}

function mapPlannedSession(json: unknown): PlannedSessionData {
  const s = json as SessionPlan;
  return {
    durationMin: s.durationMin,
    activationMin: s.activationMin,
    targetHR: s.hrTarget ? { from: s.hrTarget.from, to: s.hrTarget.to } : undefined,
    targetPace: s.paceTarget ? { from: s.paceTarget.from, to: s.paceTarget.to } : undefined,
    // Sprint 2.3 #4: surface the run interval structure to the coach.
    structure: s.structure,
    exercises: s.exercises?.map((e) => ({
      name: e.name,
      sets: e.sets,
      reps: e.reps,
      loadPct: e.loadPct,
      loadKg: e.loadAbs,
      // Sprint v1.5 — Supersets in coaching-export so the AI coach + PWA
      // know which exercises pair up. HSR-lifts never have a group set.
      supersetGroup: e.supersetGroup ?? null,
      supersetOrder: e.supersetOrder ?? null,
      // Sprint 3.3b (#25 · 3): Deadlift top and back-off sets share a name.
      ...(e.isWarmup ? { isWarmup: true } : {}),
      ...(e.isBackoff ? { isBackoff: true } : {}),
    })),
  };
}

function mapExecutedSession(json: unknown, plannedDate?: Date): ActualSessionData | undefined {
  const parsed = ExecutedSessionSchema.safeParse(json);
  if (!parsed.success) return undefined;
  const exec = parsed.data;

  // Sprint 3.4 (#28, coach 28.11.): without these the coach cannot tell a
  // planned, an automatically recognised and a free run apart.
  // Sprint 3.4 (#28, D1): the day it was run, when a recording knows it.
  const performed = plannedDate ? performedDateOf(exec, plannedDate) : null;
  const provenance = {
    source: exec.source,
    ...(exec.autoMatch ? { autoMatch: exec.autoMatch } : {}),
    ...(performed && (exec.source === "garmin_auto" || exec.source === "garmin_import")
      ? { performedOn: formatDateStr(performed) }
      : {}),
  };

  if (exec.type === "run") {
    return {
      ...provenance,
      durationMin: exec.durationSec / 60,
      distanceKm: exec.distanceM != null ? exec.distanceM / 1000 : undefined,
      avgPaceSecPerKm: exec.averagePaceSecPerKm,
      avgHR: exec.averageHr,
      maxHR: exec.maxHr,
      elevationGainM: exec.elevationGainM,
      calories: exec.calories,
      splits: exec.splits.map((s) => ({
        splitNumber: s.splitNumber,
        distanceM: s.distanceM,
        paceSecPerKm: s.paceSecPerKm,
        avgHR: s.averageHr,
      })),
    };
  }

  // strength
  return {
    ...provenance,
    durationMin: exec.durationActualMin,
    exercises: exec.exercises.map((e) => ({
      name: e.name,
      skipped: e.skipped,
      sets: e.actualSets.map((s) => ({
        reps: s.reps,
        loadKg: s.loadKg,
        rpe: s.rpe,
        durationSec: s.durationSec,
      })),
    })),
    // Sprint v1.9: shin pain is the active-injury signal (legacy knee fallback).
    shinPainNrs: exec.shinPainNrs ?? exec.kneePainNrs,
  };
}

/**
 * Extract run distance in km from an executed session.
 * Stufe 1: Session-total distanceKm (when Garmin fetch succeeded).
 * Stufe 2: Aggregate from splits (Garmin-Fetch-Failure → manual fallback).
 */
function getRunDistanceKm(actual: ActualSessionData | undefined): number | null {
  if (!actual) return null;
  // Stufe 1: Session-Total
  if (actual.distanceKm) return actual.distanceKm;
  // Stufe 2: Splits aggregation fallback
  if (actual.splits?.length) {
    const totalM = actual.splits.reduce((sum, s) => sum + (s.distanceM || 0), 0);
    if (totalM > 0) return totalM / 1000;
  }
  return null;
}

/** Sprint 3.3 (C4): provenance of hrRest, the live RHR window included. */
async function buildHrRestSource(
  userId: string,
  settings: { hrZonesSource: string | null; hrZonesUpdatedAt: Date | null },
  now: Date,
): Promise<PerformanceMarkersSection["hrRestSource"]> {
  const windowStart = new Date(now);
  windowStart.setUTCDate(windowStart.getUTCDate() - HR_CALIBRATION_WINDOW_DAYS);
  const rows = await db.dailySensorData.findMany({
    where: { userId, date: { gte: windowStart } },
    select: { garmin: true },
  });
  const rhr = rows.map((r) => (r.garmin as { rhr?: number } | null)?.rhr);
  return {
    method: settings.hrZonesSource ?? "default",
    samples: rhr.filter((v) => typeof v === "number" && Number.isFinite(v)).length,
    windowStart: formatDateStr(windowStart),
    windowSufficient: rollingRestingHr(rhr) !== null,
    computedAt: settings.hrZonesUpdatedAt?.toISOString() ?? null,
  };
}

async function buildTrainingHistory(userId: string, today: Date): Promise<TrainingHistorySection> {
  const cutoff = new Date(today.getTime() - 28 * 86400000);
  // Sprint 3.3 (C2): history ends today. Without the upper bound every future
  // session of the plan was counted as "planned".
  const todayKey = dayKey(today);
  // Sprint 3.4 (#28, D1): plus sessions dated later this week that are
  // already done (identity within the plan week) — they would otherwise only
  // show up once their planned day has passed.
  const isoDowToday = todayKey.getUTCDay() || 7;
  const endOfWeek = new Date(todayKey.getTime() + (7 - isoDowToday) * 86400000);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const workouts: any[] = await db.workout.findMany({
    where: {
      userId,
      OR: [
        { date: { gte: cutoff, lte: todayKey } },
        { status: "completed", date: { gt: todayKey, lte: endOfWeek } },
      ],
    },
    orderBy: { date: "asc" },
  });

  // Sprint 3.3 (C2): sessions planned inside a layoff gap are not "missed" —
  // the same gaps the comeback ramp is built on.
  const completedDates = await db.workout.findMany({
    where: {
      userId,
      status: "completed",
      date: { gte: new Date(todayKey.getTime() - 180 * 86400000), lte: todayKey },
      NOT: { type: { in: [...NON_TRAINING_TYPES] } },
    },
    select: { date: true },
  });
  const dates = completedDates.map((w: { date: Date }) => w.date);
  // Sprint 3.3b (#25 · 1): only closed gaps. An open gap would swallow exactly
  // the unconfirmed sessions the rate has to count as missed.
  const gaps = layoffGaps(dates, todayKey).filter((g) => !g.open);
  const inGap = (d: Date) => gaps.some((g) => d >= g.from && d < g.to);
  const layoff = detectLayoff(dates, todayKey, null);
  let excludedInLayoff = 0;
  const sinceRestart = { completed: 0, skipped: 0, missed: 0 };

  let plannedCount = 0;
  let completedCount = 0;
  let skippedCount = 0;
  let missedCount = 0;

  const runVolByWeek = new Map<string, { planned: number; actual: number }>();
  // Sprint 3.4 (#28): planned vs done per week — runs and strength.
  const weekAgg = new Map<string, Omit<TrainingWeek, "week">>();
  const strengthByWeek = new Map<string, { totalSets: number; totalTonnageKg: number }>();

  // Sprint 3.3b (#25 · 5): the home routine per week from the plan, through
  // the end of the current week — Workout rows alone miss the days ahead and
  // any day that never got a row. A date counts once, from either source.
  const isoDow = todayKey.getUTCDay() || 7;
  const weekEnd = new Date(todayKey.getTime() + (7 - isoDow) * 86400000);
  const weekPlans = await db.weeklyPlan.findMany({
    where: {
      phase: { macrocycle: { userId, status: "active" } },
      startDate: { lte: weekEnd },
      endDate: { gte: cutoff },
    },
    select: { plannedSessions: true },
  });
  const preventionDates = new Map<string, boolean>();
  for (const wp of weekPlans) {
    if (!Array.isArray(wp.plannedSessions)) continue;
    for (const raw of wp.plannedSessions as unknown as SessionPlan[]) {
      if (raw?.type !== "mobility" || !raw.date) continue;
      const day = dayKey(new Date(raw.date));
      if (day >= cutoff && day <= weekEnd) preventionDates.set(formatDateStr(day), false);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sessions: TrainingSession[] = workouts.map((w: any) => {
    if (w.type === "mobility") {
      // Sprint 3.3 (A4): the home routine is counted on its own, never as a
      // training session in the compliance rate.
      const key = formatDateStr(w.date);
      preventionDates.set(key, (preventionDates.get(key) ?? false) || w.status === "completed");
    } else if (w.type !== "rest") {
      const done = w.status === "completed";
      const skipped = w.status === "skipped" || w.status === "skipped_illness";
      // Sprint 3.3b (#25 · 1): past and never confirmed = not done (#21, 5).
      const missed = !done && !skipped && w.date < todayKey;
      if (!done && inGap(w.date)) excludedInLayoff++;
      else if (done) completedCount++;
      else if (skipped) skippedCount++;
      else if (missed) missedCount++;
      else plannedCount++;
      if (layoff.restartWeekStart && w.date >= layoff.restartWeekStart && (done || !inGap(w.date))) {
        if (done) sinceRestart.completed++;
        else if (skipped) sinceRestart.skipped++;
        else if (missed) sinceRestart.missed++;
      }
    }

    const weekKey = isoWeekKey(w.date);
    const actual = w.executedSession ? mapExecutedSession(w.executedSession, w.date) : undefined;

    if (isRunType(w.type) || isStrengthType(w.type)) {
      const agg = weekAgg.get(weekKey) ?? {
        plannedRuns: 0, runsDone: 0, plannedRunMin: 0, runMinDone: 0, plannedStrength: 0, strengthDone: 0,
      };
      const plan = (w.plannedSession ?? {}) as SessionPlan & { unplanned?: boolean };
      const wasPlanned = plan.unplanned !== true;
      const done = w.status === "completed";
      if (isRunType(w.type)) {
        if (wasPlanned) {
          agg.plannedRuns++;
          agg.plannedRunMin += typeof plan.durationMin === "number" ? plan.durationMin : 0;
        }
        if (done) {
          agg.runsDone++;
          agg.runMinDone += typeof w.durationActualMin === "number" ? w.durationActualMin : 0;
        }
      } else {
        if (wasPlanned) agg.plannedStrength++;
        if (done) agg.strengthDone++;
      }
      weekAgg.set(weekKey, agg);
    }

    const runKm = getRunDistanceKm(actual);
    if (runKm) {
      const entry = runVolByWeek.get(weekKey) ?? { planned: 0, actual: 0 };
      entry.actual += runKm;
      runVolByWeek.set(weekKey, entry);
    }

    if (actual?.exercises) {
      let totalSets = 0;
      let totalTonnageKg = 0;
      for (const e of actual.exercises) {
        if (!e.skipped) {
          for (const s of e.sets) {
            totalSets++;
            if (s.loadKg != null) totalTonnageKg += s.loadKg * s.reps;
          }
        }
      }
      const entry = strengthByWeek.get(weekKey) ?? { totalSets: 0, totalTonnageKg: 0 };
      entry.totalSets += totalSets;
      entry.totalTonnageKg += totalTonnageKg;
      strengthByWeek.set(weekKey, entry);
    }

    return {
      date: formatDateStr(w.date),
      dayOfWeek: formatDayOfWeek(w.date),
      type: w.type,
      status: w.status,
      planned: mapPlannedSession(w.plannedSession),
      actual,
      rpe: w.rpe,
      notes: w.notes,
      periodizationLabel: (w.plannedSession as SessionPlan).periodizationLabel,
      modifications: (w.modulations as string[] | null) ?? [],
    };
  });

  // v1.3: Exclude future planned sessions from compliance denominator.
  // Sprint 3.3b (#25 · 1): past unconfirmed ones are in it.
  const total = completedCount + skippedCount + missedCount;

  const preventionByWeek = new Map<string, { done: number; planned: number }>();
  for (const [date, done] of preventionDates) {
    const key = isoWeekKey(new Date(`${date}T00:00:00.000Z`));
    const entry = preventionByWeek.get(key) ?? { done: 0, planned: 0 };
    entry.planned++;
    if (done) entry.done++;
    preventionByWeek.set(key, entry);
  }

  const weeklyRunKm = Array.from(runVolByWeek.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, v]) => ({ week, planned: v.planned, actual: Math.round(v.actual * 10) / 10 }));

  const weeklyStrengthSets = Array.from(strengthByWeek.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, v]) => ({
      week,
      totalSets: v.totalSets,
      totalTonnageKg: Math.round(v.totalTonnageKg),
    }));

  return {
    last28Days: {
      planned: plannedCount,
      completed: completedCount,
      skipped: skippedCount,
      missed: missedCount,
      complianceRate: computeComplianceRate(completedCount, total),
      excludedInLayoff,
      sinceRestart: layoff.restartWeekStart
        ? {
            restartWeekStart: formatDateStr(layoff.restartWeekStart),
            completed: sinceRestart.completed,
            skipped: sinceRestart.skipped,
            missed: sinceRestart.missed,
            rate: computeComplianceRate(
              sinceRestart.completed,
              sinceRestart.completed + sinceRestart.skipped + sinceRestart.missed,
            ),
          }
        : null,
    },
    sessions,
    weeks: Array.from(weekAgg.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([week, v]) => ({ week, ...v })),
    volumeTrends: {
      weeklyRunKm,
      weeklyStrengthSets,
      weeklyPrevention: Array.from(preventionByWeek.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([week, prevention]) => ({ week, prevention })),
    },
  };
}

async function buildWellness(userId: string): Promise<WellnessSection> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = await getRecentSensorData(userId, 28);

  const cutoff14 = dayKey(new Date());
  cutoff14.setUTCDate(cutoff14.getUTCDate() - 14);

  // Sprint v0.16 fix: rest of the codebase writes camelCase keys (see
  // app/api/cron/garmin-sync-daily). The v0.12.1 implementation read
  // snake_case which silently returned null for every field.
  type GarminBlob = {
    hrvStatus?: string;
    hrvRmssd?: number;
    sleepScore?: number;
    sleepDurationMin?: number;
    bodyBatteryMorning?: number;
    rhr?: number;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recentRows = rows.filter((r: any) => r.date.getTime() >= cutoff14.getTime());

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const days: WellnessDay[] = recentRows.map((r: any) => {
    const g = (r.garmin ?? {}) as GarminBlob;
    return {
      date: formatDateStr(r.date),
      restingHR: g.rhr ?? null,
      hrvRMSSD: g.hrvRmssd ?? null,
      hrvStatus: g.hrvStatus ?? null,
      sleepScore: g.sleepScore ?? null,
      sleepDurationMin: g.sleepDurationMin ?? null,
      bodyBatteryMorning: g.bodyBatteryMorning ?? null,
      bodyBatteryEnd: r.bodyBatteryEnd ?? null,
      averageStress: r.averageStress ?? null,
      readinessScore: r.readinessScore ?? null,
      readinessBand: r.readinessBand ?? null,
    };
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rhrVals = rows.map((r: any) => (r.garmin as GarminBlob | null)?.rhr);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hrvVals = rows.map((r: any) => (r.garmin as GarminBlob | null)?.hrvRmssd);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sleepVals = rows.map((r: any) => (r.garmin as GarminBlob | null)?.sleepScore);

  const baselines: WellnessBaselines | null =
    rows.length === 0
      ? null
      : {
          restingHR28dAvg: nullAvg(rhrVals),
          hrvRMSSD28dAvg: nullAvg(hrvVals),
          sleepScore28dAvg: nullAvg(sleepVals),
        };

  return { days, baselines };
}

async function buildHealth(userId: string, today: Date): Promise<HealthSection> {
  const cutoff = new Date(today.getTime() - 90 * 86400000);

  const [settings, latestSensor, activeGoal, painWorkouts] = await Promise.all([
    db.userSettings.findUnique({
      where: { userId },
      select: {
        therapyPhaseOverride: true,
        activeInjuries: true,
        preventionExercises: true,
      },
    }),
    db.dailySensorData.findFirst({
      where: { userId },
      orderBy: { date: "desc" },
      select: { therapyPhase: true },
    }),
    db.goal.findFirst({
      where: { userId, status: "active" },
      orderBy: { createdAt: "desc" },
      select: { constraints: true },
    }),
    db.workout.findMany({
      where: { userId, date: { gte: cutoff } },
      orderBy: { date: "asc" },
      select: { date: true, type: true, executedSession: true },
    }),
  ]);

  const therapyPhase =
    settings?.therapyPhaseOverride ?? latestSensor?.therapyPhase ?? null;

  // Sprint v0.16 Phase A1 added userSettings.activeInjuries — the AI coach
  // maintains it via /api/coaching-update. Falls back to Goal.constraints
  // for legacy data when UserSettings hasn't been populated yet.
  const settingsInjuries = (settings?.activeInjuries ?? []) as string[];
  const activeInjuries =
    settingsInjuries.length > 0
      ? settingsInjuries
      : (
          (activeGoal?.constraints as { type: string; severity: string }[] | null) ?? []
        )
          .filter((c) => c.severity === "active")
          .map((c) => c.type);

  const preventionExercises = (settings?.preventionExercises ?? []) as string[];

  const painHistory: PainEntry[] = [];
  for (const w of painWorkouts) {
    if (!w.executedSession) continue;
    const parsed = ExecutedSessionSchema.safeParse(w.executedSession);
    if (!parsed.success) continue;
    const exec = parsed.data as { shinPainNrs?: number; kneePainNrs?: number };
    // Sprint v1.9: shin pain (active injury) is primary; fall back to legacy
    // knee pain so old records still surface. Captured on runs AND strength.
    const painNRS = exec.shinPainNrs ?? exec.kneePainNrs;
    if (painNRS != null) {
      painHistory.push({
        date: formatDateStr(w.date),
        exercise: w.type,
        painNRS,
      });
    }
  }

  return { therapyPhase, activeInjuries, painHistory, preventionExercises };
}

// ── Calories (Sprint v0.16 Phase A2.5) ─────────────────────────────────────
// Day-type mapping lives in lib/nutrition/day-type.ts (single source of truth).

async function buildCalories(userId: string): Promise<CaloriesSection> {
  const cutoff14 = dayKey(new Date());
  cutoff14.setUTCDate(cutoff14.getUTCDate() - 14);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = await db.dailySensorData.findMany({
    where: { userId, date: { gte: cutoff14 } },
    orderBy: { date: "asc" },
    select: {
      date: true,
      totalKilocalories: true,
      activeKilocalories: true,
      bmrKilocalories: true,
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const days: CalorieDay[] = rows.map((r: any) => ({
    date: formatDateStr(r.date),
    totalKcal: r.totalKilocalories ?? null,
    activeKcal: r.activeKilocalories ?? null,
    bmrKcal: r.bmrKilocalories ?? null,
  }));

  const buckets = { strength_run: [] as number[], threshold: [] as number[], long_run: [] as number[], rest: [] as number[] };
  for (const r of rows) {
    if (r.totalKilocalories == null) continue;
    // Sprint v1.8 #4: exclude non-wear/corrupt days (e.g. 1534 kcal) so the
    // displayed averages aren't skewed — same floor the calibration uses.
    if (r.totalKilocalories <= TDEE_PLAUSIBILITY_FLOOR) continue;
    const dayType = DAY_TYPE_BY_WEEKDAY[(r.date as Date).getUTCDay()];
    buckets[dayType].push(r.totalKilocalories);
  }

  const avg = (vals: number[]): number | null =>
    vals.length === 0 ? null : Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);

  return {
    days,
    averageByDayType: {
      strength_run: avg(buckets.strength_run),
      threshold: avg(buckets.threshold),
      long_run: avg(buckets.long_run),
      rest: avg(buckets.rest),
    },
  };
}

async function buildUpcoming(userId: string, today: Date): Promise<UpcomingSection> {
  const todayMs = dayKey(today).getTime();
  const endMs = todayMs + 7 * 86400000;

  const macro = await db.macrocycle.findFirst({
    where: { userId, status: "active" },
    include: {
      phases: {
        include: { weeklyPlans: true },
        orderBy: { blockNumber: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!macro) return DEFAULT_UPCOMING;

  const sessions: UpcomingSession[] = [];

  for (const phase of macro.phases) {
    for (const weekPlan of phase.weeklyPlans) {
      if (!Array.isArray(weekPlan.plannedSessions)) continue;
      for (const raw of weekPlan.plannedSessions as unknown as SessionPlan[]) {
        if (!raw?.date) continue;
        const sessionMs = dayKey(new Date(raw.date)).getTime();
        if (sessionMs >= todayMs && sessionMs < endMs) {
          const sessionDate = new Date(raw.date);
          sessions.push({
            date: formatDateStr(sessionDate),
            dayOfWeek: formatDayOfWeek(sessionDate),
            type: raw.type,
            // Sprint 3.3b (#25 · 3/4): the same mapper as the history — the
            // old inline one dropped loadKg and activationMin.
            planned: mapPlannedSession(raw),
            periodizationLabel: raw.periodizationLabel,
          });
        }
      }
    }
  }

  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return { sessions };
}

async function buildAthlete(userId: string): Promise<AthleteSection> {
  const settings = await db.userSettings.findUnique({
    where: { userId },
    select: {
      currentWeightKg: true,
      targetWeightKg: true,
      forcedRestDays: true,
      preferredLongRunDay: true,
      timezone: true,
      therapyPhaseOverride: true,
      exerciseMaxEstimates: true,
    },
  });

  const isoDayName = (d: number) => ISO_DAY_NAMES[(d - 1) % 7] ?? `Day ${d}`;

  // ── v1.3: Weight trend from DailySensorData ──
  const weights28d = await db.dailySensorData.findMany({
    where: {
      userId,
      bodyWeightKg: { not: null },
      date: { gte: new Date(Date.now() - 28 * 86400000) },
    },
    orderBy: { date: "desc" },
    select: { bodyWeightKg: true, date: true },
  });

  let weightTrend: AthleteSection["weightTrend"] = undefined;
  if (weights28d.length > 0) {
    const now = Date.now();
    const last7 = weights28d.filter((w) => w.date.getTime() >= now - 7 * 86400000);
    const avg7 = last7.length > 0
      ? Math.round((last7.reduce((s, w) => s + w.bodyWeightKg!, 0) / last7.length) * 10) / 10
      : null;
    const avg28 = Math.round(
      (weights28d.reduce((s, w) => s + w.bodyWeightKg!, 0) / weights28d.length) * 10,
    ) / 10;

    // Weekly change: compare oldest vs newest 7d average
    let weeklyChangeKg: number | null = null;
    if (weights28d.length >= 7) {
      const oldest7 = weights28d.slice(-7);
      const oldAvg = oldest7.reduce((s, w) => s + w.bodyWeightKg!, 0) / oldest7.length;
      const newestDate = weights28d[0].date.getTime();
      const oldestDate = oldest7[oldest7.length - 1].date.getTime();
      const weeks = (newestDate - oldestDate) / (7 * 86400000);
      if (weeks > 0) {
        weeklyChangeKg = Math.round((((avg7 ?? avg28) - oldAvg) / weeks) * 10) / 10;
      }
    }

    weightTrend = { last7dAvg: avg7, last28dAvg: avg28, weeklyChangeKg };
  }

  // ── v1.3: Strength ratios (×BW) from 1RM estimates ──
  let strengthRatios: AthleteSection["strengthRatios"] = undefined;
  const currentWeight = settings?.currentWeightKg;
  if (currentWeight && settings?.exerciseMaxEstimates) {
    const estimates = settings.exerciseMaxEstimates as Record<string, number>;
    const targets: Record<string, number> = {
      // Sprint 3.3: conventional Deadlift replaced the hex bar.
      "Deadlift": 2.0,
      "Bench Press": 1.0,
      "Squat": 1.5,
    };
    strengthRatios = {};
    for (const [exercise, target] of Object.entries(targets)) {
      const current1RM = estimates[exercise];
      if (current1RM) {
        strengthRatios[exercise] = {
          current: Math.round((current1RM / currentWeight) * 100) / 100,
          target,
        };
      }
    }
    // Only include if at least one ratio was computed
    if (Object.keys(strengthRatios).length === 0) strengthRatios = undefined;
  }

  return {
    weightKg: settings?.currentWeightKg ?? null,
    targetWeightKg: settings?.targetWeightKg ?? null,
    timezone: settings?.timezone ?? null,
    restDays: (settings?.forcedRestDays ?? []).map(isoDayName),
    preferredLongRunDay: isoDayName(settings?.preferredLongRunDay ?? 6),
    therapyPhase: settings?.therapyPhaseOverride ?? null,
    weightTrend,
    strengthRatios,
  };
}

// ── Nutrition (Sprint v0.16 Phase B8) ─────────────────────────────────────

async function buildNutrition(userId: string, today: Date): Promise<NutritionSection> {
  const todayKey = dayKey(today);
  const dayType = getDayType(today);
  const cutoff7 = new Date(todayKey.getTime() - 7 * 86400000);

  const [plan, todayLog, recentLogs] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db.mealPlan.findFirst({
      where: { userId, status: "active" },
      include: { dayPlans: true },
    }) as Promise<any>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db.dailyNutritionLog.findUnique({
      where: { userId_date: { userId, date: todayKey } },
    }) as Promise<any>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db.dailyNutritionLog.findMany({
      where: { userId, date: { gte: cutoff7 } },
      orderBy: { date: "asc" },
    }) as Promise<any[]>,
  ]);

  let activePlan: NutritionSection["activePlan"] = null;
  let todayPlan: NutritionSection["todayPlan"] = null;
  let weeklyBudget: NutritionSection["weeklyBudget"] = null;

  if (plan) {
    activePlan = {
      name: plan.name,
      calibrationStatus: plan.calibrationStatus,
      calibratedAt: plan.calibratedAt ? plan.calibratedAt.toISOString() : null,
    };
    weeklyBudget = {
      planned: Math.round(plan.budgetPerDay * 7 * 100) / 100,
      perDay: plan.budgetPerDay,
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const todayDayPlan = (plan.dayPlans ?? []).find((d: any) => d.dayType === dayType);
    if (todayDayPlan) {
      todayPlan = {
        dayType,
        calorieTarget: todayDayPlan.calorieTarget,
        proteinG: todayDayPlan.proteinG,
        carbsG: todayDayPlan.carbsG,
        fatG: todayDayPlan.fatG,
        slots: todayDayPlan.slots,
        adjustment: (todayLog?.adjustment as unknown) ?? null,
      };
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const last7DaysLog: NutritionDayLog[] = recentLogs.map((l: any) => {
    const adj = l.adjustment as DailyAdjustment | null;
    const delta =
      l.garminTDEE != null && typeof l.calorieTarget === "number"
        ? l.calorieTarget - (l.garminTDEE - DEFICIT_KCAL)
        : null;
    return {
      date: l.date.toISOString().slice(0, 10),
      dayType: l.dayType,
      calorieTarget: l.calorieTarget,
      garminTDEE: l.garminTDEE ?? null,
      delta,
      adjustment: adj?.message ?? null,
      followed: l.followed,
      notes: l.notes ?? null,
    };
  });

  // v1.1: Load DayTypeConfigs + ComputedMealSlots from DB
  let dayTypeConfigs: NutritionSection["dayTypeConfigs"];
  let recipeTemplatesSummary: NutritionSection["recipeTemplates"];
  let computedPlans: NutritionSection["computedPlans"];

  if (plan) {
    // Ensure pre-v1.1 plans have DayTypeConfig + ComputedMealSlot rows.
    // No-op if rows already exist (count-query first, seed only when needed).
    await ensureNutritionIntegrity(plan.id);

    const [dbConfigs, dbSlots] = await Promise.all([
      db.dayTypeConfig.findMany({ where: { planId: plan.id } }),
      db.computedMealSlot.findMany({ where: { planId: plan.id } }),
    ]);

    if (dbConfigs.length > 0) {
      dayTypeConfigs = dbConfigs.map((c) => ({
        dayType: c.dayType,
        calorieTarget: c.calorieTarget,
        proteinG: c.proteinG,
        carbsG: c.carbsG,
        fatG: c.fatG,
        mainMealRecipeId: c.mainMealRecipeId,
        mainMealRatio: c.mainMealRatio,
        dinnerRecipeId: c.dinnerRecipeId,
        dinnerRatio: c.dinnerRatio,
        flexDessertEnabled: c.flexDessertEnabled,
      }));

      recipeTemplatesSummary = RECIPE_TEMPLATES.map((r) => ({ id: r.id, name: r.name }));
    }

    if (dbSlots.length > 0) {
      const byDayType: Record<string, typeof dbSlots> = {};
      for (const slot of dbSlots) {
        (byDayType[slot.dayType] ??= []).push(slot);
      }

      computedPlans = {};
      for (const [dt, slots] of Object.entries(byDayType)) {
        const slotsMap: Record<string, unknown> = {};
        let kcal = 0, protein = 0, carbs = 0, fat = 0, cost = 0;
        for (const s of slots) {
          slotsMap[s.slotName] = {
            recipeId: s.recipeId,
            recipeName: s.recipeName,
            items: s.items,
            totalKcal: s.totalKcal,
            totalProtein: s.totalProtein,
          };
          kcal += s.totalKcal;
          protein += s.totalProtein;
          carbs += s.totalCarbs;
          fat += s.totalFat;
          cost += s.totalCost;
        }
        computedPlans[dt] = {
          slots: slotsMap,
          totals: {
            kcal: Math.round(kcal),
            protein: Math.round(protein),
            carbs: Math.round(carbs),
            fat: Math.round(fat),
            cost: Math.round(cost * 100) / 100,
          },
        };
      }
    }

    // v1.1 fix: Prefer ComputedMealSlots + DayTypeConfig for todayPlan
    // (same data source as the UI's /api/nutrition/today route)
    if (computedPlans?.[dayType] && dayTypeConfigs) {
      const todayConfig = dayTypeConfigs.find((c) => c.dayType === dayType);
      if (todayConfig) {
        todayPlan = {
          dayType,
          calorieTarget: todayConfig.calorieTarget,
          proteinG: todayConfig.proteinG,
          carbsG: todayConfig.carbsG,
          fatG: todayConfig.fatG,
          slots: computedPlans[dayType].slots,
          adjustment: (todayLog?.adjustment as unknown) ?? null,
        };
      }
    }
  }

  return {
    activePlan,
    todayPlan,
    last7DaysLog,
    weeklyBudget,
    dayTypeConfigs,
    recipeTemplates: recipeTemplatesSummary,
    computedPlans,
  };
}

// ── Main export ──────────────────────────────────────────────────────────

// ── Garmin raw activities (Sprint 3.4, #28) ───────────────────────────────

function formatPace(secPerKm: number | null): string | null {
  if (secPerKm == null || secPerKm <= 0) return null;
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

async function buildActivities(userId: string, today: Date): Promise<ActivitiesSection> {
  const from = new Date(dayKey(today).getTime() - ACTIVITY_EXPORT_DAYS * 86400000);
  const rows = await db.garminActivity.findMany({
    where: { userId, localDate: { gte: from } },
    orderBy: [{ localDate: "asc" }, { startTimeLocal: "asc" }],
    select: {
      localDate: true,
      startTimeLocal: true,
      activityName: true,
      category: true,
      garminType: true,
      durationSec: true,
      distanceM: true,
      averagePaceSecPerKm: true,
      averageHr: true,
      workoutId: true,
      workout: { select: { date: true, type: true, status: true } },
    },
  });
  // Sprint 3.4 (#28, D2): "from a pushed workout" means one of OUR ids,
  // current or replaced. Garmin's own suggestions carry ids too.
  const ids = [...new Set(rows.map((a) => a.workoutId).filter((id): id is string => !!id))];
  const ours = new Set<string>();
  if (ids.length > 0) {
    const owners = await db.workout.findMany({
      where: { userId, OR: [{ garminWorkoutId: { in: ids } }, { previousGarminWorkoutIds: { hasSome: ids } }] },
      select: { garminWorkoutId: true, previousGarminWorkoutIds: true },
    });
    for (const o of owners) {
      if (o.garminWorkoutId) ours.add(o.garminWorkoutId);
      for (const id of o.previousGarminWorkoutIds ?? []) ours.add(id);
    }
  }
  // Coach, 28.11.: an id replaced before D2 is unknown although it was ours —
  // our names carry the volume, Garmin's suggestions do not.
  const pushedByUs = (a: { workoutId: string | null; activityName: string | null }) =>
    a.workoutId != null && (ours.has(a.workoutId) || isOurWorkoutName(a.activityName));
  const items: ActivityEntry[] = rows.map((a) => ({
    date: formatDateStr(a.localDate),
    activityName: a.activityName,
    startTimeLocal: a.startTimeLocal,
    category: a.category,
    garminType: a.garminType,
    durationMin: Math.round(a.durationSec / 60),
    distanceKm: a.distanceM != null ? Math.round(a.distanceM / 100) / 10 : null,
    pace: formatPace(a.averagePaceSecPerKm),
    averageHr: a.averageHr,
    fromPushedWorkout: pushedByUs(a),
    fromGarminSuggestion: a.workoutId != null && !pushedByUs(a),
    linkedSession: a.workout
      ? { date: formatDateStr(a.workout.date), type: a.workout.type, status: a.workout.status }
      : null,
  }));
  return { days: ACTIVITY_EXPORT_DAYS, items };
}

async function buildSync(userId: string, today: Date): Promise<SyncSection> {
  const todayKey = dayKey(today);
  const yesterday = new Date(todayKey.getTime() - 86400000);
  const from = new Date(todayKey.getTime() - SYNC_GAP_WINDOW_DAYS * 86400000);
  const [lastOk, lastOkDay, lastErr, rows] = await Promise.all([
    db.garminSyncLog.findFirst({
      where: { userId, status: { in: ["SUCCESS", "PARTIAL"] } },
      orderBy: { syncedAt: "desc" },
      select: { syncedAt: true },
    }),
    // Review fix (#28): the newest DAY, not the newest row — the sweep writes
    // after the daily sync, so by syncedAt the oldest sweep day came out on top.
    // Same order as /api/sensors/garmin-status.
    db.garminSyncLog.findFirst({
      where: { userId, status: { in: ["SUCCESS", "PARTIAL"] }, targetDate: { not: null } },
      orderBy: [{ targetDate: { sort: "desc", nulls: "last" } }, { syncedAt: "desc" }],
      select: { targetDate: true },
    }),
    db.garminSyncLog.findFirst({
      where: { userId, OR: [{ status: "FAILURE" }, { errorMessage: { not: null } }] },
      orderBy: { syncedAt: "desc" },
      select: { syncedAt: true, errorType: true, errorMessage: true },
    }),
    db.dailySensorData.findMany({
      where: { userId, date: { gte: from, lte: yesterday } },
      select: { date: true, garmin: true },
    }),
  ]);
  const gaps = watchDataGaps(rows, yesterday, SYNC_GAP_WINDOW_DAYS);
  return {
    lastSuccessfulSyncAt: lastOk?.syncedAt.toISOString() ?? null,
    lastSyncedDay: lastOkDay?.targetDate ? formatDateStr(lastOkDay.targetDate) : null,
    daysWithoutGarminData: gaps.missing,
    missingDataStreak: gaps.streak,
    missingDataAlert: gaps.streak >= MISSING_DATA_ALERT_DAYS,
    // Coach, 28.11.: only an error after the last good sync is news — an
    // August failure next to a sync from this morning just misleads.
    lastError:
      lastErr && (!lastOk || lastErr.syncedAt.getTime() > lastOk.syncedAt.getTime())
        ? {
            at: lastErr.syncedAt.toISOString(),
            type: lastErr.errorType,
            message: lastErr.errorMessage ? lastErr.errorMessage.slice(0, 300) : null,
          }
        : null,
  };
}

export async function buildCoachingExport(userId: string): Promise<CoachingExport> {
  const today = await userTodayDynamic();

  const [
    periodization, performanceMarkers, trainingHistory, wellness, calories, health, upcoming, athlete, nutrition,
    activities, sync,
  ] =
    await Promise.all([
      safeSection(() => buildPeriodization(userId, today)),
      safeSection(() => buildPerformanceMarkers(userId)),
      safeSection(() => buildTrainingHistory(userId, today), DEFAULT_TRAINING_HISTORY),
      safeSection(() => buildWellness(userId), DEFAULT_WELLNESS),
      safeSection(() => buildCalories(userId), DEFAULT_CALORIES),
      safeSection(() => buildHealth(userId, today), DEFAULT_HEALTH),
      safeSection(() => buildUpcoming(userId, today), DEFAULT_UPCOMING),
      safeSection(() => buildAthlete(userId), DEFAULT_ATHLETE),
      safeSection(() => buildNutrition(userId, today)),
      safeSection(() => buildActivities(userId, today), DEFAULT_ACTIVITIES),
      safeSection(() => buildSync(userId, today), DEFAULT_SYNC),
    ]);

  return {
    exportedAt: new Date().toISOString(),
    periodization,
    performanceMarkers,
    trainingHistory,
    wellness,
    calories,
    health,
    upcoming,
    athlete,
    nutrition,
    activities,
    sync,
  };
}
