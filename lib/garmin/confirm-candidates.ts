// Garmin activity candidates for /confirm — Sprint 3.2a. Pure.
//
// The nightly import only writes a session on an identity match (our pushed
// workout id on the activity). Q's runs to the gym are recorded ad hoc —
// "Berlin Running", no workout id — so they never match, and /confirm used to
// store the PLANNED duration for them: 31.08. "Easy 30 min" for a 13-minute run.
//
// Unattended, "one activity of the right kind that day" is too weak to write
// on (2.9: Q regularly records a second ad-hoc run the same day). With the
// athlete looking at the card it is exactly right: we suggest, he decides.
//
// ±1 day, because sessions slip: on 31.08. Q confirmed the plan for that
// Monday; the training itself happened on Tuesday 01.09.

import type { ActivityCategory, ActivitySummary } from "./activities";

export interface OpenSessionForMatch {
  id: string;
  /** Workout date as local YYYY-MM-DD. */
  date: string;
  discipline: "run" | "strength" | "other";
  plannedDurationMin: number | null;
}

export interface ConfirmCandidate {
  activityId: number;
  activityName: string;
  /** Local YYYY-MM-DD the activity started on. */
  date: string;
  startTimeLocal: string;
  /** −1 / 0 / +1 relative to the session's date. */
  dayOffset: number;
  durationMin: number;
  distanceKm: number | null;
  averageHr: number | null;
  /**
   * Coach, 27.11. (#28 a): the activity already sits in an unrated free run
   * the cron created. Picking it moves it to this session (the free run is
   * deleted); offered from the same day and ±1 (D3).
   */
  fromAutoRun?: boolean;
}

/**
 * Sprint 3.3b (#25): how far back /confirm reaches. Was 7 days — after one
 * missed week, real sessions fell out of the window and could never be filled
 * in again.
 */
export const CONFIRM_WINDOW_DAYS = 14;

/** At most this many suggestions per card — more is a list, not a hint. */
export const MAX_CANDIDATES = 2;

const RUN_TYPES = [
  "easy_run", "threshold_run", "tempo_run", "long_run",
  "vo2max_intervals", "calibration_run", "time_trial_5k",
];

/** Session type → discipline. Shared by /api/sessions/open and its candidates. */
export function disciplineOf(type: string): OpenSessionForMatch["discipline"] {
  if (RUN_TYPES.includes(type)) return "run";
  if (type.startsWith("strength")) return "strength";
  return "other";
}

function dayDiff(a: string, b: string): number {
  const ms = Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

function categoryFor(discipline: OpenSessionForMatch["discipline"]): ActivityCategory | null {
  return discipline === "run" || discipline === "strength" ? discipline : null;
}

/**
 * Suggest Garmin activities for each open session.
 *
 *   - same category (run ↔ run, strength ↔ strength)
 *   - started within ±1 day of the session
 *   - not already linked to any workout (`linkedActivityIds`)
 *   - same day first, then the duration closest to the plan
 *   - at most MAX_CANDIDATES per session
 *
 * One activity may be suggested for two sessions (Mon plan, Tue training);
 * the confirm route refuses to link it twice.
 *
 * `claimable` (coach, 27.11., #28 a): activities behind an unrated free run the
 * cron created. They are offered to RUN sessions, even though they are linked,
 * and marked `fromAutoRun`. Sprint 3.4 D3: from the day before and after too —
 * since the cron links every run the next morning, a run moved by a day would
 * otherwise be out of reach for its card. Only the same day is preselected
 * (ConfirmView).
 */
export function matchConfirmCandidates(
  sessions: readonly OpenSessionForMatch[],
  activities: readonly ActivitySummary[],
  linkedActivityIds: ReadonlySet<string>,
  claimable: ReadonlySet<string> = new Set(),
): Record<string, ConfirmCandidate[]> {
  const out: Record<string, ConfirmCandidate[]> = {};
  for (const s of sessions) {
    const category = categoryFor(s.discipline);
    if (!category) continue;

    const matches = activities
      .filter((a) => a.category === category)
      .map((a) => {
        const date = a.startTimeLocal.slice(0, 10);
        const fromAutoRun = claimable.has(String(a.activityId));
        return { a, date, offset: dayDiff(date, s.date), fromAutoRun };
      })
      .filter((m) =>
        m.fromAutoRun
          ? category === "run" && Math.abs(m.offset) <= 1
          : !linkedActivityIds.has(String(m.a.activityId)) && Math.abs(m.offset) <= 1,
      )
      .sort((x, y) => {
        const byDay = Math.abs(x.offset) - Math.abs(y.offset);
        if (byDay !== 0) return byDay;
        const planSec = (s.plannedDurationMin ?? 0) * 60;
        return Math.abs(x.a.durationSec - planSec) - Math.abs(y.a.durationSec - planSec);
      })
      .slice(0, MAX_CANDIDATES);

    if (matches.length === 0) continue;
    out[s.id] = matches.map(({ a, date, offset, fromAutoRun }) => ({
      activityId: a.activityId,
      activityName: a.activityName,
      date,
      startTimeLocal: a.startTimeLocal,
      dayOffset: offset,
      durationMin: Math.max(1, Math.round(a.durationSec / 60)),
      distanceKm: a.distanceM != null ? Math.round(a.distanceM / 10) / 100 : null,
      averageHr: a.averageHr,
      ...(fromAutoRun ? { fromAutoRun: true } : {}),
    }));
  }
  return out;
}

/** Sprint 3.3b (#25 · 9): a Garmin run with no planned session to belong to. */
export type FreeRunCandidate = Omit<ConfirmCandidate, "dayOffset">;

/**
 * Run activities that are not linked to any session yet — offered on the
 * "Freier Lauf" form; the athlete decides, as on the cards.
 *
 * Left out:
 *   - anything already linked to a workout
 *   - anything on a day that already has an easy run row, planned or done:
 *     POST /api/sessions/free-run answers 409 there (one easy run per day),
 *     and a planned one is confirmed on its own card
 *   - anything before `windowStart` (YYYY-MM-DD)
 *
 * Sprint 3.4 (#28, B3): no more ±1-day exclusion around open run cards. With
 * runs on Mon/Tue/Thu/Sat almost every day was within a day of one, so the
 * free-run form offered practically nothing.
 *
 * Pure.
 */
export function unplannedRunActivities(
  easyRunDates: readonly string[],
  activities: readonly ActivitySummary[],
  linkedActivityIds: ReadonlySet<string>,
  windowStart: string,
): FreeRunCandidate[] {
  const blocked = new Set(easyRunDates);
  return activities
    .filter((a) => a.category === "run")
    .filter((a) => !linkedActivityIds.has(String(a.activityId)))
    .map((a) => ({ a, date: a.startTimeLocal.slice(0, 10) }))
    .filter(({ date }) => date >= windowStart && !blocked.has(date))
    .sort((x, y) => y.a.startTimeLocal.localeCompare(x.a.startTimeLocal))
    .map(({ a, date }) => ({
      activityId: a.activityId,
      activityName: a.activityName,
      date,
      startTimeLocal: a.startTimeLocal,
      durationMin: Math.max(1, Math.round(a.durationSec / 60)),
      distanceKm: a.distanceM != null ? Math.round(a.distanceM / 10) / 100 : null,
      averageHr: a.averageHr,
    }));
}
