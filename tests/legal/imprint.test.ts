import { describe, it, expect } from "vitest";

import { imprintFrom } from "@/lib/legal/imprint";

// Made-up operator data only: the real values live in the Vercel project.
const FULL = {
  IMPRINT_NAME: "Erika Beispiel",
  IMPRINT_ADDRESS: "Musterstraße 1 | 12345 Beispielstadt",
  IMPRINT_EMAIL: "kontakt@example.org",
};

describe("imprintFrom", () => {
  it("reads name, address lines and email", () => {
    expect(imprintFrom(FULL)).toEqual({
      name: "Erika Beispiel",
      address: ["Musterstraße 1", "12345 Beispielstadt"],
      email: "kontakt@example.org",
    });
  });

  it("splits the address on line breaks, a literal \\n and |, and drops empty parts", () => {
    expect(imprintFrom({ ...FULL, IMPRINT_ADDRESS: "c/o Beispiel GmbH\nMusterstraße 1\\n 12345 Beispielstadt ||" }).address).toEqual([
      "c/o Beispiel GmbH",
      "Musterstraße 1",
      "12345 Beispielstadt",
    ]);
  });

  it("trims values and treats blank ones as missing", () => {
    expect(imprintFrom({ IMPRINT_NAME: "  Erika Beispiel ", IMPRINT_ADDRESS: " | ", IMPRINT_EMAIL: "   " })).toEqual({
      name: "Erika Beispiel",
      address: null,
      email: null,
    });
  });

  it("returns nulls outside production, so the page can show placeholders", () => {
    expect(imprintFrom({})).toEqual({ name: null, address: null, email: null });
    expect(imprintFrom({ VERCEL_ENV: "preview" })).toEqual({ name: null, address: null, email: null });
  });

  it("fails a production build and names every missing variable", () => {
    expect(() => imprintFrom({ VERCEL_ENV: "production" })).toThrow(
      /IMPRINT_NAME, IMPRINT_ADDRESS, IMPRINT_EMAIL must be set/,
    );
    expect(() => imprintFrom({ ...FULL, IMPRINT_ADDRESS: "|", VERCEL_ENV: "production" })).toThrow(
      /^IMPRINT_ADDRESS must be set/,
    );
  });

  it("passes a production build with all three values", () => {
    expect(imprintFrom({ ...FULL, VERCEL_ENV: "production" }).name).toBe("Erika Beispiel");
  });

  it("rejects an email that is not an address, without repeating the value", () => {
    for (const bad of ["kontakt", "kontakt@example", "a b@example.org", "<x>@example.org"]) {
      expect(() => imprintFrom({ ...FULL, IMPRINT_EMAIL: bad })).toThrow("IMPRINT_EMAIL is not an email address.");
    }
  });
});
