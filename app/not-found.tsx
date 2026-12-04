import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-24">
      <p className="label">404</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-[-0.02em]">Diese Seite gibt es nicht.</h1>
      <p className="mt-3 text-sm leading-relaxed text-[var(--color-foreground-secondary)]">
        Vielleicht ein alter Link oder ein Tippfehler in der Adresse.
      </p>
      <Link href="/" className="mt-8 self-start text-sm text-[var(--color-foreground-secondary)] underline underline-offset-4 hover:text-[var(--color-foreground)]">
        Zur Startseite →
      </Link>
    </main>
  );
}
