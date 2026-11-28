// Types for /api/coaching-export — adapted to actual Prisma schema.
// Nullable / optional fields reflect what may or may not be in DB.

export interface CoachingExport {
  exportedAt: string;
  periodization: PeriodizationSection | null;
  performanceMarkers: PerformanceMarkersSection | null;
  trainingHistory: TrainingHistorySection;
  wellness: WellnessSection;
  calories: CaloriesSection;
  health: HealthSection;
  upcoming: UpcomingSection;
  athlete: AthleteSection;
  nutrition: NutritionSection | null;
  /** Sprint 3.4 (#28): every Garmin activity of the last 28 days, linked or not. */
  activities: ActivitiesSection;
  /** Sprint 3.4 (#28): is data arriving from the watch at all? */
  sync: SyncSection;
}

// ── Garmin raw activities + sync health (Sprint 3.4, #28) ──────────────────

export interface ActivityEntry {
  date: string;
  /** Sprint 3.4 (coach 28.11.): Garmin's activity name, e.g. "Berlin - Easy Run 26min". */
  activityName: string | null;
  startTimeLocal: string;
  /** "run" | "strength" | "other" */
  category: string;
  garminType: string | null;
  durationMin: number;
  distanceKm: number | null;
  /** "m:ss" per km, null without distance. */
  pace: string | null;
  averageHr: number | null;
  /**
   * True when the activity was started from a workout WE pushed to the watch:
   * its id is or was one of ours (D2), or — for ids replaced before D2
   * existed — its name follows our scheme ("Easy Run 26min", "Kraft A").
   */
  fromPushedWorkout: boolean;
  /**
   * Sprint 3.4: started from one of Garmin's own daily suggestions — a
   * workout id that is not ours and a name without volume ("Base",
   * "Threshold"). How often the athlete follows the watch instead of the plan.
   */
  fromGarminSuggestion: boolean;
  /** The session this activity completed, or null (raw only). */
  linkedSession: { date: string; type: string; status: string } | null;
}

export interface ActivitiesSection {
  days: number;
  items: ActivityEntry[];
}

export interface SyncSection {
  /** syncedAt of the newest SUCCESS/PARTIAL log row. */
  lastSuccessfulSyncAt: string | null;
  /** The day that row synced (GarminSyncLog.targetDate). */
  lastSyncedDay: string | null;
  /** Days in the last 14 without resting HR and sleep score from the watch. */
  daysWithoutGarminData: string[];
  /** Consecutive days up to yesterday without watch data. */
  missingDataStreak: number;
  /** Sprint 3.4 (C5): true from three days in a row without watch data. */
  missingDataAlert: boolean;
  lastError: { at: string; type: string | null; message: string | null } | null;
}

// ── Nutrition (Sprint v0.16 Phase B8) ──────────────────────────────────────

export interface NutritionDayLog {
  date: string;
  dayType: string;
  calorieTarget: number;
  garminTDEE: number | null;
  delta: number | null;
  adjustment: string | null;
  followed: boolean;
  notes: string | null;
}

export interface NutritionSection {
  activePlan: {
    name: string;
    calibrationStatus: string;
    calibratedAt: string | null;
  } | null;
  todayPlan: {
    dayType: string;
    calorieTarget: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    slots: unknown;
    adjustment: unknown | null;
  } | null;
  last7DaysLog: NutritionDayLog[];
  weeklyBudget: {
    planned: number;
    perDay: number;
  } | null;
  // v1.1: DB-backed config + computed slot data
  dayTypeConfigs?: Array<{
    dayType: string;
    calorieTarget: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    mainMealRecipeId: string;
    mainMealRatio: number;
    dinnerRecipeId: string;
    dinnerRatio: number;
    flexDessertEnabled: boolean;
  }>;
  recipeTemplates?: Array<{ id: string; name: string }>;
  computedPlans?: Record<string, {
    slots: Record<string, unknown>;
    totals: { kcal: number; protein: number; carbs: number; fat: number; cost: number };
  }>;
}

// ── Calories (Sprint v0.16 Phase A2.5) ─────────────────────────────────────

export interface CalorieDay {
  date: string;
  totalKcal: number | null;
  activeKcal: number | null;
  bmrKcal: number | null;
}

export interface CaloriesByDayType {
  strength_run: number | null;
  threshold: number | null;
  long_run: number | null;
  rest: number | null;
}

export interface CaloriesSection {
  days: CalorieDay[];
  averageByDayType: CaloriesByDayType;
}

// ── Periodization ──────────────────────────────────────────────────────────

