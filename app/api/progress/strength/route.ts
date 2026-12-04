// GET /api/progress/strength
// Training maxes for the "Relative Kraft (×BW)" card on /progress. Only what the
// card shows: lift name, stored 1RM, body weight. The full 1RM management view
// stays at /api/settings/exercise-max, which is owner-only like all settings.
import { NextResponse } from "next/server";

import { publicGet } from "@/lib/auth/viewer";
import { loadExerciseMaxOverview } from "@/lib/db/queries/exercise-max";

export const GET = publicGet(async (_req, { userId }) => {
  const overview = await loadExerciseMaxOverview(userId);
  return NextResponse.json({
    status: "ok",
    exercises: overview.exercises.map((e) => ({ name: e.name, currentRM: e.currentRM })),
    currentWeightKg: overview.currentWeightKg,
  });
});
