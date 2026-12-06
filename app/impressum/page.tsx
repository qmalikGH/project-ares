import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import { imprintFrom, type ImprintVar } from "@/lib/legal/imprint";

// Legal notice and privacy policy. Public without a session, also with the
// public view switched off (proxy.ts lists it next to /login). Prerendered at
// build time with the deployment's IMPRINT_* variables; a production build
// without them fails in imprintFrom(), so this page never goes live empty.
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Impressum und Datenschutz – Project Ares",
  robots: { index: false, follow: false },
};

const UPDATED = "Dezember 2026";

function NotSet({ name }: { name: ImprintVar }) {
  return <span className="text-amber-300">[nicht gesetzt: {name}]</span>;
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mt-12 scroll-mt-8">
      <h2 className="text-[22px] font-semibold tracking-[-0.015em]">{title}</h2>
      <div className="mt-4 space-y-4 text-sm leading-relaxed text-[var(--color-foreground-secondary)]">{children}</div>
    </section>
  );
}

function Sub({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-[15px] font-semibold text-[var(--color-foreground)]">{title}</h3>
      <div className="mt-1.5 space-y-2">{children}</div>
    </div>
  );
}

export default function ImpressumPage() {
  const imprint = imprintFrom(process.env);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-6 pb-16 pt-[max(env(safe-area-inset-top,0px),1.5rem)]">
      <header className="flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <Image src="/icons/icon-192.png" alt="" width={28} height={28} className="rounded-md" />
          <span className="text-sm font-semibold tracking-[-0.01em]">Project Ares</span>
        </Link>
        <Link
          href="/"
          className="text-xs text-[var(--color-foreground-tertiary)] transition-colors hover:text-[var(--color-foreground)]"
        >
          Zur Startseite
        </Link>
      </header>

      <Section id="impressum" title="Impressum">
        <p className="label">Angaben nach § 5 DDG und § 18 Abs. 1 MStV</p>
        <address className="not-italic text-[15px] leading-relaxed text-[var(--color-foreground)]">
          {imprint.name ?? <NotSet name="IMPRINT_NAME" />}
          <br />
          {imprint.address ? (
            imprint.address.map((line, i) => (
              <span key={i}>
                {line}
                <br />
              </span>
            ))
          ) : (
            <>
              <NotSet name="IMPRINT_ADDRESS" />
              <br />
            </>
          )}
          <br />
          E-Mail:{" "}
          {imprint.email ? (
            <a href={`mailto:${imprint.email}`} className="underline underline-offset-2">
              {imprint.email}
            </a>
          ) : (
            <NotSet name="IMPRINT_EMAIL" />
          )}
        </address>
        <p>Project Ares ist ein privates, nicht kommerzielles Projekt.</p>
      </Section>

      <Section id="datenschutz" title="Datenschutzerklärung">
        <Sub title="Verantwortlich">
          <p>Verantwortlich im Sinne der DSGVO ist die im Impressum genannte Person.</p>
        </Sub>

        <Sub title="Kurz gesagt">
          <p>
            Wer diese Seite ohne Anmeldung besucht, bekommt keine Cookies; im Browser wird nichts gespeichert. Es
            gibt keine Analyse- oder Tracking-Dienste, keine Formulare für Besucher und keine Inhalte, die von
            anderen Anbietern geladen werden. Verarbeitet werden nur die Daten, die beim Aufruf jeder Website
            technisch anfallen, und zwar beim Hosting-Anbieter.
          </p>
        </Sub>

        <Sub title="Hosting">
          <p>
            Die Seite wird von Vercel Inc. (USA) bereitgestellt. Beim Aufruf verarbeitet Vercel technisch
            notwendige Daten: IP-Adresse, Datum und Uhrzeit, die aufgerufene Adresse, die zuvor besuchte Seite
            (Referrer) sowie Angaben zu Browser und Gerät. Das dient der Auslieferung der Seite und ihrer
            Sicherheit. Rechtsgrundlage ist das berechtigte Interesse an einem stabilen und sicheren Betrieb
            (Art. 6 Abs. 1 lit. f DSGVO).
          </p>
          <p>
            Vercel verarbeitet Daten auch in den USA. Vercel Inc. ist nach dem EU-U.S. Data Privacy Framework
            zertifiziert, für das ein Angemessenheitsbeschluss der EU-Kommission besteht (Art. 45 DSGVO). Wie lange
            Vercel diese Daten speichert, steht in der{" "}
            <a href="https://vercel.com/legal/privacy-policy" className="underline underline-offset-2">
              Datenschutzerklärung von Vercel
            </a>
            .
          </p>
        </Sub>

        <Sub title="Gezeigte Daten">
          <p>
            Die App zeigt Trainings-, Schlaf- und Gesundheitsdaten der im Impressum genannten Person, die sie selbst
            veröffentlicht. Ohne Anmeldung lassen sich die Seiten nur lesen; über Besucher wird in der Datenbank
            der App nichts gespeichert.
          </p>
        </Sub>

        <Sub title="Anmeldung, Garmin und KI-Coach">
          <p>
            Anmelden kann sich nur die im Impressum genannte Person. Danach setzt die Seite ein Sitzungs-Cookie
            und speichert die Zeitzone des Geräts im Browser; beides ist für die Funktion erforderlich (§ 25 Abs. 2
            Nr. 2 TDDDG).
          </p>
          <p>
            Die Trainingsdaten kommen von einer Garmin-Uhr, der KI-Coach nutzt die API von Anthropic. Beides
            geschieht nur für die angemeldete Person. Besucher lösen keine Anfragen an Garmin oder Anthropic aus,
            und es werden keine Daten von Besuchern dorthin übertragen.
          </p>
        </Sub>

        <Sub title="Links zu anderen Seiten">
          <p>
            Links, etwa zum Quellcode auf GitHub, führen auf Seiten anderer Anbieter. Deren Datenschutzbestimmungen
            gelten erst, wenn Sie den Link anklicken.
          </p>
        </Sub>

        <Sub title="Ihre Rechte">
          <p>
            Sie haben das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17),
            Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch gegen die
            Verarbeitung (Art. 21). Wenden Sie sich dafür an die E-Mail-Adresse im Impressum. Außerdem können Sie
            sich bei einer Datenschutz-Aufsichtsbehörde beschweren (Art. 77 DSGVO).
          </p>
        </Sub>

        <p className="text-xs text-[var(--color-foreground-tertiary)]">Stand: {UPDATED}</p>
      </Section>
    </main>
  );
}
