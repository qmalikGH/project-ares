import { describe, expect, it } from "vitest";

import { kneeTrendLabel, phaseLabel, therapyPhaseLabel } from "@/lib/ui/labels";

describe("display labels", () => {
  it("maps engine names and passes unknown ones through", () => {
    expect(phaseLabel("ACCUMULATION_THRESHOLD_INTRO")).toBe("Threshold Intro");
    expect(phaseLabel("SOMETHING_NEW")).toBe("SOMETHING_NEW");
    expect(therapyPhaseLabel("SPORT_SPECIFIC")).toBe("Sportspezifisch");
    expect(kneeTrendLabel("stable")).toBe("stabil");
    expect(kneeTrendLabel("other")).toBe("other");
  });
});
