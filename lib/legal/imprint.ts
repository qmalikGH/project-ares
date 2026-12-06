// Operator data for the legal notice (/impressum). Name, address and email come
// from the environment (Vercel project settings), so they never enter this
// public repository: an address committed once would stay in its history.
//
// The page is prerendered at build time. A production build on Vercel
// (VERCEL_ENV=production) without all three values fails here, so the live site
// never shows an empty legal notice and the previous deployment stays online.
// Every other build (preview, CI, local) gets visible placeholders.

export const IMPRINT_VARS = ["IMPRINT_NAME", "IMPRINT_ADDRESS", "IMPRINT_EMAIL"] as const;
export type ImprintVar = (typeof IMPRINT_VARS)[number];

/** The operator data; null where a variable is not set. */
export interface Imprint {
  name: string | null;
  /** One entry per line of the postal address. */
  address: string[] | null;
  email: string | null;
}

const EMAIL = /^[^\s@<>"'&]+@[^\s@<>"'&]+\.[^\s@<>"'&]+$/;

/**
 * Reads and checks the operator data. IMPRINT_ADDRESS separates its lines with
 * a line break, a literal `\n` or `|` ("Street 1 | 12345 City"). An email that
 * is not an address fails every build; the message never repeats the value.
 */
export function imprintFrom(env: Record<string, string | undefined>): Imprint {
  const value = (key: ImprintVar): string | null => env[key]?.trim() || null;

  const rawAddress = value("IMPRINT_ADDRESS");
  const lines = rawAddress
    ?.split(/\r?\n|\\n|\|/)
    .map((line) => line.trim())
    .filter(Boolean);

  const imprint: Imprint = {
    name: value("IMPRINT_NAME"),
    address: lines && lines.length > 0 ? lines : null,
    email: value("IMPRINT_EMAIL"),
  };

  const missing: ImprintVar[] = [];
  if (imprint.name === null) missing.push("IMPRINT_NAME");
  if (imprint.address === null) missing.push("IMPRINT_ADDRESS");
  if (imprint.email === null) missing.push("IMPRINT_EMAIL");
  if (missing.length > 0 && env.VERCEL_ENV === "production") {
    throw new Error(
      `${missing.join(", ")} must be set for a production build: the legal notice (/impressum) needs them. ` +
        "Set them in the Vercel project (Settings → Environment Variables, Production) and deploy again.",
    );
  }

  if (imprint.email !== null && !EMAIL.test(imprint.email)) {
    throw new Error("IMPRINT_EMAIL is not an email address.");
  }

  return imprint;
}
