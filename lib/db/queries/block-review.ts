// Block review: the read-only half of POST /api/coach/block-review.
//
// Loads a block's workouts and sensor rows, aggregates them and runs the
// engine's transition decision. No AI call, no write: the POST adds the AI
// narration and persists the result; GET shows this plus the stored summary.
import { db } from "@/lib/db/client";
import { buildBlockReviewInput } from "@/lib/block-review/compute";
import { decidePhaseTransition } from "@/lib/coach-engine/periodization";
import {
  countUnloggedStrengthSessions,
  proposalsForPhase,
} from "@/lib/coach-engine/strength-coach/block-transition";
import type { PhaseName } from "@/lib/coach-engine/types";
import { userToday } from "@/lib/date";

/** The given phase of this user, else the most recently ended one. */
export async function findReviewPhase(userId: string, phaseId?: string) {
  const byId = phaseId
    ? await db.phase.findFirst({
        where: { id: phaseId, macrocycle: { userId } },
        include: { macrocycle: true, blockReview: true },
      })
    : null;
  if (byId) return byId;

  return db.phase.findFirst({
    where: { macrocycle: { userId }, plannedEndDate: { lte: userToday() } },
    include: { macrocycle: true, blockReview: true },
    orderBy: { plannedEndDate: "desc" },
  });
}

export type ReviewPhase = NonNullable<Awaited<ReturnType<typeof findReviewPhase>>>;

export async function computeBlockReview(userId: string, phase: ReviewPhase) {
  const [workouts, sensorRows] = await Promise.all([
    db.workout.findMany({
      where: {
        userId,
        date: { gte: phase.startDate, lt: phase.plannedEndDate },
      },
      select: { date: true, type: true, status: true, rpe: true, durationActualMin: true },
      orderBy: { date: "asc" },
    }),
    db.dailySensorData.findMany({
      where: { userId, date: { gte: phase.startDate, lt: phase.plannedEndDate } },
      select: { date: true, readinessScore: true, kneeScore: true, loadMetrics: true },
      orderBy: { date: "asc" },
    }),
  ]);

  // For v0.1, performance-marker uses the phase's vdot config — actual achieved VDOT
  // would come from a calibration run / time trial. Set both to the target so we
  // always produce a valid review; UI can override later.
  const phaseConfig = phase.config as { vdotTarget?: number } | null;
  const targetVdot = phaseConfig?.vdotTarget ?? null;
  const achievedVdot = targetVdot; // v0.1 placeholder

  const reviewInput = buildBlockReviewInput({
    workouts,
    sensorRows,
    performance: { targetVdot, achievedVdot, targetTime: null, achievedTime: null },
  });

  const decision = decidePhaseTransition(phase.name as PhaseName, reviewInput);

  // Sprint 2.1: Training-Max increment proposals for the just-finished cycle
  // (write-free; Q confirms each on the W4 review page via /api/coach/tm-confirm).
  const tmProposals = await proposalsForPhase(userId, phase.id);

  // Sprint 2.3 #1: how many completed strength sessions in this cycle have no
  // logged working sets (→ invisible to the TM evaluation). Flags partial-data.
  const unloggedStrengthSessions = await countUnloggedStrengthSessions(userId, phase.id);

  // Sprint 2.4: how old the anchors behind the proposals are. `decideTmProposal`
  // reasons against `exerciseMaxEstimates`, and `exerciseMaxUpdatedAt` was a
  // column nothing read — so a TM last touched months ago looked exactly like
  // one confirmed last week. Surface the age; don't act on it automatically.
  const staleSettings = await db.userSettings.findUnique({
    where: { userId },
    select: { exerciseMaxUpdatedAt: true, vdotOverrideAt: true },
  });
  const ageDays = (d: Date | null | undefined): number | null =>
    d ? Math.floor((Date.now() - d.getTime()) / 86400000) : null;
  const calibrationAge = {
    oneRMAgeDays: ageDays(staleSettings?.exerciseMaxUpdatedAt),
    vdotAgeDays: ageDays(staleSettings?.vdotOverrideAt),
    warnAfterDays: 56,
  };

  return {
    targetVdot,
    achievedVdot,
    reviewInput,
    decision,
    tmProposals,
    unloggedStrengthSessions,
    calibrationAge,
  };
}
