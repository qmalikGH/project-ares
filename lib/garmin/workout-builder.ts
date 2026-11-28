// Garmin Workout Builder (Sprint v0.9) — pure mapper SessionPlan → Garmin
// Connect's structured-workout JSON format. No I/O, no lib calls. The shape
// matches Garmin Connect's REST contract (verified against
// node_modules/garmin-connect's RunningTemplate + community docs).
//
// Architectural rules:
//   - Rest days and mobility are NEVER pushed (return null). Strength goes as a
//     plain timed block (Sprint 3.1), the 3-km test with a distance step (3.3).
//   - HR target is required for any other pushable session — the runner steers
//     by HR on the watch and pace stays orientierend
//   - Builder is fully testable; the I/O wrapper lives in workout-sync.ts

import type { SessionPlan } from "@/lib/coach-engine/types";
import { exerciseDisplayName } from "@/lib/coach-engine/exercise-label";

// ============================================
// Garmin enum constants (Garmin Connect REST API contract)
// ============================================
//
// stepTypeId / Key:  1=warmup, 2=cooldown, 3=interval, 4=recovery, 5=rest, 6=repeat
// conditionTypeId / Key:  1=lap.button, 2=time, 3=distance, 4=heart.rate, 5=open
// workoutTargetTypeId / Key:  1=no.target, 4=heart.rate.zone, 6=pace.zone

const SPORT_RUNNING = { sportTypeId: 1, sportTypeKey: "running" as const };
/** Sprint 3.1. Verified against the live API: Garmin accepts a strength workout
 *  with a single open time step. We do NOT emit per-exercise steps — the watch
 *  would then demand a tap between every set, and the athlete's own data shows
 *  the passive rep/weight detection is unusable anyway (9 "sets" for a 110-min
 *  session, zero weights). The point of pushing strength is only the id link, so
 *  the session recognises itself on the way back. */
const SPORT_STRENGTH = { sportTypeId: 5, sportTypeKey: "strength_training" as const };

type GarminSportType = typeof SPORT_RUNNING | typeof SPORT_STRENGTH;

const STEP_TYPE = {
  warmup: { stepTypeId: 1, stepTypeKey: "warmup" as const },
  cooldown: { stepTypeId: 2, stepTypeKey: "cooldown" as const },
  interval: { stepTypeId: 3, stepTypeKey: "interval" as const },
  recovery: { stepTypeId: 4, stepTypeKey: "recovery" as const },
  rest: { stepTypeId: 5, stepTypeKey: "rest" as const },
  repeat: { stepTypeId: 6, stepTypeKey: "repeat" as const },
} as const;

const COND_TYPE = {
  time: { conditionTypeId: 2, conditionTypeKey: "time" as const },
  distance: { conditionTypeId: 3, conditionTypeKey: "distance" as const },
  open: { conditionTypeId: 5, conditionTypeKey: "open" as const },
  iterations: { conditionTypeId: 7, conditionTypeKey: "iterations" as const },
} as const;

const TARGET_TYPE = {
  noTarget: { workoutTargetTypeId: 1, workoutTargetTypeKey: "no.target" as const },
  heartRate: { workoutTargetTypeId: 4, workoutTargetTypeKey: "heart.rate.zone" as const },
  pace: { workoutTargetTypeId: 6, workoutTargetTypeKey: "pace.zone" as const },
} as const;

// ============================================
// Output types — minimal mirror of Garmin's IWorkoutDetail
// ============================================
//
// Loose typing on purpose: the upstream lib's IWorkoutDetail contains many
// server-populated null-only fields (workoutId, createdDate, author, etc.)
// which we don't need to set on POST.

export interface GarminStructuredWorkout {
  workoutName: string;
  description?: string;
  estimatedDurationInSecs: number;
  sportType: GarminSportType;
  workoutSegments: GarminWorkoutSegment[];
}

export interface GarminWorkoutSegment {
  segmentOrder: number;
  sportType: GarminSportType;
  workoutSteps: GarminWorkoutStep[];
}

export type GarminWorkoutStep = ExecutableStep | RepeatGroupStep;

