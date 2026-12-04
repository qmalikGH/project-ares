// Pure generators for the synthetic dev athlete. Every number here is invented:
// nothing is derived from a real person's data (CLAUDE.md: no personal health
// data in commits or fixtures). The values only need to be plausible enough for
// the engine and the UI to have something realistic to work with.
import type { ActivityHrZones, SplitDetail } from "@/lib/garmin/activities";
import type { GarminDailySnapshot } from "@/lib/garmin/sync";
import type { Exercise, SessionPlan, StrengthExecutedExercise, UserMorningInputs } from "@/lib/coach-engine/types";
import { clamp, type Rng } from "./random";

export const SEED_ATHLETE = {
  name: "Demo Athlete",
  hrMax: 190,
  hrRest: 50,
  /** 5 km race time at the start of the cycle, and the goal. */
  current5k: "23:40",
  target5k: "21:45",
  startWeightKg: 81.0,
  weeklyWeightLossKg: 0.2,
  targetWeightKg: 77.0,
  /** Training maxes (kg) the plan's %-loads refer to. */
  trainingMaxes: {
    Deadlift: 140,
    "Hex Bar Deadlift": 150,
    "Romanian Deadlift": 120,
    "Back Squat": 110,
    "Bench Press": 85,
    "DB Bench Press": 34,
    "DB Shoulder Press": 24,
    "DB Row": 36,
    "Step-ups": 40,
    "Farmer's Carry": 40,
    "Barbell Row": 75,
    "Hip Thrust": 100,
  } as Record<string, number>,
  /** Fixed working loads for accessories without a %-prescription. */
  accessoryLoads: {
    "Face Pulls": 20,
    "Lateral Raises": 8,
    "Goblet Squat": 26,
    "Seated Cable Row": 55,
    "Lat Pulldown": 60,
    "Cable Triceps Pushdown": 25,
    "Walking Lunge": 16,
    "Bulgarian Split Squat": 14,
  } as Record<string, number>,
  /** Bodyweight movements: logged without external load. */
  bodyweight: [
    "Box Jumps",
    "Chin-ups",
    "Pull-ups",
    "Nordic Curls",
    "Pallof Press",
    "Wall Sit",
    "Short Foot",
    "Copenhagen Plank",
  ],
} as const;

/** Karvonen-style zone floors for the invented max / resting heart rate. */
export const SEED_ZONE_FLOORS = { z1: 95, z2: 114, z3: 133, z4: 152, z5: 171 } as const;

// ─── Daily wellness ─────────────────────────────────────────────────────────

export interface DayWellness {
  snapshot: GarminDailySnapshot;
  morning: UserMorningInputs | null;
  bodyWeightKg: number | null;
}

/**
 * One day of watch data. `yesterdayLoad` (0 = rest, 1 = easy, 2 = hard) lowers
 * HRV and body battery the morning after; `dayIndex` drives slow trends.
 */
