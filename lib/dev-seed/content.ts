// Hand-written sample texts for the synthetic dev athlete (German, like the UI).
// They describe the invented athlete in lib/dev-seed/synthetic.ts only.
// {placeholders} in the block summaries are filled from the generated data.

export const SEED_CONVERSATIONS: Array<{
  daysAgo: number;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
}> = [
  {
    daysAgo: 9,
    messages: [
      {
        role: "user",
        content:
          "Die Schwelle am Dienstag war heute deutlich zäher als letzte Woche. Puls lag am Ende knapp über dem Zielbereich. Soll ich etwas ändern?",
      },
      {
        role: "assistant",
        content:
          "Ein Ausreißer ist noch kein Trend. Deine HRV lag an dem Morgen spürbar unter deinem 30-Tage-Mittel und die Nacht war kurz – das erklärt den höheren Puls bei gleicher Pace gut.\n\nFür diese Woche schlage ich nichts Großes vor: Der Donnerstag bleibt locker, und wenn die Readiness morgen wieder grün ist, läuft der Plan normal weiter. Steuere die nächste Schwelle über die Herzfrequenz (159–172), nicht über die Pace. Wenn sie zweimal hintereinander so zäh ist, nehmen wir das Volumen der Intervalle um eine Wiederholung zurück.",
      },
      { role: "user", content: "Okay, und das Krafttraining am Donnerstag?" },
      {
        role: "assistant",
        content:
          "Bleibt wie geplant. Die Kraft-Einheit liegt bewusst nicht direkt vor dem langen Lauf, und RPE-Cap 8 lässt dir genug Reserve. Wenn sich die Beine am Donnerstag schwer anfühlen, streiche die Walking Lunges – die Hauptübungen sind wichtiger.",
      },
    ],
  },
  {
    daysAgo: 3,
    messages: [
      {
        role: "user",
        content: "Warum ist der lange Lauf diese Woche kürzer als letzte Woche?",
      },
      {
        role: "assistant",
        content:
          "Das ist Absicht: Woche 4 jedes Blocks ist eine Entlastungswoche. Volumen und Kraftlast gehen um etwa ein Drittel runter, damit die Anpassung der letzten drei Wochen ankommt, bevor Block 4 mit VO2max-Intervallen beginnt.\n\nAm Ende der Woche steht der 5-km-Test. Er bestimmt deinen neuen VDOT und damit alle Paces im nächsten Block.",
      },
    ],
  },
];

export const SEED_BLOCK_REVIEWS: Record<
  number,
  { achievedVdot: number; achievedTime: string; testName: string; aiSummary: string; rationale: string }
> = {
  1: {
    achievedVdot: 42,
    achievedTime: "24:05",
    testName: "Long Run progressiv 60 min",
    rationale: "Aerobe Basis aufgebaut, Plan-Treue hoch, Belastung im sicheren Bereich. Weiter mit Block 2.",
    aiSummary:
      "Block 1 lief sauber: {adherence} % der geplanten Einheiten erledigt, die Easy-Läufe lagen fast vollständig im unteren Pulsbereich. Die Belastung (ACWR) lag im Mittel bei {acwr} – im Fenster, in dem Fortschritt ohne erhöhtes Verletzungsrisiko entsteht. Der progressive Long Run zeigt eine stabile Pace bei sinkendem Puls. Empfehlung: wie geplant in Block 2 mit der ersten Schwellenarbeit.",
  },
  2: {
    achievedVdot: 43,
    achievedTime: "23:20",
    testName: "5k Tempo Test",
    rationale: "VDOT +1 im Test bestätigt, Readiness stabil, keine Beschwerden. Weiter mit Block 3.",
    aiSummary:
      "Der 5-km-Test in 23:20 entspricht VDOT 43 – ein Punkt mehr als nach Block 1 und im Rahmen des Plan-Ziels. Die Schwellen-Einheiten wurden zuverlässig absolviert, die Readiness lag im Mittel bei {readiness}. {missed} geplante Einheit(en) fielen aus; die Belastung blieb trotzdem im sicheren Bereich. Empfehlung: Block 3 mit erhöhtem Schwellenanteil, neue Paces aus VDOT 43.",
  },
};

export const SEED_NOTIFICATIONS = [
  {
    daysAgo: 1,
    type: "BLOCK_REVIEW_DUE",
    title: "Block-Review in wenigen Tagen",
    message: "Block 3 endet diese Woche. Nach dem 5-km-Test wertet der Coach den Block aus und schlägt neue Paces vor.",
    severity: "INFO",
    read: false,
    actionUrl: "/progress",
  },
  {
    daysAgo: 26,
    type: "VDOT_CALIBRATED",
    title: "VDOT 43 bestätigt",
    message: "Der Block-Test ergab 23:20 auf 5 km. Alle Lauf-Paces wurden für Block 3 neu berechnet.",
    severity: "INFO",
    read: true,
    actionUrl: "/progress",
  },
] as const;

/** Fill {name} placeholders. Unknown names stay visible, so a typo shows up. */
export function fillTemplate(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