export interface ExecutableStep {
  type: "ExecutableStepDTO";
  stepId: number | null;
  stepOrder: number;
  childStepId: number | null;
  description: string | null;
  stepType: { stepTypeId: number; stepTypeKey: string };
  endCondition: { conditionTypeId: number; conditionTypeKey: string };
  endConditionValue: number | null;
  preferredEndConditionUnit?: { unitKey: string } | null;
  targetType: { workoutTargetTypeId: number; workoutTargetTypeKey: string };
  targetValueOne: number | null;
  targetValueTwo: number | null;
  zoneNumber: number | null;
}

export interface RepeatGroupStep {
  type: "RepeatGroupDTO";
  stepId: number | null;
  stepOrder: number;
  childStepId: number | null;
  description: string | null;
  stepType: { stepTypeId: number; stepTypeKey: string };
  numberOfIterations: number;
  endCondition: { conditionTypeId: number; conditionTypeKey: string };
  workoutSteps: ExecutableStep[];
}

// ============================================
// Pushability gate
// ============================================

// Sprint 3.1: strength_a/b/c left this set. They are pushed as a plain
// timed workout so the resulting activity carries our workoutId.
// Sprint 3.3 (B5): time_trial_5k left too — the 3-km test goes to the watch as
// warm-up, strides and a distance step.
const NON_PUSHABLE_TYPES = new Set([
  "rest",
  "active_recovery",
  "cross_training",
  "mobility",
]);

export function isPushableSessionType(type: string): boolean {
  return !NON_PUSHABLE_TYPES.has(type);
}

// ============================================
// Pace conversion — "5:00" mm:ss/km → m/s
// ============================================

/**
 * Convert pace string (mm:ss per km) to m/s.
 * Returns 0 for invalid input — caller should guard.
 */
export function paceStringToMeterPerSec(pace: string): number {
  const m = pace.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  const min = Number.parseInt(m[1], 10);
  const sec = Number.parseInt(m[2], 10);
  const secPerKm = min * 60 + sec;
  if (secPerKm <= 0) return 0;
  return 1000 / secPerKm;
}

// ============================================
// Builder
// ============================================

export interface VdotPaceLookup {
  E: { from: string; to: string };
  M: string;
  T: string;
  I: string;
  R: string;
}

/**
 * Build a Garmin structured workout from a SessionPlan.
 * Returns null when the session type is not pushable, or when no HR target
 * is set (we always push HR-First for the watch).
 */
export function buildGarminWorkout(
  session: SessionPlan,
  paces: VdotPaceLookup,
): GarminStructuredWorkout | null {
  // A malformed plannedSession must skip, not throw: this runs inside the
  // nightly push loop, and one bad row should not take the whole cron with it.
  if (typeof session?.type !== "string") return null;
  if (!isPushableSessionType(session.type)) return null;

  // Strength first: these carry no hrTarget, and the guard below would drop
  // them before the switch ever ran.
  if (session.type.startsWith("strength")) {
    return buildStrengthSession(session);
  }
  // Sprint 3.3 (B5): all-out by design — no HR target to steer by.
  if (session.type === "time_trial_5k") {
    return buildTimeTrial(session);
  }

  if (!session.hrTarget) return null;

  switch (session.type) {
    case "easy_run":
      return buildEasyRun(session);
    case "threshold_run":
      return buildThresholdRun(session, paces.T);
    case "tempo_run":
      return buildTempoRun(session, paces.M);
    case "long_run":
      return buildLongRun(session);
    case "vo2max_intervals":
      return buildVO2maxIntervals(session, paces.I);
    case "calibration_run":
      return buildCalibrationRun(session);
    default:
      return null;
  }
}

// ============================================
// Step constructors (HR-zoned with Garmin's target schema)
// ============================================

