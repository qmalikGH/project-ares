// POST /api/coach/block-review
// Aggregate the just-finished block, run the engine's transition decision,
// AI-narrate, persist BlockReview row, link to the Phase.
//
// Body: { phaseId?: string }  // defaults to most recently ended Phase
//
// GET /api/coach/block-review?phaseId=…
// The same aggregation and decision, plus the stored AI summary of the last
// POST. No AI call, no write: the review page loads with this, the public
// view uses it, and only "Neu auswerten" (owner) runs the POST.
import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db/client";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { publicGet } from "@/lib/auth/viewer";
import {
  anthropic,
  costFromUsage,
  DEFAULT_MODEL,
  extractText,
} from "@/lib/ai-coach/client";
import {
  BLOCK_REVIEW_SYSTEM_PROMPT,
  buildBlockReviewUserContent,
} from "@/lib/ai-coach/prompts/block-review";
import { loadBlockContext } from "@/lib/db/queries/workout-context";
import { isAiCoachEnabled } from "@/lib/db/queries/settings";
import { computeBlockReview, findReviewPhase } from "@/lib/db/queries/block-review";

const Schema = z.object({ phaseId: z.string().optional() });

export async function POST(req: Request) {
  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    /* empty OK */
  }
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input", details: parsed.error.flatten() }, { status: 400 });
  }

  const userId = await getCurrentUserId();

  const phase = await findReviewPhase(userId, parsed.data.phaseId);
  if (!phase) {
    return NextResponse.json({ status: "NO_PHASE_FOUND" }, { status: 404 });
  }

  const {
    targetVdot,
    achievedVdot,
    reviewInput,
    decision,
    tmProposals,
    unloggedStrengthSessions,
    calibrationAge,
  } = await computeBlockReview(userId, phase);

  // AI narration
  let aiSummary: string | null = null;
  let aiCostUsd = 0;
  if (await isAiCoachEnabled(userId)) {
    try {
      const baseContent = buildBlockReviewUserContent(phase.blockNumber, phase.name, reviewInput, decision);
      // Append full-block workout history so the AI can reference specific
      // sessions (RPE trends, missed days, mod patterns) instead of guessing.
      let blockBlock = "";
      try {
        const fullBlock = await loadBlockContext(userId, phase.id);
        if (fullBlock) {
          const lines: string[] = [`\n\n---\n\n## Vollständige Workout-Historie dieses Blocks (${fullBlock.workouts.length} Sessions)`];
          for (const w of fullBlock.workouts) {
            const dateStr = w.date.toISOString().slice(0, 10);
            const rpe = w.rpe == null ? "—" : `RPE ${w.rpe}`;
            const dur = w.durationActualMin == null ? "—" : `${w.durationActualMin}min`;
            const mod = w.wasModified && w.modifications.length > 0 ? ` [${w.modifications.join("; ")}]` : "";
            lines.push(`${dateStr}: ${w.type} · ${w.status} · ${rpe} · ${dur}${mod}`);
          }
          blockBlock = lines.join("\n");
        }
      } catch {
        // non-fatal
      }
      const userContent = baseContent + blockBlock;
      const response = await anthropic.messages.create({
        model: DEFAULT_MODEL,
        max_tokens: 600,
        thinking: { type: "adaptive" },
        system: [
          { type: "text", text: BLOCK_REVIEW_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
        ],
        messages: [{ role: "user", content: userContent }],
      });
      aiSummary = extractText(response);
      const cost = costFromUsage(response.model, response.usage);
      aiCostUsd = cost.costUsd;
      await db.aIConversation.create({
        data: {
          userId,
          type: "block_review",
          contextRef: phase.id,
          messages: [
            { role: "user", content: userContent },
            { role: "assistant", content: aiSummary },
          ],
          modelUsed: response.model,
          tokensInput: cost.inputTokens,
          tokensOutput: cost.outputTokens,
          costUsd: cost.costUsd,
        },
      });
    } catch {
      /* AI optional — proceed without summary */
    }
  }

  // Persist BlockReview + link
  const review = await db.blockReview.create({
    data: {
      performanceMarkerResult: {
        targetVdot,
        achievedVdot,
        met: reviewInput.performanceMarkerMet,
        close: reviewInput.performanceMarkerClose,
      },
      actualTID: reviewInput.actualTID,
      averageACWR: reviewInput.averageACWR,
      averageReadiness: reviewInput.averageReadiness,
      kneeScoreTrend: reviewInput.kneeScoreTrend,
      missedSessionsCount: reviewInput.missedSessionsCount,
      decision: decision.decision,
      decisionRationale: rationaleFor(decision),
      aiSummary,
    },
  });

  await db.phase.update({
    where: { id: phase.id },
    data: { blockReviewId: review.id, status: phase.actualEndDate ? phase.status : "completed" },
  });

  return NextResponse.json({
    status: "ok",
    blockReviewId: review.id,
    decision,
    reviewInput,
    tmProposals,
    unloggedStrengthSessions,
    calibrationAge,
    aiSummary,
    aiCostUsd,
  });
}

export const GET = publicGet(async (req, { userId }) => {
  const phaseId = new URL(req.url).searchParams.get("phaseId") ?? undefined;
  const phase = await findReviewPhase(userId, phaseId);
  if (!phase) {
    return NextResponse.json({ status: "NO_PHASE_FOUND" }, { status: 404 });
  }

  const { reviewInput, decision, tmProposals, unloggedStrengthSessions, calibrationAge } =
    await computeBlockReview(userId, phase);

  return NextResponse.json({
    status: "ok",
    blockReviewId: phase.blockReview?.id ?? null,
    reviewedAt: phase.blockReview?.createdAt.toISOString() ?? null,
    decision,
    reviewInput,
    tmProposals,
    unloggedStrengthSessions,
    calibrationAge,
    aiSummary: phase.blockReview?.aiSummary ?? null,
  });
});

function rationaleFor(d: { decision: string } & Record<string, unknown>): string {
  switch (d.decision) {
    case "PROCEED":
      return d.recoverInNext ? "Performance verfehlt, aber heilbar im nächsten Block (Distribution-Problem)." : "Performance erreicht, Health stabil.";
    case "EXTEND_PHASE":
      return `Performance knapp, Health-Warnung. Block um ${d.extendByWeeks ?? "?"} Woche(n) verlängern.`;
    case "ADJUST_PHASE":
      return `Health im Decline. Intensität um ${(Number(d.reduceIntensityFraction ?? 0) * 100).toFixed(0)}% reduzieren.`;
    case "DEFER":
      return `Performance verfehlt, Ursache unklar. Block um ${d.deferByWeeks ?? "?"} Woche(n) verschieben.`;
    default:
      return "—";
  }
}
