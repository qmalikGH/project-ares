// Display labels for engine enums. The engine keeps its identifiers; screens
// show these instead of raw names like ACCUMULATION_THRESHOLD_INTRO.

const PHASE_LABELS: Record<string, string> = {
  ACCUMULATION_AEROBIC_BASE: "Aerobic Base",
  ACCUMULATION_THRESHOLD_INTRO: "Threshold Intro",
  TRANSMUTATION_THRESHOLD: "Threshold",
  TRANSMUTATION_VO2MAX: "VO2max",
  REALIZATION_PEAK_PERFORMANCE: "Peak Performance",
};

/** Macrocycle phase, e.g. "Threshold Intro". Unknown names pass through. */
export function phaseLabel(phaseName: string): string {
  return PHASE_LABELS[phaseName] ?? phaseName;
}

const THERAPY_PHASE_LABELS: Record<string, string> = {
  REACTIVE: "Reaktiv",
  DISREPAIR: "Disrepair",
  REMODELING: "Remodeling",
  SPORT_SPECIFIC: "Sportspezifisch",
};

/** Knee therapy phase (tendinopathy continuum). Unknown names pass through. */
export function therapyPhaseLabel(phase: string): string {
  return THERAPY_PHASE_LABELS[phase] ?? phase;
}

const TREND_LABELS: Record<string, string> = {
  stable: "stabil",
  improving: "besser",
  declining: "schlechter",
};

/** Knee-score trend over a block. Unknown values pass through. */
export function kneeTrendLabel(trend: string): string {
  return TREND_LABELS[trend] ?? trend;
}