function timeStep(args: {
  stepOrder: number;
  type: keyof typeof STEP_TYPE;
  durationSec: number;
  hrLow?: number;
  hrHigh?: number;
  description?: string;
}): ExecutableStep {
  const hasHr = typeof args.hrLow === "number" && typeof args.hrHigh === "number";
  return {
    type: "ExecutableStepDTO",
    stepId: null,
    stepOrder: args.stepOrder,
    childStepId: null,
    description: args.description ?? null,
    stepType: STEP_TYPE[args.type],
    endCondition: COND_TYPE.time,
    endConditionValue: args.durationSec,
    preferredEndConditionUnit: null,
    targetType: hasHr ? TARGET_TYPE.heartRate : TARGET_TYPE.noTarget,
    targetValueOne: hasHr ? args.hrLow! : null,
    targetValueTwo: hasHr ? args.hrHigh! : null,
    zoneNumber: null,
  };
}

/** Sprint 3.3 (B5): a step that ends after a distance (metres), no target. */
function distanceStep(args: {
  stepOrder: number;
  type: keyof typeof STEP_TYPE;
  distanceM: number;
  description?: string;
}): ExecutableStep {
  return {
    type: "ExecutableStepDTO",
    stepId: null,
    stepOrder: args.stepOrder,
    childStepId: null,
    description: args.description ?? null,
    stepType: STEP_TYPE[args.type],
    endCondition: COND_TYPE.distance,
    endConditionValue: args.distanceM,
    preferredEndConditionUnit: { unitKey: "kilometer" },
    targetType: TARGET_TYPE.noTarget,
    targetValueOne: null,
    targetValueTwo: null,
    zoneNumber: null,
  };
}

/**
 * Sprint 3.3 (B3): the activation block is not part of the run any more. Name
 * it on the watch so it is not forgotten — "vorher", because it happens before
 * the watch starts.
 */
function withActivation(description: string, session: SessionPlan): string {
  return session.activationMin ? `${description} · vorher ${session.activationMin} min Aktivierung` : description;
}

function repeatGroup(args: {
  stepOrder: number;
  iterations: number;
  steps: ExecutableStep[];
  description?: string;
}): RepeatGroupStep {
  return {
    type: "RepeatGroupDTO",
    stepId: null,
    stepOrder: args.stepOrder,
    childStepId: null,
    description: args.description ?? null,
    stepType: STEP_TYPE.repeat,
    numberOfIterations: args.iterations,
    endCondition: COND_TYPE.iterations,
    workoutSteps: args.steps,
  };
}

function wrap(
  name: string,
  description: string,
  totalSec: number,
  steps: GarminWorkoutStep[],
  sport: GarminSportType = SPORT_RUNNING,
): GarminStructuredWorkout {
  return {
    workoutName: name,
    description,
    estimatedDurationInSecs: totalSec,
    sportType: sport,
    workoutSegments: [
      {
        segmentOrder: 1,
        sportType: sport,
        workoutSteps: steps,
      },
    ],
  };
}

/**
 * Sprint 3.4 (#28, coach 28.11.): the names this builder gives workouts —
 * always with the volume ("Easy Run 26min", "Threshold 2×10min",
 * "Long Run 46min", "VO2max 5×3min", "3-km-Test", "Kraft A"). An activity
 * started from such a workout carries the name, often with Garmin's location
 * prefix ("Berlin - Easy Run 26min"). Garmin's own daily suggestions are
 * named without volume ("Base", "Threshold"). Used by the export to tell the
 * two apart when a workout id is no longer known (replaced before
 * previousGarminWorkoutIds existed). Keep in step with the names below —
 * tests/garmin/workout-builder.test.ts builds every type and checks them.
 */
const OUR_WORKOUT_NAME =
  /^(?:.+ - )?(?:(?:Easy Run|Long Run|Tempo|Threshold|Calibration Run|VO2max) \d+(?:[.,]\d+)?(?:×\d+(?:[.,]\d+)?)?min|\d+(?:[.,]\d+)?-km-Test|Kraft [ABC])$/;

export function isOurWorkoutName(activityName: string | null | undefined): boolean {
  return typeof activityName === "string" && OUR_WORKOUT_NAME.test(activityName.trim());
}

const STRENGTH_LABEL: Record<string, string> = {
  strength_a: "Kraft A",
  strength_b: "Kraft B",
  strength_c: "Kraft C",
};

