// The one-line coach note under the Today recovery strip.
//
// Load first (an ACWR spike is the injury risk), then readiness, then whether
// the engine already adapted the session. Before this was extracted, an
// ORANGE readiness day read "Alles im grünen Bereich" right under the card
// that said the session had been cut to 80 %.
import type { ACWRBand, ReadinessBand } from "@/lib/coach-engine/types";

// The Today response types the bands as plain strings.
type Band<T extends string> = T | (string & {});

export function coachLine(input: {
  readinessBand: Band<ReadinessBand>;
  loadBand: Band<ACWRBand>;
  sessionModified: boolean;
  restDay: boolean;
}): string {
  const { readinessBand, loadBand, sessionModified, restDay } = input;
  if (loadBand === "DANGER") {
    return "Belastung deutlich über dem Niveau der letzten Wochen. Heute nur locker oder Pause.";
  }
  if (loadBand === "HIGH") return "ACWR erhöht. Heute moderate Intensität halten.";
  if (readinessBand === "RED") return "Readiness niedrig. Überlege, ob heute leichter trainiert wird.";
  if (restDay) return "Ruhetag. Die Erholung gehört zum Plan.";
  if (readinessBand === "ORANGE" || readinessBand === "YELLOW") {
    return sessionModified
      ? "Erholung unter deiner Baseline – die Einheit ist schon angepasst."
      : "Erholung leicht unter deiner Baseline. Locker angehen und auf den Körper hören.";
  }
  if (sessionModified) return "Die Einheit ist angepasst – die Gründe stehen oben.";
  return "Alles im grünen Bereich. Session wie geplant.";
}
