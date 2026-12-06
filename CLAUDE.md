@AGENTS.md

## Coaching-Issues
Aufträge aus dem Coaching-Chat kommen als GitHub-Issues mit Label `coach`.
- Bei Session-Start: `gh issue list --label coach --state open` prüfen und Q nennen, was offen ist.
- Branch `coach/<nr>-<slug>`, PRs nur mit `Refs #<nr>`. **Das Issue schließt der Coach nach seiner Abnahme**, nicht das Merge — sonst landet eine Abnahme in einem geschlossenen Issue.
- Abweichungen vom Briefing oder Rückfragen als Kommentar ins Issue — nicht still anders umsetzen.
- Nach jedem Merge den Vercel-Status des Commits prüfen: `gh api repos/qmalikGH/project-ares/commits/<sha>/status`. „Deployt“ erst melden, wenn der Status `success` ist **und** der Export das neue Verhalten zeigt. (#27 galt als deployt, der Production-Build war aber fehlgeschlagen.)
- Nach Merge/Deploy: `regenerate-from-now` mit Garmin-Resync, dann im Issue kommentieren, was Q prüfen soll.
- Skripte gegen Production (`scripts/*.ts` mit `.env.local`) nur aus einem sauberen `master`-Checkout mit frisch generiertem Prisma-Client: `git checkout master && git pull && npx prisma generate`. Ein Client von einem Feature-Branch kennt Spalten, die es in der Production-DB noch nicht gibt (28.11.: Abbruch mit Rollback beim Zuordnen ab 05.10.).
- Keine persönlichen Gesundheitsdaten (Gewicht, Schmerzwerte, HF-Werte) in Issues, PRs, Commits, Code-Kommentaren oder Test-Fixtures.

## Öffentliche Ansicht
`PUBLIC_VIEW=1` macht die App für Besucher ohne Sitzung lesbar (nur lesen, keine Einstellungen).
- Jede neue Seite und Route ist privat, bis sie bewusst freigegeben wird. Freigeben heißt beides: Pfad in `lib/auth/public-view.ts` eintragen **und** den GET in `publicGet()` (`lib/auth/viewer.ts`) wickeln. `tests/auth/public-routes.test.ts` prüft, dass beides zusammenpasst.
- Ein öffentlicher GET schreibt nicht und ruft weder Garmin noch Anthropic auf; im Besucher-Kontext wirft das (`lib/auth/visitor-context.ts`). Schreibende Nebenwirkungen nur hinter `isOwner`.
- Neue Felder mit Freitext oder Garmin-IDs: prüfen, ob sie für Besucher ausgeblendet werden müssen (`lib/auth/redact.ts`).
- Einstellungen, Admin, Debug und Garmin-Routen werden nie öffentlich.
- Screenshots und Demos nur aus `npm run seed:dev` (erfundene Daten), nie aus Production.
- `/impressum` (Impressum und Datenschutz) ist immer öffentlich, wie `/login`. Name, Anschrift und E-Mail kommen nur aus den Vercel-Variablen `IMPRINT_NAME`, `IMPRINT_ADDRESS`, `IMPRINT_EMAIL`, nie ins Repo. Wer etwas einbaut, das Besucherdaten verarbeitet (Cookies, Analytics, externe Inhalte, Formulare), passt die Datenschutzerklärung in `app/impressum/page.tsx` im selben PR an.