/**
 * A strength session as one open timed block — Sprint 3.1.
 *
 * Deliberately NOT a step-per-exercise workout. Garmin's schema can express
 * that, but it would demand a tap between every set, and the athlete's own
 * watch data shows the passive detection it would replace is unusable anyway:
 * a 110-minute session produced nine "sets", four of them UNKNOWN, none with a
 * weight. The sets are attested afterwards in /confirm with a single tap.
 *
 * What this push actually buys is the workoutId on the resulting activity, so
 * the session recognises itself on the way back and completes on its own.
 *
 * The prescribed exercises go into the description, which the watch displays —
 * the plan becomes readable on the wrist without opening the app.
 */
function buildStrengthSession(session: SessionPlan): GarminStructuredWorkout {
  const totalSec = Math.max(600, (session.durationMin ?? 60) * 60);
  const name = STRENGTH_LABEL[session.type] ?? "Kraft";

  const lines = (session.exercises ?? [])
    .filter((ex) => !ex.isWarmup)
    .map((ex) => {
      const load = typeof ex.loadAbs === "number" && ex.loadAbs > 0 ? " @ " + ex.loadAbs + "kg" : "";
      return exerciseDisplayName(ex) + " " + ex.sets + "x" + ex.reps + load;
    });
  // Garmin truncates long descriptions on the device; work sets only.
  const description = lines.length > 0 ? lines.join(" | ").slice(0, 1024) : "Krafteinheit";

  return wrap(
    name,
    description,
    totalSec,
    [timeStep({ stepOrder: 1, type: "interval", durationSec: totalSec, description })],
    SPORT_STRENGTH,
  );
}

// ============================================
// Per-session-type builders
// ============================================

function buildEasyRun(session: SessionPlan): GarminStructuredWorkout {
  const totalSec = (session.durationMin ?? 30) * 60;
  const wuSec = 300;
  const cdSec = 300;
  const steadySec = Math.max(60, totalSec - wuSec - cdSec);
  const hr = session.hrTarget!;

  return wrap(
    `Easy Run ${session.durationMin}min`,
    `HR ${hr.from}-${hr.to} bpm · ${session.durationMin}min total`,
    wuSec + steadySec + cdSec,
    [
      timeStep({
        stepOrder: 1,
        type: "warmup",
        durationSec: wuSec,
        description: "Warmup easy",
      }),
      timeStep({
        stepOrder: 2,
        type: "interval",
        durationSec: steadySec,
        hrLow: hr.from,
        hrHigh: hr.to,
        description: "Steady easy aerobic",
      }),
      timeStep({
        stepOrder: 3,
        type: "cooldown",
        durationSec: cdSec,
        description: "Cooldown",
      }),
    ],
  );
}

/**
 * Sprint 2.2 — build a Garmin workout from the session's `structure` (the
 * SAME interval segments the app tile renders): warmup + repeat(work@HR +
 * recovery jog) × repeats + cooldown. This is the "one truth" path — the watch
 * gets exactly what the app shows, not a collapsed continuous block.
 *
 * Falls back to a single steady HR-targeted block when no structure is present
 * (honest steady run) — used as the threshold legacy fallback only.
 */
