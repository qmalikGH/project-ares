// Training maxes (1RM estimates): stored values plus the engine's rolling
// estimate from recent logs. Read-only; shared by GET /api/settings/exercise-max
// (owner) and GET /api/progress/strength (also the public view).
import { db } from "@/lib/db/client";
import { userToday } from "@/lib/date";
import { BLOCK_TEMPLATES } from "@/lib/coach-engine/strength-coach";
import { rollingOneRMEstimate } from "@/lib/coach-engine/strength-coach/one-rm";
import { getCurrentPhaseRow } from "@/lib/db/queries/plans";
import type { BlockNumber, Exercise } from "@/lib/coach-engine/types";

interface RelevantExercise {
  name: string;
  loadPctSample: number; // a representative %1RM for UI hint
  blocks: BlockNumber[]; // which blocks reference this exercise
}

/**
 * Walk current + next block's templates and collect distinct exercises
 * that have a `loadPct` (only those need a 1RM). Bodyweight and isometric
 * exercises (Pull-ups, Wall Sit, Pallof Press, etc.) are skipped.
 */
function collectRelevantExercises(
  currentBlock: BlockNumber,
): RelevantExercise[] {
  const blocks: BlockNumber[] = [
    currentBlock,
    Math.min(5, currentBlock + 1) as BlockNumber,
  ];
  const seen = new Map<string, RelevantExercise>();
  for (const b of blocks) {
    const tpl = BLOCK_TEMPLATES[b] ?? BLOCK_TEMPLATES[1];
    if (!tpl) continue;
    for (const slot of ["strength_a", "strength_b"] as const) {
      for (const ex of tpl[slot] as Exercise[]) {
        if (typeof ex.loadPct !== "number") continue;
        const existing = seen.get(ex.name);
        if (existing) {
          if (!existing.blocks.includes(b)) existing.blocks.push(b);
        } else {
          seen.set(ex.name, {
            name: ex.name,
            loadPctSample: ex.loadPct,
            blocks: [b],
          });
        }
      }
    }
  }
  return Array.from(seen.values());
}

export async function loadExerciseMaxOverview(userId: string) {
  const today = userToday();

  const userSettings = await db.userSettings.findUnique({ where: { userId } });
  const stored =
    (userSettings?.exerciseMaxEstimates as Record<string, number> | null) ??
    {};

  const phaseRow = await getCurrentPhaseRow(userId, today);
  const currentBlock = (phaseRow?.blockNumber ?? 1) as BlockNumber;
  const exercises = collectRelevantExercises(currentBlock);

  // Engine-side rolling estimate per exercise (last 28 days). Independent
  // of stored manual value — the user sees both side-by-side.
  const cutoff = new Date(today.getTime() - 28 * 86400000);
  const enriched = await Promise.all(
    exercises.map(async (ex) => {
      const logs = await db.exerciseLog.findMany({
        where: {
          userId,
          exerciseName: ex.name,
          date: { gte: cutoff },
        },
        select: { weightKg: true, repsCompleted: true, rpe: true },
      });
      const engineRM =
        logs.length >= 2
          ? rollingOneRMEstimate(
              logs.map((l) => ({
                weightKg: l.weightKg,
                reps: l.repsCompleted,
                rpe: l.rpe ?? undefined,
              })),
            )
          : null;
      return {
        ...ex,
        currentRM: typeof stored[ex.name] === "number" ? stored[ex.name] : null,
        engineRM,
        engineDataPoints: logs.length,
      };
    }),
  );

  return {
    currentBlock,
    source: userSettings?.exerciseMaxSource ?? null,
    updatedAt:
      userSettings?.exerciseMaxUpdatedAt?.toISOString() ?? null,
    exercises: enriched,
    // Sprint v0.15: pass through for ×BW display
    currentWeightKg: userSettings?.currentWeightKg ?? null,
  };
}
