// Client-side GET for the app's own API.
//
// Throws on a non-2xx status, so a page shows its error state instead of
// treating an error body ({ error: "…" }) as data and crashing on a missing
// field. Messages are user-facing and German, like the rest of the UI.
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(
      status === 401
        ? "Bitte anmelden, um diese Daten zu sehen."
        : `Daten konnten nicht geladen werden (HTTP ${status}).`,
    );
    this.name = "ApiError";
  }
}

export async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new ApiError(res.status);
  return (await res.json()) as T;
}

/** Message for a caught error, for an error state in the UI. */
export function loadErrorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "Daten konnten nicht geladen werden.";
}
