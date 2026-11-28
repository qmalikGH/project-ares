// Sprint 3.4 (#28, Nachtrag D1) — the day a session was actually done.
//
// Identity across the plan week completes a session on another day than the
// planned one (possibly a later one: the Thursday run done on Tuesday). The
// session keeps its planned date — materializeWorkouts creates sessions per
// (date, type) from the week plan, so moving the row would recreate the
// planned session. Readers that care about the real day (run history for the
// cap and the ladder, the layoff detector, the export) use this instead.
//
// Only a Garmin recording knows the real day: its startTimeLocal is the
// watch's local wall clock. Other sources do not (/confirm stamps noon of the
// planned day, the wizard the moment of logging), so they keep the planned
// date. Pure.

const GARMIN_SOURCES = new Set(["garmin_auto", "garmin_import"]);

export function performedDateOf(executedSession: unknown, plannedDate: Date): Date {
  const e = (executedSession ?? null) as { source?: unknown; startTimeLocal?: unknown } | null;
  if (!e || !GARMIN_SOURCES.has(e.source as string)) return plannedDate;
  const s = typeof e.startTimeLocal === "string" ? e.startTimeLocal : "";
  if (!/^\d{4}-\d{2}-\d{2}[ T]/.test(s)) return plannedDate;
  const d = new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? plannedDate : d;
}

/**
 * How far ahead a completed session can be dated: pass 1b only matches within
 * the activity's Mon–Sun week, so at most six days.
 */
export const EARLY_COMPLETION_DAYS = 6;

/**
 * Completed sessions as training days: on the day they were done, and only
 * those done by `today` (a session dated later this week may already be done).
 * Pure.
 */
export function performedTrainingDays(
  rows: readonly { date: Date; type: string; executedSession?: unknown }[],
  today: Date,
): { date: Date; type: string }[] {
  return rows
    .map((w) => ({ date: performedDateOf(w.executedSession, w.date), type: w.type }))
    .filter((w) => w.date.getTime() <= today.getTime());
}
