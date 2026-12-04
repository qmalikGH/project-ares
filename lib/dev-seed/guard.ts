// Guard for the synthetic dev seed: it may only ever write to a database on
// this machine. The only non-local database this project has is production,
// which holds a real athlete's health data — so there is deliberately no
// override flag.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export class NotLocalDatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotLocalDatabaseError";
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Throws unless every configured database URL points at this machine and the
 * process is not running on Vercel. Pure: pass `process.env`.
 */
export function assertLocalDatabase(env: Record<string, string | undefined>): void {
  if (env.VERCEL || env.VERCEL_ENV) {
    throw new NotLocalDatabaseError("Refusing to seed: running on Vercel.");
  }
  const urls: Array<[string, string | undefined]> = [
    ["DATABASE_URL", env.DATABASE_URL],
    ["DIRECT_URL", env.DIRECT_URL],
  ];
  if (!env.DATABASE_URL) {
    throw new NotLocalDatabaseError("Refusing to seed: DATABASE_URL is not set.");
  }
  for (const [name, url] of urls) {
    if (url === undefined || url === "") continue;
    const host = hostOf(url);
    if (!host || !LOCAL_HOSTS.has(host)) {
      throw new NotLocalDatabaseError(
        `Refusing to seed: ${name} does not point at localhost (host: ${host ?? "unparseable"}).`,
      );
    }
  }
}

/** The seed owns the whole database, so it refuses one that holds anyone else. */
export function assertOnlySeedUser(emails: string[], seedEmail: string): void {
  const others = emails.filter((e) => e.toLowerCase() !== seedEmail.toLowerCase());
  if (others.length > 0) {
    throw new NotLocalDatabaseError(
      `Refusing to seed: the database holds ${others.length} other user(s). Use an empty local database.`,
    );
  }
}