function buildStructuredRun(
  session: SessionPlan,
  paceLabel: string,
  name: string,
): GarminStructuredWorkout {
  const hr = session.hrTarget!;
  const s = session.structure;

  // Fallback: no structure → one steady block (honest "Dauerlauf").
  if (!s || !s.workIntervals || s.workIntervals.length === 0) {
    const totalSec = (session.durationMin ?? 50) * 60;
    const wuSec = 600;
    const cdSec = 600;
    const steadySec = Math.max(60, totalSec - wuSec - cdSec);
    return wrap(name, `Steady · HR ${hr.from}-${hr.to} bpm · ~${paceLabel}/km`, wuSec + steadySec + cdSec, [
      timeStep({ stepOrder: 1, type: "warmup", durationSec: wuSec, description: "Warmup easy" }),
      timeStep({ stepOrder: 2, type: "interval", durationSec: steadySec, hrLow: hr.from, hrHigh: hr.to, description: `Steady @ HR ${hr.from}-${hr.to}` }),
      timeStep({ stepOrder: 3, type: "cooldown", durationSec: cdSec, description: "Cooldown easy" }),
    ]);
  }

  const steps: GarminWorkoutStep[] = [];
  let order = 1;
  let totalSec = 0;

  if (s.warmupMin && s.warmupMin > 0) {
    const wuSec = s.warmupMin * 60;
    steps.push(timeStep({ stepOrder: order++, type: "warmup", durationSec: wuSec, description: `${s.warmupMin}min easy warmup` }));
    totalSec += wuSec;
  }

  for (const iv of s.workIntervals) {
    const workSec = (iv.durationMin ?? 0) * 60;
    const restSec = (iv.restMin ?? 0) * 60;
    const childSteps: ExecutableStep[] = [
      timeStep({
        stepOrder: 1,
        type: "interval",
        durationSec: workSec,
        hrLow: hr.from,
        hrHigh: hr.to,
        description: `Work @ HR ${hr.from}-${hr.to} (~${paceLabel}/km)`,
      }),
    ];
    if (restSec > 0) {
      childSteps.push(timeStep({ stepOrder: 2, type: "recovery", durationSec: restSec, description: "Easy jog recovery" }));
    }
    steps.push(
      repeatGroup({
        stepOrder: order++,
        iterations: iv.repeats,
        description: `${iv.repeats}× ${iv.durationMin}min @ ~${paceLabel}/km`,
        steps: childSteps,
      }),
    );
    totalSec += iv.repeats * (workSec + restSec);
  }

  if (s.cooldownMin && s.cooldownMin > 0) {
    const cdSec = s.cooldownMin * 60;
    steps.push(timeStep({ stepOrder: order++, type: "cooldown", durationSec: cdSec, description: `${s.cooldownMin}min cooldown easy` }));
    totalSec += cdSec;
  }

  return wrap(
    name,
    withActivation(`Threshold intervals · HR ${hr.from}-${hr.to} bpm · ~${paceLabel}/km`, session),
    totalSec,
    steps,
  );
}

function buildThresholdRun(
  session: SessionPlan,
  tPace: string,
): GarminStructuredWorkout {
  const iv = session.structure?.workIntervals?.[0];
  const name = iv
    ? `Threshold ${iv.repeats}×${iv.durationMin}min`
    : `Threshold ${session.durationMin}min`;
  return buildStructuredRun(session, tPace, name);
}

function buildTempoRun(
  session: SessionPlan,
  mPace: string,
): GarminStructuredWorkout {
  const totalSec = (session.durationMin ?? 40) * 60;
  const wuSec = 600;
  const cdSec = 300;
  const tempoSec = Math.max(60, totalSec - wuSec - cdSec);
  const hr = session.hrTarget!;

  return wrap(
    `Tempo ${session.durationMin}min`,
    `Marathon pace ~${mPace}/km · HR ${hr.from}-${hr.to} bpm`,
    wuSec + tempoSec + cdSec,
    [
      timeStep({
        stepOrder: 1,
        type: "warmup",
        durationSec: wuSec,
        description: "10min warmup easy",
      }),
      timeStep({
        stepOrder: 2,
        type: "interval",
        durationSec: tempoSec,
        hrLow: hr.from,
        hrHigh: hr.to,
        description: `Tempo ~${mPace}/km`,
      }),
      timeStep({
        stepOrder: 3,
        type: "cooldown",
        durationSec: cdSec,
        description: "5min cooldown",
      }),
    ],
  );
}

/**
 * Sprint 3.3 (B5) — the 3-km test: timed warm-up, the strides as a repeat
 * block, then a distance step for the test itself. The legacy Block-5 5k trial
 * carries no distance step and stays off the watch.
 */