export function dailyWellness(rng: Rng, dayIndex: number, yesterdayLoad: 0 | 1 | 2): DayWellness {
  const fitness = Math.min(dayIndex / 84, 1); // 12 weeks of slow adaptation
  const strain = yesterdayLoad === 2 ? 1 : yesterdayLoad === 1 ? 0.4 : 0;

  const hrv = Math.round(clamp(rng.normal(60 + 4 * fitness - 6 * strain, 5), 38, 85));
  const rhr = Math.round(clamp(rng.normal(52 - 2 * fitness + 2 * strain, 1.5), 44, 62));
  const sleepScore = Math.round(clamp(rng.normal(79 - 4 * strain, 7), 48, 96));
  const sleepDurationMin = Math.round(clamp(rng.normal(445, 35), 330, 540));
  const bodyBatteryMorning = Math.round(clamp(rng.normal(74 - 12 * strain, 9), 30, 100));
  const bmr = Math.round(rng.normal(1790, 12));
  const active = Math.round(clamp(rng.normal(450 + 420 * strain + 200 * (yesterdayLoad > 0 ? 1 : 0), 90), 150, 1400));

  const snapshot: GarminDailySnapshot = {
    hrvStatus: hrv < 48 ? "UNBALANCED" : "BALANCED",
    hrvRmssd: hrv,
    sleepScore,
    sleepDurationMin,
    bodyBatteryMorning,
    rhr,
    totalKilocalories: bmr + active,
    activeKilocalories: active,
    bmrKilocalories: bmr,
    bodyBatteryEnd: Math.round(clamp(rng.normal(28, 8), 5, 60)),
    averageStress: Math.round(clamp(rng.normal(27 + 6 * strain, 5), 12, 55)),
  };

  // The athlete skips the morning check-in about one day in five.
  const morning: UserMorningInputs | null = rng.chance(0.8)
    ? {
        subjectiveRecovery: Math.round(clamp(rng.normal(7.4 - 1.2 * strain, 0.9), 3, 10)),
        morningStiffness: Math.round(clamp(rng.normal(2 + strain, 0.8), 1, 6)),
        stairsScore: Math.round(clamp(rng.normal(1.4, 0.5), 1, 4)),
      }
    : null;

  const trend = SEED_ATHLETE.startWeightKg - (SEED_ATHLETE.weeklyWeightLossKg / 7) * dayIndex;
  const bodyWeightKg = rng.chance(0.75) ? Math.round(rng.normal(trend, 0.35) * 10) / 10 : null;

  return { snapshot, morning, bodyWeightKg };
}

// ─── Runs ───────────────────────────────────────────────────────────────────

export function paceToSec(pace: string): number {
  const [m, s] = pace.split(":").map(Number);
  return m * 60 + s;
}

export interface RunActivityData {
  durationSec: number;
  distanceM: number;
  averagePaceSecPerKm: number;
  averageHr: number;
  maxHr: number;
  elevationGainM: number;
  calories: number;
  splits: SplitDetail[];
  hrZones: ActivityHrZones;
}

const QUALITY_TYPES = new Set(["threshold_run", "vo2max_intervals", "time_trial_5k", "calibration_run"]);

/**
 * A recorded run for a planned session: duration close to plan, pace near the
 * middle of the target range (a little faster as the weeks go by), heart rate
 * inside the session's target band.
 */
export function runActivity(rng: Rng, session: SessionPlan, dayIndex: number): RunActivityData {
  const plannedMin = session.durationMin && session.durationMin > 0 ? session.durationMin : 35;
  const durationSec = Math.round(plannedMin * 60 * clamp(rng.normal(1.02, 0.04), 0.9, 1.15));

  const quality = QUALITY_TYPES.has(session.type);
  const target = session.paceTarget
    ? (paceToSec(session.paceTarget.from) + paceToSec(session.paceTarget.to)) / 2
    : 370;
  // Quality sessions include warm-up and cool-down jogging, so the session
  // average sits well above the work pace.
  const sessionPace = quality ? target * 1.12 : target;
  const fitnessGain = 1 - 0.015 * Math.min(dayIndex / 84, 1);
  const pace = Math.round(sessionPace * fitnessGain * clamp(rng.normal(1, 0.015), 0.95, 1.05));

  const hrBand = session.hrTarget ?? { from: 134, to: 155 };
  const averageHr = Math.round(
    quality ? clamp(rng.normal(hrBand.from - 2, 3), 140, 178) : clamp(rng.normal((hrBand.from + hrBand.to) / 2, 3), 125, 165),
  );
  const maxHr = Math.min(SEED_ATHLETE.hrMax, averageHr + rng.int(quality ? 14 : 8, quality ? 22 : 14));
  const distanceM = Math.round((durationSec / pace) * 1000);

  const splits: SplitDetail[] = [];
  let remaining = distanceM;
  let n = 1;
  while (remaining > 50) {
    const d = Math.min(1000, remaining);
    const splitPace = Math.round(pace * clamp(rng.normal(1, quality ? 0.06 : 0.02), 0.85, 1.15));
    splits.push({
      splitNumber: n,
      distanceM: d,
      durationSec: Math.round((splitPace * d) / 1000),
      paceSecPerKm: splitPace,
      averageHr: Math.round(clamp(averageHr + rng.normal(n * 0.4, 2), 110, SEED_ATHLETE.hrMax)),
      maxHr: null,
    });
    remaining -= d;
    n++;
  }

  // Time in Garmin's five zones: easy runs live in Z2/Z3, quality in Z4/Z5.
  const share = quality ? [0.08, 0.22, 0.2, 0.38, 0.12] : [0.06, 0.52, 0.38, 0.04, 0];
  const zoneSec = share.map((s) => Math.round(durationSec * s));
  const hrZones: ActivityHrZones = {
    zone1Sec: zoneSec[0],
    zone2Sec: zoneSec[1],
    zone3Sec: zoneSec[2],
    zone4Sec: zoneSec[3],
    zone5Sec: zoneSec[4],
    zoneFloors: { ...SEED_ZONE_FLOORS },
  };

  return {
    durationSec,
    distanceM,
    averagePaceSecPerKm: pace,
    averageHr,
    maxHr,
    elevationGainM: rng.int(8, 60),
    calories: Math.round((durationSec / 60) * (quality ? 13.5 : 11.5)),
    splits,
    hrZones,
  };
}

