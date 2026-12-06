import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CodeXml } from "lucide-react";

import { db } from "@/lib/db/client";
import { getCurrentUserIdOrNull } from "@/lib/auth/current-user";
import { isPublicViewEnabled } from "@/lib/auth/public-view";

export const dynamic = "force-dynamic";

const REPO_URL = "https://github.com/qmalikGH/project-ares";

export const metadata: Metadata = {
  title: "Project Ares – KI-Trainingscoach mit Garmin-Daten",
  description:
    "Persönliche Trainings-App: Garmin-Daten, eine regelbasierte Trainings-Engine und ein KI-Coach mit Tool-Use. Öffentlich lesbar, mit echten Trainingsdaten.",
  openGraph: {
    title: "Project Ares – KI-Trainingscoach mit Garmin-Daten",
    description:
      "Garmin-Daten → Erholungs- und Belastungsmodelle → täglich angepasster Trainingsplan, dazu ein KI-Coach mit Tool-Use.",
    type: "website",
    locale: "de_DE",
  },
};

export default async function Home() {
  const userId = await getCurrentUserIdOrNull();

  if (userId) {
    // Resolve DB lookup outside the redirect call so preview deploys (no
    // DATABASE_URL) fall through to /today instead of crashing the server
    // render. NB: redirect() throws NEXT_REDIRECT internally — never wrap it
    // in try/catch, the throw must bubble to Next.js.
    let needsOnboarding = false;
    try {
      const goal = await db.goal.findFirst({
        where: { userId, status: "active" },
        orderBy: { createdAt: "desc" },
      });
      if (!goal) needsOnboarding = true;
    } catch {
      // DB unavailable — skip onboarding check, fall through to /today.
    }
    if (needsOnboarding) redirect("/onboarding");
    redirect("/today");
  }

  // proxy.ts only lets a visitor reach "/" with the public view on; this is
  // the same check again for the page itself.
  if (!isPublicViewEnabled()) redirect("/login");

  return <Landing />;
}

const PILLARS: { label: string; title: string; text: string }[] = [
  {
    label: "Datenstrecke",
    title: "Von der Uhr in den Plan",
    text:
      "Jede Nacht holt ein Cron-Job HRV, Schlaf, Ruhepuls, Body Battery und Aktivitäten von Garmin, ordnet Läufe und Krafteinheiten den geplanten Sessions zu und schickt am Vorabend den nächsten Lauf als strukturiertes Workout zurück auf die Uhr.",
  },
  {
    label: "Modelle",
    title: "Erholung, Belastung, Leistung",
    text:
      "Readiness als Abweichung von der persönlichen Baseline, Belastung als TRIMP/sRPE mit ACWR, Laufleistung als VDOT, der sich aus echten Läufen nachkalibriert. Ein Session-Modulator passt die geplante Einheit nach fester Regelreihenfolge an.",
  },
  {
    label: "KI-Coach",
    title: "Claude mit Tool-Use",
    text:
      "Der Coach bekommt Plan, Workouts und Sensordaten als Kontext und kann den Plan über Tools ändern – Übung tauschen, Umfang anpassen, Einheit verschieben. Am Blockende schreibt er die Auswertung. Prompt-Caching, Kosten pro Aufruf protokolliert.",
  },
  {
    label: "Arbeitsweise",
    title: "Gebaut mit KI-Agenten",
    text:
      "Aufträge entstehen als GitHub-Issues, ein Coding-Agent setzt sie um, abgenommen wird im Issue. Die Engine besteht aus reinen Funktionen; über 1.800 automatisierte Tests halten ihre Regeln fest.",
  },
];

const STACK = ["Next.js 16", "TypeScript", "PostgreSQL · Prisma", "Vercel Cron", "Anthropic API", "Garmin Connect"];

function Landing() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-6 pb-16 pt-[max(env(safe-area-inset-top,0px),1.5rem)]">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Image src="/icons/icon-192.png" alt="" width={28} height={28} className="rounded-md" priority />
          <span className="text-sm font-semibold tracking-[-0.01em]">Project Ares</span>
        </div>
        <Link
          href="/login"
          className="text-xs text-[var(--color-foreground-tertiary)] transition-colors hover:text-[var(--color-foreground)]"
        >
          Anmelden
        </Link>
      </header>

      <section className="pt-16 sm:pt-24">
        <p className="label">Persönliches Projekt · läuft auf echten Daten</p>
        <h1 className="mt-4 text-[32px] font-semibold leading-[1.12] tracking-[-0.025em] sm:text-[44px]">
          Ein Trainingscoach, der jeden Morgen aus Uhrdaten den Plan anpasst.
        </h1>
        <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-[var(--color-foreground-secondary)]">
          Project Ares verbindet eine Garmin-Uhr mit einer regelbasierten Trainings-Engine und einem
          KI-Coach. Aus Erholungs- und Belastungswerten entsteht jeden Tag die passende Einheit – Laufen
          und Kraft, über einen periodisierten 20-Wochen-Plan.
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/today" className="btn-primary flex items-center justify-center gap-2 sm:w-auto sm:px-7">
            App ansehen
            <ArrowRight className="h-4 w-4" />
          </Link>
          <a
            href={REPO_URL}
            className="flex h-[52px] items-center justify-center gap-2 rounded-full border px-7 text-[15px] font-medium transition-colors hover:bg-white/[0.06]"
            style={{ borderColor: "var(--color-border-strong)" }}
          >
            <CodeXml className="h-4 w-4" />
            Code auf GitHub
          </a>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-[var(--color-foreground-tertiary)]">
          Die App zeigt echte Trainingsdaten und ist nur lesbar. Ändern kann sie nur der angemeldete
          Athlet; Einstellungen bleiben privat.
        </p>
      </section>

      <section className="mt-20">
        <p className="label">Was dahinter steckt</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {PILLARS.map((p) => (
            <article
              key={p.label}
              className="rounded-xl border p-5"
              style={{ borderColor: "var(--color-border)", background: "var(--color-surface)" }}
            >
              <p className="label" style={{ color: "var(--color-session-threshold)" }}>
                {p.label}
              </p>
              <h2 className="mt-2 text-[17px] font-semibold tracking-[-0.01em]">{p.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--color-foreground-secondary)]">{p.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="mt-12">
        <p className="label">Stack</p>
        <ul className="mt-3 flex flex-wrap gap-2">
          {STACK.map((s) => (
            <li
              key={s}
              className="rounded-full border px-3 py-1 font-mono text-[11px] text-[var(--color-foreground-secondary)]"
              style={{ borderColor: "var(--color-border)" }}
            >
              {s}
            </li>
          ))}
        </ul>
      </section>

      <footer
        className="mt-16 flex flex-wrap gap-x-5 gap-y-2 border-t pt-6 text-xs text-[var(--color-foreground-tertiary)]"
        style={{ borderColor: "var(--color-rule)" }}
      >
        <Link href="/impressum" className="transition-colors hover:text-[var(--color-foreground)]">
          Impressum
        </Link>
        <Link href="/impressum#datenschutz" className="transition-colors hover:text-[var(--color-foreground)]">
          Datenschutz
        </Link>
        <a href={REPO_URL} className="transition-colors hover:text-[var(--color-foreground)]">
          GitHub
        </a>
      </footer>
    </main>
  );
}
