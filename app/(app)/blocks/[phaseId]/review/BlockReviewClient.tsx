"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useIsOwner } from "@/components/layout/ViewerContext";
import { kneeTrendLabel, phaseLabel } from "@/lib/ui/labels";

interface ReviewResponse {
  status: string;
  blockReviewId?: string | null;
  /** GET only: when the stored review (and its AI summary) was written. */
  reviewedAt?: string | null;
  decision?: { decision: string; nextPhase?: string | null; extendByWeeks?: number; reduceIntensityFraction?: number; deferByWeeks?: number };
  reviewInput?: {
    performanceMarkerMet: boolean;
    averageACWR: number;
    averageReadiness: number;
    kneeScoreTrend: string;
    missedSessionsCount: number;
    actualTID: { z1: number; z2: number; z3: number };
  };
  aiSummary?: string | null;
  aiCostUsd?: number;
  tmProposals?: TmProposal[];
  unloggedStrengthSessions?: { total: number; byType: Record<string, number> };
  calibrationAge?: {
    oneRMAgeDays: number | null;
    vdotAgeDays: number | null;
    warnAfterDays: number;
  };
}

interface TmProposal {
  exerciseName: string;
  currentTm: number;
  proposedTm: number;
  deltaKg: number;
  reason:
    | "earned"
    | "hold_stall"
    | "reset_double_stall"
    | "hold_shin"
    | "stepback_shin"
    | "initial_rebaseline"
    | "rebaseline_down";
  actionable: boolean;
  dataPoints: number;
  note: string;
}

interface TestResultResponse {
  status: string;
  achievedVdot?: number;
  newVdot?: number;
  previousVdot?: number;
  targetVdot?: number | null;
  met?: boolean;
  close?: boolean;
  regenerated?: { updatedSessions: number; updatedPlans: number };
  error?: string;
}

const DECISION_LABELS: Record<string, { label: string; color: string }> = {
  PROCEED: { label: "Weiter → nächster Block", color: "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30" },
  EXTEND_PHASE: { label: "Block verlängern", color: "text-yellow-800 dark:text-yellow-300 bg-yellow-500/10 border-yellow-500/30" },
  ADJUST_PHASE: { label: "Intensität reduzieren", color: "text-orange-800 dark:text-orange-300 bg-orange-500/10 border-orange-500/30" },
  DEFER: { label: "Block verschieben", color: "text-red-700 dark:text-red-400 bg-red-500/10 border-red-500/30" },
};