function buildTimeTrial(session: SessionPlan): GarminStructuredWorkout | null {
  const s = session.structure;
  const test = s?.workIntervals?.find((iv) => typeof iv.distanceM === "number" && iv.distanceM > 0);
  if (!s || !test) return null;

  const steps: GarminWorkoutStep[] = [];
  let order = 1;
  let totalSec = 0;
  if (s.warmupMin && s.warmupMin > 0) {
    const wuSec = s.warmupMin * 60;
    steps.push(timeStep({ stepOrder: order++, type: "warmup", durationSec: wuSec, description: `${s.warmupMin}min easy warmup` }));
    totalSec += wuSec;
  }
  for (const iv of s.workIntervals ?? []) {
    if (iv === test) continue;
    const workSec = Math.round((iv.durationMin ?? 0) * 60);
    const restSec = Math.round((iv.restMin ?? 0) * 60);
    const childSteps: ExecutableStep[] = [
      timeStep({ stepOrder: 1, type: "interval", durationSec: workSec, description: `${workSec}s Steigerung` }),
    ];
    if (restSec > 0) {
      childSteps.push(timeStep({ stepOrder: 2, type: "recovery", durationSec: restSec, description: "locker traben" }));
    }
    steps.push(repeatGroup({ stepOrder: order++, iterations: iv.repeats, description: `${iv.repeats}× ${workSec}s Steigerung`, steps: childSteps }));
    totalSec += iv.repeats * (workSec + restSec);
  }
  const km = test.distanceM! / 1000;
  const pace = session.paceTarget?.from;
  steps.push(
    distanceStep({
      stepOrder: order++,
      type: "interval",
      distanceM: test.distanceM!,
      description: `${km} km all-out${pace ? ` (Richtwert ~${pace}/km)` : ""}`,
    }),
  );
  totalSec = (session.durationMin ?? Math.round(totalSec / 60)) * 60;

  return wrap(
    `${km}-km-Test`,
    withActivation(`${km} km all-out · danach austraben · Zeit in /confirm eintragen`, session),
    totalSec,
    steps,
  );
}

function buildLongRun(session: SessionPlan): GarminStructuredWorkout {
  const totalSec = (session.durationMin ?? 90) * 60;
  const hr = session.hrTarget!;

  return wrap(
    `Long Run ${session.durationMin}min`,
    withActivation(`Steady aerobic · HR ${hr.from}-${hr.to} bpm`, session),
    totalSec,
    [
      timeStep({
        stepOrder: 1,
        type: "interval",
        durationSec: totalSec,
        hrLow: hr.from,
        hrHigh: hr.to,
        description: "Long run aerobic",
      }),
    ],
  );
}

function buildVO2maxIntervals(
  session: SessionPlan,
  iPace: string,
): GarminStructuredWorkout {
  const reps = 5;
  const workSec = 180; // 3min
  const restSec = 120; // 2min
  const wuSec = 600;
  const cdSec = 600;
  const totalSec = wuSec + reps * (workSec + restSec) + cdSec;
  const hr = session.hrTarget!;

  return wrap(
    `VO2max ${reps}×${workSec / 60}min`,
    `${reps}× ${workSec / 60}min @ HR ${hr.from}-${hr.to} (~${iPace}/km) · ${restSec / 60}min recovery`,
    totalSec,
    [
      timeStep({
        stepOrder: 1,
        type: "warmup",
        durationSec: wuSec,
        description: "10min warmup",
      }),
      repeatGroup({
        stepOrder: 2,
        iterations: reps,
        description: `${reps}× hard + recovery`,
        steps: [
          timeStep({
            stepOrder: 1,
            type: "interval",
            durationSec: workSec,
            hrLow: hr.from,
            hrHigh: hr.to,
            description: `Hard @ ~${iPace}/km`,
          }),
          timeStep({
            stepOrder: 2,
            type: "recovery",
            durationSec: restSec,
            description: "Easy recovery",
          }),
        ],
      }),
      timeStep({
        stepOrder: 3,
        type: "cooldown",
        durationSec: cdSec,
        description: "10min cooldown",
      }),
    ],
  );
}

function buildCalibrationRun(session: SessionPlan): GarminStructuredWorkout {
  const totalSec = (session.durationMin ?? 30) * 60;
  const hr = session.hrTarget!;

  return wrap(
    `Calibration Run ${session.durationMin}min`,
    `App-controlled VDOT calibration · HR ${hr.from}-${hr.to} bpm`,
    totalSec,
    [
      timeStep({
        stepOrder: 1,
        type: "interval",
        durationSec: totalSec,
        hrLow: hr.from,
        hrHigh: hr.to,
        description: "Calibration easy",
      }),
    ],
  );
}