// ─── Strength ───────────────────────────────────────────────────────────────

function roundToPlate(kg: number): number {
  return Math.round(kg / 2.5) * 2.5;
}

function repsOf(reps: Exercise["reps"]): number {
  if (typeof reps === "number") return reps;
  const m = String(reps).match(/\d+/);
  return m ? Number(m[0]) : 8;
}

function loadFor(ex: Exercise): number | null {
  if ((SEED_ATHLETE.bodyweight as readonly string[]).includes(ex.name)) return null;
  if (typeof ex.loadAbs === "number") return ex.loadAbs;
  const tm = SEED_ATHLETE.trainingMaxes[ex.name];
  if (typeof ex.loadPct === "number" && tm) return roundToPlate((ex.loadPct / 100) * tm);
  const fixed = SEED_ATHLETE.accessoryLoads[ex.name];
  if (fixed) return fixed;
  if (typeof ex.loadPct === "number") return roundToPlate((ex.loadPct / 100) * 60);
  return null;
}

/**
 * The sets the athlete logged for a planned strength session: every set as
 * prescribed, RPE close to the cap, the occasional accessory skipped.
 */
export function strengthSets(rng: Rng, session: SessionPlan): StrengthExecutedExercise[] {
  const exercises = session.exercises ?? [];
  return exercises.map((ex) => {
    const reps = repsOf(ex.reps);
    const load = loadFor(ex);
    const skipped = !ex.isWarmup && ex.progressionMode === "rep_rpe" && rng.chance(0.06);
    const rpeCap = ex.rpeCap ?? 8;
    const actualSets = skipped
      ? []
      : Array.from({ length: ex.sets }, (_, i) => ({
          reps: ex.isWarmup ? reps : Math.max(1, reps - (i === ex.sets - 1 && rng.chance(0.15) ? 1 : 0)),
          loadKg: load,
          rpe: ex.isWarmup ? null : Math.round(clamp(rng.normal(rpeCap - 1 + i * 0.4, 0.5), 5, 10)),
          durationSec: ex.tempo === "iso" ? 45 : null,
        }));
    return {
      name: ex.name,
      plannedSets: ex.sets,
      plannedReps: ex.reps,
      plannedLoadPct: ex.loadPct ?? null,
      actualSets,
      skipped,
    };
  });
}

/** Session RPE the athlete reports afterwards. */
export function sessionRpe(rng: Rng, type: string): number {
  const base = QUALITY_TYPES.has(type) ? 7.5 : type === "long_run" ? 6 : type.startsWith("strength") ? 7 : 4;
  return Math.round(clamp(rng.normal(base, 0.8), 2, 10));
}