export interface PeriodizationSection {
  macrocycle: {
    id: string;
    startDate: string;
    endDate: string;
    totalWeeks: number;
    /** Same as trainingWeek; kept for consumers that predate Sprint 3.3. */
    currentWeek: number;
    /**
     * Sprint 3.3 (C3): WeeklyPlan.weekNumber — the training week, renumbered
     * by block resets and restarts. NOT the weeks since startDate.
     */
    trainingWeek: number;
    /** Sprint 3.3 (C3): calendar weeks since the macrocycle's startDate (1-based). */
    calendarWeek: number;
    goalRace: string;
    goalTime: string | null;
    status: string;
  };
  block: {
    number: number;
    name: string;
    weekInBlock: number;
    totalWeeksInBlock: number;
  };
  currentProgression: {
    volumeProgression: string;
    strengthMode: string;
    strengthRpeCap: number;
    vdotTarget: number;
  };
}

// ── Performance Markers ────────────────────────────────────────────────────

export interface HRZones {
  z1Ceiling: number;
  z2Ceiling: number;
}

export interface PerformanceMarkersSection {
  currentVDOT: number;
  hrMax: number | null;
  hrRest: number | null;
  /**
   * Sprint 3.3 (C4): where hrRest comes from — the RHR gate in the plan
   * (resting HR > hrRest + 5 → threshold floor) is not traceable without it.
   * "method" is UserSettings.hrZonesSource ("default" when never set).
   * "samples"/"windowStart" are the live 28-day RHR window; when it has fewer
   * than 7 usable values the recalibration keeps the old hrRest
   * ("windowSufficient" false). "computedAt" is the last CHANGE of hrRest.
   */
  hrRestSource: {
    method: string;
    samples: number;
    windowStart: string;
    windowSufficient: boolean;
    computedAt: string | null;
  } | null;
  zones: HRZones | null;
  oneRMEstimates: Record<string, number>;
  /**
   * Sprint 2.4 — how old the anchors these numbers come from actually are.
   * `vdotOverrideAt` and `exerciseMaxUpdatedAt` were columns nothing read, so
   * a VDOT pinned months ago kept dictating paces with nothing to show for it.
   * `stale` flips at STALENESS_WARN_DAYS so the coach can say so out loud.
   */
  staleness: {
    vdotSetAt: string | null;
    vdotAgeDays: number | null;
    vdotStale: boolean;
    oneRMSetAt: string | null;
    oneRMAgeDays: number | null;
    oneRMStale: boolean;
  };
}

// ── Training History ───────────────────────────────────────────────────────

export interface PlannedExercise {
  name: string;
  sets: number;
  reps: number | string;
  loadPct?: number;
  loadKg?: number;
  /** Sprint v1.5 — Superset group label (e.g. "A1", "B2"). Same label across
   *  two exercises = they alternate as antagonist pair. HSR-lifts never set. */
  supersetGroup?: string | null;
  supersetOrder?: number | null;
  /** Sprint 3.3b (#25 · 3): warm-up / activation sets. */
  isWarmup?: boolean;
  /** Sprint 3.3b (#25 · 3): back-off sets after the top sets of the same lift. */
  isBackoff?: boolean;
}

/** Sprint 2.3 #4 — run interval structure (warmup + N×M work + cooldown), so
 *  the coach sees the real session shape, not just a duration. From
 *  SessionPlan.structure (populated for threshold/vo2max by the generator). */
export interface PlannedSessionStructure {
  warmupMin?: number;
  workIntervals?: {
    repeats: number;
    durationMin?: number;
    distanceM?: number;
    paceTarget?: { from: string; to: string };
    restMin?: number;
  }[];
  cooldownMin?: number;
}

export interface PlannedSessionData {
  /** Running time only — for threshold exactly Σ structure (Sprint 3.3, B3). */
  durationMin?: number;
  /** Sprint 3.3 (B3): the pre-run activation, separate from the running time. */
  activationMin?: number;
  targetHR?: { from: number; to: number };
  targetPace?: { from: string; to: string };
  structure?: PlannedSessionStructure;
  exercises?: PlannedExercise[];
}

export interface ActualSet {
  reps: number;
  loadKg: number | null;
  rpe: number | null;
  durationSec: number | null;
}

export interface ActualExercise {
  name: string;
  skipped: boolean;
  sets: ActualSet[];
}

export interface SplitData {
  splitNumber: number;
  distanceM: number;
  paceSecPerKm: number | null;
  avgHR: number | null;
}

