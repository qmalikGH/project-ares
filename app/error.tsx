"use client";

// Error boundary for every page below the root layout. Shows no details: the
// digest is enough to find the server log entry.
import { useEffect } from "react";
import Link from "next/link";

export default function Error({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-24">
      <p className="label">Fehler</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-[-0.02em]">Da ist etwas schiefgelaufen.</h1>
      <p className="mt-3 text-sm leading-relaxed text-[var(--color-foreground-secondary)]">
        Die Seite konnte nicht geladen werden. Ein neuer Versuch hilft oft.
        {error.digest && (
          <span className="mt-2 block font-mono text-xs text-[var(--color-foreground-tertiary)]">
            Referenz: {error.digest}
          </span>
        )}
      </p>
      <div className="mt-8 flex items-center gap-6">
        <button type="button" onClick={() => unstable_retry()} className="btn-default">
          Erneut versuchen
        </button>
        <Link href="/" className="text-sm text-[var(--color-foreground-secondary)] underline underline-offset-4 hover:text-[var(--color-foreground)]">
          Zur Startseite →
        </Link>
      </div>
    </main>
  );
}