export default function BlockReviewClient({ phaseId }: { phaseId: string }) {
  const isOwner = useIsOwner();
  const [data, setData] = useState<ReviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Read the review without side effects: engine aggregation + stored AI summary.
  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/coach/block-review?phaseId=${encodeURIComponent(phaseId)}`);
      const d = (await res.json()) as ReviewResponse;
      if (!res.ok) throw new Error(d.status ?? `HTTP ${res.status}`);
      setData(d);
      // First visit by the owner: nothing stored yet → evaluate once, as the
      // page always did. Later visits only read; "Neu auswerten" re-runs it.
      if (isOwner && d.status === "ok" && !d.blockReviewId) await generate();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Laden fehlgeschlagen");
    } finally {
      setLoading(false);
    }
  }

  // Owner only: re-run the evaluation with the AI narration and store it.
  async function generate() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/coach/block-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phaseId }),
      });
      const d = (await res.json()) as ReviewResponse;
      if (!res.ok) throw new Error(d.status ?? `HTTP ${res.status}`);
      setData(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Auswertung fehlgeschlagen");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-baseline justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Block-Review</h1>
          <p className="text-sm text-muted-foreground">Auswertung von 4 Wochen Training</p>
        </div>
        <Link href="/today" className="text-sm text-muted-foreground hover:underline">← zurück</Link>
      </header>

      {loading && !data && <p className="text-muted-foreground">Engine wertet aus…</p>}
      {error && <p className="text-destructive">{error}</p>}

      {isOwner && <TestResultRecorder phaseId={phaseId} onRecorded={generate} />}

      {data?.reviewInput && data.decision && (
        <>
          <section className={`rounded-lg border p-5 ${DECISION_LABELS[data.decision.decision]?.color ?? "bg-card"}`}>
            <div className="text-xs uppercase tracking-wide opacity-70">Engine-Entscheidung</div>
            <div className="mt-1 text-xl font-bold">
              {DECISION_LABELS[data.decision.decision]?.label ?? data.decision.decision}
            </div>
            {data.decision.nextPhase && (
              <p className="mt-2 text-sm">Nächste Phase: {phaseLabel(data.decision.nextPhase)}</p>
            )}
          </section>

          {data.aiSummary && (
            <section className="rounded-lg border bg-card p-5 shadow-sm">
              <h2 className="text-sm font-semibold mb-2">Coach-Auswertung</h2>
              <p className="text-sm leading-relaxed whitespace-pre-line">{data.aiSummary}</p>
            </section>
          )}

          <section className="rounded-lg border bg-card p-5 shadow-sm">
            <h2 className="text-sm font-semibold mb-3">Block-Metriken</h2>
            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Performance-Ziel</dt>
              <dd className={data.reviewInput.performanceMarkerMet ? "text-emerald-600" : "text-orange-600"}>
                {data.reviewInput.performanceMarkerMet ? "erreicht" : "verfehlt"}
              </dd>
              <dt className="text-muted-foreground">Ø ACWR</dt>
              <dd className="tabular-nums">{data.reviewInput.averageACWR.toFixed(2)}</dd>
              <dt className="text-muted-foreground">Ø Readiness</dt>
              <dd className="tabular-nums">{data.reviewInput.averageReadiness}/100</dd>
              <dt className="text-muted-foreground">Knie-Trend</dt>
              <dd>{kneeTrendLabel(data.reviewInput.kneeScoreTrend)}</dd>
              <dt className="text-muted-foreground">Verpasste Einheiten</dt>
              <dd className="tabular-nums">{data.reviewInput.missedSessionsCount}</dd>
              <dt className="text-muted-foreground">TID (Z1/Z2/Z3)</dt>
              <dd className="tabular-nums">{data.reviewInput.actualTID.z1}% / {data.reviewInput.actualTID.z2}% / {data.reviewInput.actualTID.z3}%</dd>
            </dl>
          </section>

          {data.unloggedStrengthSessions && data.unloggedStrengthSessions.total > 0 && (
            <section className="rounded-lg border border-orange-500/30 bg-orange-500/10 p-4 text-sm text-orange-800 dark:text-orange-300">
              <span className="font-semibold">
                {data.unloggedStrengthSessions.total} Kraft-Session
                {data.unloggedStrengthSessions.total === 1 ? "" : "s"} ohne geloggte Arbeitssätze
              </span>{" "}
              ({Object.entries(data.unloggedStrengthSessions.byType).map(([t, n]) => `${t}: ${n}`).join(", ")})
              {" "}— die TM-Vorschläge basieren auf Teildaten. Diese Sessions zählen nicht als „clean“.
            </section>
          )}

          {data.calibrationAge && (() => {
            const { oneRMAgeDays, vdotAgeDays, warnAfterDays } = data.calibrationAge;
            const stale: string[] = [];
            if (oneRMAgeDays !== null && oneRMAgeDays > warnAfterDays) {
              stale.push(`1RM-Schätzungen seit ${oneRMAgeDays} Tagen unverändert`);
            }
            if (vdotAgeDays !== null && vdotAgeDays > warnAfterDays) {
              stale.push(`VDOT seit ${vdotAgeDays} Tagen unverändert`);
            }
            if (stale.length === 0) return null;
            return (
              <section className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
                <span className="font-semibold">Kalibrierung veraltet</span> — {stale.join(", ")}.
                {" "}Die Vorschläge rechnen gegen diese Anker; nach einer längeren Pause sind sie
                vermutlich zu hoch.
              </section>
            );
          })()}

          {data.tmProposals && data.tmProposals.length > 0 && (
            <TmProposalsSection phaseId={phaseId} proposals={data.tmProposals} readOnly={!isOwner} />
          )}

          {data.reviewedAt && (
            <p className="text-xs text-muted-foreground">
              Coach-Auswertung vom{" "}
              {new Date(data.reviewedAt).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" })}
            </p>
          )}

          {isOwner && (
            <Button onClick={generate} variant="outline" disabled={loading}>
              {loading ? "Lade…" : "Neu auswerten"}
            </Button>
          )}
        </>
      )}

      {data?.status && data.status !== "ok" && (
        <p className="text-muted-foreground">Status: {data.status}</p>
      )}
    </div>
  );
}

// ============================================
// Training-Max increment proposals (Sprint 2.1)
// Inter-block load progression: confirm the earned TM bumps → regenerates plans.
// ============================================
const TM_REASON_LABELS: Record<TmProposal["reason"], string> = {
  earned: "Sauberer Zyklus → Steigerung",
  initial_rebaseline: "Re-Baseline aus echtem Satz",
  rebaseline_down: "Re-Baseline nach unten (bewerteter Satz)",
  reset_double_stall: "2× Stall → Re-Set −10%",
  stepback_shin: "Shin-Schutz → −5%",
  hold_stall: "Stall → halten",
  hold_shin: "Shin (4–5) → halten",
};

function TmProposalsSection({
  phaseId,
  proposals,
  readOnly,
}: {
  phaseId: string;
  proposals: TmProposal[];
  /** Public view: show the proposals, no selection, no confirm. */
  readOnly: boolean;
}) {
  const actionable = proposals.filter((p) => p.actionable);
  const holds = proposals.filter((p) => !p.actionable);

  // Default: accept all actionable proposals.
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(actionable.map((p) => p.exerciseName)),
  );
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState<
    { exerciseName: string; proposedTm: number; deltaKg: number }[] | null
  >(null);
  const [regenerated, setRegenerated] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  function toggle(name: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  async function confirm() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/coach/tm-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phaseId,
          acceptedExercises: Array.from(selected),
        }),
      });
      const d = (await res.json()) as {
        status: string;
        applied?: { exerciseName: string; proposedTm: number; deltaKg: number }[];
        regenerated?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setApplied(d.applied ?? []);
      setRegenerated(d.regenerated ?? 0);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Fehlgeschlagen");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border bg-card p-5 shadow-sm space-y-4">
      <div>
        <h2 className="text-sm font-semibold">Training-Max — Zyklus-Steigerung</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Aus den geloggten Arbeitssätzen. Bestätigte Steigerungen heben das TM →
          die Pläne werden neu berechnet (loadAbs klettert).
        </p>
      </div>

      {applied ? (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300">
          {applied.length === 0 ? (
            <span>Keine Steigerung übernommen.</span>
          ) : (
            <>
              <div className="font-semibold">{applied.length} TM aktualisiert:</div>
              <ul className="mt-1 space-y-0.5">
                {applied.map((a) => (
                  <li key={a.exerciseName}>
                    {a.exerciseName}: {a.proposedTm} kg ({a.deltaKg > 0 ? "+" : ""}
                    {a.deltaKg} kg)
                  </li>
                ))}
              </ul>
              {regenerated != null && (
                <div className="mt-1 opacity-80">
                  {regenerated} Wochenpläne neu berechnet.
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {actionable.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Keine Steigerung vorgeschlagen — TM bleiben.
            </p>
          ) : (
            <ul className="space-y-2">
              {actionable.map((p) => (
                <li
                  key={p.exerciseName}
                  className="flex items-center gap-3 rounded-md border bg-background px-3 py-2"
                >
                  {!readOnly && (
                    <input
                      type="checkbox"
                      checked={selected.has(p.exerciseName)}
                      onChange={() => toggle(p.exerciseName)}
                      disabled={busy}
                      className="size-4"
                    />
                  )}
                  <div className="flex-1">
                    <div className="text-sm font-medium">{p.exerciseName}</div>
                    <div className="text-xs text-muted-foreground">
                      {TM_REASON_LABELS[p.reason]} · {p.note}
                    </div>
                  </div>
                  <div className="text-right text-sm tabular-nums">
                    <div>
                      {p.currentTm} → <span className="font-semibold">{p.proposedTm} kg</span>
                    </div>
                    <div
                      className={
                        p.deltaKg >= 0
                          ? "text-xs text-emerald-600"
                          : "text-xs text-orange-600"
                      }
                    >
                      {p.deltaKg > 0 ? "+" : ""}
                      {p.deltaKg} kg
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {holds.length > 0 && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">
                {holds.length} ohne Änderung (halten)
              </summary>
              <ul className="mt-1 space-y-0.5 pl-4">
                {holds.map((p) => (
                  <li key={p.exerciseName}>
                    {p.exerciseName}: {p.note}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {err && <p className="text-sm text-destructive">{err}</p>}

          {actionable.length > 0 && !readOnly && (
            <div className="flex justify-end">
              <Button onClick={confirm} size="sm" disabled={busy || selected.size === 0}>
                {busy
                  ? "Übernehme…"
                  : `${selected.size} Steigerung${selected.size === 1 ? "" : "en"} bestätigen`}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ============================================
// Test-Result Recorder
// (Block 1: progressive Long Run mit Threshold-Segment.
//  Block 2-4: 5k Time Trial oder 3k Tempo-Test.)
// ============================================
type TestType = "long_run_progressive_w_threshold" | "time_trial_5k" | "tempo_test_3k";

function TestResultRecorder({
  phaseId,
  onRecorded,
}: {
  phaseId: string;
  onRecorded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [testType, setTestType] = useState<TestType>(
    "long_run_progressive_w_threshold",
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestResultResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Long-run progressive — split list (default 4 km of threshold segment).
  const [splits, setSplits] = useState<{ pace: string; hr: string }[]>(
    Array.from({ length: 4 }, () => ({ pace: "", hr: "" })),
  );
  // 5k TT / 3k tempo — finish time (mm:ss).
  const [finishTime, setFinishTime] = useState("");
  const [notes, setNotes] = useState("");

  function reset() {
    setSplits(Array.from({ length: 4 }, () => ({ pace: "", hr: "" })));
    setFinishTime("");
    setNotes("");
    setResult(null);
    setErr(null);
  }

  async function submit() {
    setBusy(true);
    setErr(null);
    setResult(null);
    try {
      const testDate = new Date().toISOString();
      let body: Record<string, unknown>;
      if (testType === "long_run_progressive_w_threshold") {
        const parsedSplits = splits
          .map((s) => ({
            paceSecPerKm: paceStringToSec(s.pace),
            averageHr: s.hr ? Number.parseInt(s.hr, 10) : null,
          }))
          .filter((s) => s.paceSecPerKm !== null) as {
          paceSecPerKm: number;
          averageHr: number | null;
        }[];
        if (parsedSplits.length < 1) {
          throw new Error("Mind. ein Threshold-Split mit Pace eintragen.");
        }
        body = {
          testType,
          testDate,
          thresholdSplits: parsedSplits,
          notes: notes || undefined,
        };
      } else {
        const sec = paceStringToSec(finishTime);
        if (sec === null) {
          throw new Error("Finish-Zeit als mm:ss eintragen, z.B. 22:00.");
        }
        body = {
          testType,
          testDate,
          finishTimeSec: sec,
          notes: notes || undefined,
        };
      }

      const r = await fetch(`/api/blocks/${phaseId}/test-result`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await r.json()) as TestResultResponse;
      if (!r.ok) {
        throw new Error(data.error ?? `HTTP ${r.status}`);
      }
      setResult(data);
      onRecorded();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Fehlgeschlagen");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <section className="rounded-lg border bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Block-Test eintragen</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Block 1: Long Run progressive mit Threshold-Segment · Block 2–4:
              5k Time Trial oder 3k Tempo-Test.
            </p>
          </div>
          <Button onClick={() => setOpen(true)} size="sm">
            Test eintragen
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-lg border bg-card p-5 shadow-sm space-y-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">Block-Test eintragen</h2>
        <button
          onClick={() => {
            setOpen(false);
            reset();
          }}
          className="text-xs text-muted-foreground hover:underline"
        >
          schließen
        </button>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium">Test-Typ</span>
        <select
          value={testType}
          onChange={(e) => setTestType(e.target.value as TestType)}
          className="rounded-md border bg-background px-3 py-2 text-sm"
          disabled={busy}
        >
          <option value="long_run_progressive_w_threshold">
            Long Run progressive (Threshold-Segment) — Block 1
          </option>
          <option value="time_trial_5k">5k Time Trial</option>
          <option value="tempo_test_3k">3k Tempo-Test</option>
        </select>
      </label>

      {testType === "long_run_progressive_w_threshold" ? (
        <ProgressiveLongRunForm splits={splits} setSplits={setSplits} disabled={busy} />
      ) : (
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium">
            Finish-Zeit ({testType === "time_trial_5k" ? "5k" : "3k"}) · mm:ss
          </span>
          <input
            type="text"
            value={finishTime}
            onChange={(e) => setFinishTime(e.target.value)}
            placeholder={testType === "time_trial_5k" ? "22:00" : "12:30"}
            className="rounded-md border bg-background px-3 py-2 text-sm w-32"
            disabled={busy}
          />
        </label>
      )}

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium">Notizen (optional)</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          className="rounded-md border bg-background px-3 py-2 text-sm"
          placeholder="z.B. Knie 8/10, Wind, RPE 8"
          disabled={busy}
        />
      </label>

      {err && <p className="text-sm text-destructive">{err}</p>}

      {result && result.status === "ok" && (
        <div
          className={`rounded-md border p-3 text-xs ${
            result.met
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300"
              : "bg-orange-500/10 border-orange-500/30 text-orange-800 dark:text-orange-300"
          }`}
        >
          <div className="font-semibold">
            VDOT: {result.previousVdot} → {result.newVdot}{" "}
            {typeof result.achievedVdot === "number" && (
              <span className="opacity-70">
                (gemessen {result.achievedVdot.toFixed(1)})
              </span>
            )}
          </div>
          {result.targetVdot != null && (
            <div className="mt-1">
              Ziel: {result.targetVdot} ·{" "}
              {result.met ? "erreicht" : result.close ? "knapp verfehlt" : "verfehlt"}
            </div>
          )}
          {result.regenerated && (
            <div className="mt-1 opacity-80">
              {result.regenerated.updatedSessions} zukünftige Sessions mit neuen Pace-Targets
              aktualisiert.
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button onClick={reset} variant="outline" size="sm" disabled={busy}>
          Reset
        </Button>
        <Button onClick={submit} size="sm" disabled={busy}>
          {busy ? "Sende…" : "Speichern & VDOT propagieren"}
        </Button>
      </div>
    </section>
  );
}

function ProgressiveLongRunForm({
  splits,
  setSplits,
  disabled,
}: {
  splits: { pace: string; hr: string }[];
  setSplits: (s: { pace: string; hr: string }[]) => void;
  disabled: boolean;
}) {
  function update(idx: number, patch: Partial<{ pace: string; hr: string }>) {
    setSplits(splits.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  }
  function add() {
    if (splits.length >= 10) return;
    setSplits([...splits, { pace: "", hr: "" }]);
  }
  function remove(idx: number) {
    if (splits.length <= 1) return;
    setSplits(splits.filter((_, i) => i !== idx));
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Threshold-Segment splits eintragen (Pace pro km, optional HR). Nur die
        Threshold-km, NICHT die Easy-Aufwärm-km.
      </p>
      <div className="grid grid-cols-[60px_1fr_1fr_auto] gap-2 text-[11px] uppercase tracking-wide opacity-70">
        <span>km</span>
        <span>Pace (mm:ss)</span>
        <span>HR (bpm)</span>
        <span></span>
      </div>
      {splits.map((s, idx) => (
        <div
          key={idx}
          className="grid grid-cols-[60px_1fr_1fr_auto] gap-2 items-center"
        >
          <span className="text-sm tabular-nums">#{idx + 1}</span>
          <input
            type="text"
            value={s.pace}
            onChange={(e) => update(idx, { pace: e.target.value })}
            placeholder="5:15"
            className="rounded-md border bg-background px-2 py-1 text-sm"
            disabled={disabled}
          />
          <input
            type="number"
            value={s.hr}
            onChange={(e) => update(idx, { hr: e.target.value })}
            placeholder="170"
            className="rounded-md border bg-background px-2 py-1 text-sm"
            min={60}
            max={220}
            disabled={disabled}
          />
          <button
            type="button"
            onClick={() => remove(idx)}
            className="text-xs text-muted-foreground hover:text-destructive"
            disabled={disabled || splits.length <= 1}
            aria-label="entfernen"
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={add}
        disabled={disabled || splits.length >= 10}
        className="text-xs text-primary hover:underline"
      >
        + km hinzufügen
      </button>
    </div>
  );
}

function paceStringToSec(s: string): number | null {
  const m = s.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const min = Number.parseInt(m[1], 10);
  const sec = Number.parseInt(m[2], 10);
  if (sec >= 60) return null;
  return min * 60 + sec;
}