export interface ActualSessionData {
  /**
   * Sprint 3.4 (#28, coach 28.11.): who recorded it — "garmin_auto" (nightly
   * import), "garmin_import" (picked in /confirm), "attested" (confirmed
   * without watch data) or "manual".
   */
  source?: string;
  /** Sprint 3.4: how the nightly import matched it — identity / same_day / free_run / claimed. */
  autoMatch?: string;
  /**
   * Sprint 3.4 (#28, D1): the day the recording was made, when a Garmin
   * recording exists. Differs from the session's date when the pushed workout
   * was started on another day of the plan week.
   */
  performedOn?: string;
  durationMin?: number;
  distanceKm?: number;
  avgPaceSecPerKm?: number | null;
  avgHR?: number | null;
  maxHR?: number | null;
  elevationGainM?: number | null;
  calories?: number | null;
  splits?: SplitData[];
  exercises?: ActualExercise[];
  /** Sprint v1.9: shin pain (active injury) replaces knee pain. */
  shinPainNrs?: number;
}

export interface TrainingSession {
  date: string;
  dayOfWeek: string;
  type: string;
  status: string;
  planned: PlannedSessionData;
  actual?: ActualSessionData;
  rpe?: number | null;
  notes?: string | null;
  periodizationLabel?: string;
  modifications: string[];
}

export interface ComplianceSummary {
  /** Today, not yet done — outside the rate. */
  planned: number;
  completed: number;
  skipped: number;
  /** Sprint 3.3b (#25 · 1): past and never confirmed — counts as not done. */
  missed: number;
  /** completed / (completed + skipped + missed). */
  complianceRate: number;
  /** Sprint 3.3 (C2): sessions left out because they fell inside a closed
   *  layoff gap (3.3b: an open gap counts as missed). */
  excludedInLayoff?: number;
  /** Sprint 3.3 (C2): from the week training resumed after the latest layoff. */
  sinceRestart?: { restartWeekStart: string; completed: number; skipped: number; missed: number; rate: number } | null;
}

export interface WeeklyRunVolume {
  week: string;
  planned: number;
  actual: number;
}

export interface WeeklyStrengthVolume {
  week: string;
  totalSets: number;
  totalTonnageKg: number;
}

export interface VolumeTrends {
  weeklyRunKm: WeeklyRunVolume[];
  weeklyStrengthSets: WeeklyStrengthVolume[];
  /** Sprint 3.3 (A4): home prevention routine per ISO week — not training,
   *  kept out of the compliance rate. */
  weeklyPrevention: { week: string; prevention: { done: number; planned: number } }[];
}

/** Sprint 3.4 (#28): the figure the coach measures a week by. */
export interface TrainingWeek {
  /** ISO week key, e.g. "2026-W48" — same keys as volumeTrends. */
  week: string;
  /** Planned run sessions (free runs are not planned). */
  plannedRuns: number;
  /** Completed runs, free runs included. */
  runsDone: number;
  plannedRunMin: number;
  /** Measured or entered minutes only; an unknown duration counts 0. */
  runMinDone: number;
  plannedStrength: number;
  strengthDone: number;
}

export interface TrainingHistorySection {
  last28Days: ComplianceSummary;
  sessions: TrainingSession[];
  volumeTrends: VolumeTrends;
  /** Sprint 3.4 (#28). */
  weeks: TrainingWeek[];
}

// ── Wellness ───────────────────────────────────────────────────────────────

export interface WellnessDay {
  date: string;
  restingHR: number | null;
  hrvRMSSD: number | null;
  hrvStatus: string | null;
  sleepScore: number | null;
  sleepDurationMin: number | null;
  bodyBatteryMorning: number | null;
  bodyBatteryEnd: number | null;
  averageStress: number | null;
  readinessScore: number | null;
  readinessBand: string | null;
}

export interface WellnessBaselines {
  restingHR28dAvg: number | null;
  hrvRMSSD28dAvg: number | null;
  sleepScore28dAvg: number | null;
}

export interface WellnessSection {
  days: WellnessDay[];
  baselines: WellnessBaselines | null;
}

// ── Health ─────────────────────────────────────────────────────────────────

export interface PainEntry {
  date: string;
  exercise: string;
  painNRS: number;
}

export interface HealthSection {
  therapyPhase: string | null;
  activeInjuries: string[];
  painHistory: PainEntry[];
  preventionExercises: string[];
}

// ── Upcoming ───────────────────────────────────────────────────────────────

export interface UpcomingSession {
  date: string;
  dayOfWeek: string;
  type: string;
  planned: PlannedSessionData;
  periodizationLabel?: string;
}

export interface UpcomingSection {
  sessions: UpcomingSession[];
}

// ── Athlete ────────────────────────────────────────────────────────────────

export interface AthleteSection {
  weightKg: number | null;
  targetWeightKg: number | null;
  timezone: string | null;
  restDays: string[];
  preferredLongRunDay: string;
  therapyPhase: string | null;
  // v1.3: Weight trend + strength ratios
  weightTrend?: {
    last7dAvg: number | null;
    last28dAvg: number | null;
    weeklyChangeKg: number | null;
  };
  strengthRatios?: Record<string, {
    current: number;
    target: number;
  }>;
}
