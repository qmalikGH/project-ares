// Fields the public read-only view leaves out.
//
// A Garmin activity id builds a link to connect.garmin.com. If the athlete's
// Garmin profile is public, that page shows the GPS track of the run, which
// can reveal where they live. Visitors get the training data, not the link.

/** Copy of an executed-session JSON value without its Garmin activity id. */
export function withoutGarminActivityId<T>(executedSession: T): T {
  if (!executedSession || typeof executedSession !== "object" || Array.isArray(executedSession)) {
    return executedSession;
  }
  if (!("garminActivityId" in executedSession)) return executedSession;
  return { ...executedSession, garminActivityId: null };
}

/** Workout row for a visitor: both places that hold the activity id are cleared. */
export function redactWorkoutForVisitor<W extends { garminActivityId: unknown; executedSession: unknown }>(
  workout: W,
): W {
  return {
    ...workout,
    garminActivityId: null,
    executedSession: withoutGarminActivityId(workout.executedSession),
  };
}
