// /api/settings/exercise-max — Sprint v0.11 1RM management.
//
// GET: returns the user's stored 1RM estimates plus the engine's rolling
// estimate per exercise (from the last 28 days of ExerciseLog), AND the list
// of exercises that need a 1RM right now — which is the union of current-
// block + next-block templates filtered to entries that have a `loadPct`.
//
// POST: persists user-supplied 1RM estimates and regenerates every future
// WeeklyPlan in the active macrocycle so `loadAbs` reflects the new values.
// No Garmin re-sync — 1RM updates only affect strength display, not the
// run-workouts pushed to the watch.
import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db/client";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { regeneratePlansFromNow } from "@/lib/db/queries/regenerate-plans";
import { loadExerciseMaxOverview } from "@/lib/db/queries/exercise-max";

export async function GET() {
  const userId = await getCurrentUserId();
  return NextResponse.json({ status: "ok", ...(await loadExerciseMaxOverview(userId)) });
}

const PostSchema = z.object({
  exerciseMaxEstimates: z.record(
    z.string(),
    z.number().min(0).max(500),
  ),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = PostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const userId = await getCurrentUserId();

  // 1. Persist new estimates.
  await db.userSettings.upsert({
    where: { userId },
    update: {
      exerciseMaxEstimates: parsed.data.exerciseMaxEstimates,
      exerciseMaxSource: "manual",
      exerciseMaxUpdatedAt: new Date(),
    },
    create: {
      userId,
      exerciseMaxEstimates: parsed.data.exerciseMaxEstimates,
      exerciseMaxSource: "manual",
      exerciseMaxUpdatedAt: new Date(),
    },
  });

  // 2. Regenerate the current week + every future WeeklyPlan so `loadAbs`
  // reflects the new 1RMs.
  //
  // Sprint 2.4: this used to inline its own copy of the regeneration loop and
  // called generateWeekRunPlan WITHOUT the shin/RHR gate or the comeback ramp —
  // so saving a 1RM silently rewrote the imminent week back to full volume and
  // a full threshold session, releasing the injury brake. Delegating to the
  // shared helper keeps every regeneration path braked by construction.
  //
  // No Garmin re-sync — 1RM updates only affect strength display, not the
  // run workouts pushed to the watch.
  const { regenerated } = await regeneratePlansFromNow(userId);

  return NextResponse.json({ status: "ok", regenerated });
}
