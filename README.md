# SIMEAS – Conversational-AI-Showcase

Sprachassistenten, die Anliegen nicht nur beantworten, sondern erledigen: Besucher sprechen im Browser mit einem Agenten, der über definierte Werkzeuge echte Aktionen auf Demodaten auslöst. Eine Prozessansicht zeigt jeden Schritt live.

Live: [simeas.org](https://simeas.org) · Konzept, Gesprächsdesign und Betrieb: Andreas Sott

*English summary: source code of a voice-agent showcase (ElevenLabs agents, n8n workflows, Fastify/TypeScript API, PostgreSQL, React SPA). Five scenarios in German, English and Hungarian. Demo data only.*

## Was das Projekt zeigt

| Szenario | Was der Agent tut |
| --- | --- |
| Kundenservice | Anliegen aufnehmen, Fall anlegen, Rückruftermin anbieten |
| Hotelrezeption | Verfügbarkeit prüfen, Angebot rechnen, Reservierung bestätigen |
| Technischer Support | Diagnose führen, Lösung anbieten, Ticket oder Servicetermin anlegen |
| Bestellhotline | Bestand prüfen, Warenkorb ändern, Zahlung simulieren, Auftrag abschließen |
| Patientenservice | Termin finden und buchen, Anliegen aufnehmen, an einen Menschen übergeben – mit Gesprächsführung, die auf die Stimmung der Anrufenden eingeht |

Alle Szenarien arbeiten mit erfundenen, isolierten Demodaten. Oberfläche und Agenten gibt es auf Deutsch, Englisch und Ungarisch.

## Architektur

```
Browser (React-SPA)
   │  WebRTC-Sprachverbindung            │  HTTPS /api
   ▼                                     ▼
ElevenLabs-Agent ── Werkzeugaufruf ──► API (Fastify, TypeScript)
                                         │  prüft Sitzung, Berechtigung, Geschäftsregeln
                                         ├──► PostgreSQL (Drizzle ORM)
                                         └──► n8n-Workflows (signierte Webhooks)
                                                │
   Prozessansicht im Browser ◄── bestätigte Ergebnisse ──┘
```

Grundsätze:

- Der Agent darf nur fest definierte Werkzeuge aufrufen. Jede Aktion wird serverseitig geprüft, bevor sie wirksam wird.
- Die Oberfläche zeigt bestätigte Ergebnisse aus dem Backend, nicht die Behauptung des Sprachmodells.
- Dienste binden nur an `127.0.0.1` und werden über nginx veröffentlicht.
- Test- und Produktivumgebung sind getrennt, einschließlich eigener Datenbanken.

## Aufbau des Repositories

| Pfad | Inhalt |
| --- | --- |
| `apps/api` | Backend: Fastify 5, TypeScript, Drizzle ORM, Zod, pino; Sitzungen, Werkzeug-Endpunkte je Szenario, Admin-Bereich, Datenbankmigrationen |
| `apps/web` | Frontend: Vite, React 18, TypeScript; Demo-Oberfläche, Prozessansicht, Admin-Dashboard, dreisprachig |
| `packages/shared` | Gemeinsame Zod-Verträge und Typen für API und Frontend |
| `workflows` | 27 n8n-Workflows als JSON-Export, ohne Zugangsdaten |
| `agents` | Prompts, Begrüßungen und Werkzeugdefinitionen der Sprachagenten |
| `knowledge` | Wissensartikel je Szenario (Deutsch, Englisch, Ungarisch) |
| `deploy/docker` | Docker Compose für PostgreSQL und n8n, `.env.example` ohne Werte |

## Lokal starten

Voraussetzungen: Node 20.x (siehe `.nvmrc`), pnpm 9.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # Werte lokal eintragen, nie committen
pnpm dev                                 # API und SPA-Devserver mit /api-Proxy
```

Für Sprachgespräche sind eigene ElevenLabs-Agenten und eine n8n-Instanz nötig; ohne sie laufen Oberfläche, API und Tests.

## Tests

```bash
pnpm test        # Vitest in allen Workspaces
pnpm typecheck   # tsc --noEmit in allen Workspaces
```

<!-- TESTZAHLEN:START -->
Ohne Datenbank laufen 1.499 Tests (API 752, Web 660, Shared 87). Weitere 636 Datenbanktests in `apps/api` werden ohne dedizierte Testdatenbank übersprungen; ein Schutzmechanismus (`apps/api/test/db-guard.ts`) verhindert, dass sie gegen eine andere Datenbank laufen.
<!-- TESTZAHLEN:ENDE -->

## Betrieb

Das Produktivsystem läuft auf einem Linux-VPS mit systemd-Diensten hinter nginx, mit Überwachung, täglicher Sicherung samt verschlüsselter Offsite-Kopie und regelmäßigem Wiederherstellungstest. Server- und nginx-Konfiguration, Betriebsskripte und serverbezogene Dokumentation sind nicht Teil dieses Repositories.

## Datenschutz

- Keine Audioaufzeichnung; ausgewertet werden nur Transkripte und Werkzeugprotokolle.
- Qualitätsanalysen nur nach ausdrücklicher Einwilligung, mit festen Löschfristen.
- Gespräche werden beim Sprachdienst nach 30 Tagen automatisch gelöscht.

## Arbeitsweise

SIMEAS ist ein Ein-Personen-Projekt, umgesetzt mit KI-Agenten in einem festen Auftrags- und Prüfprozess.

- **Beim Autor liegen** Konzept, Anforderungen, Gesprächsdesign, Architektur- und Produktentscheidungen, die Abnahme jedes Arbeitsschritts (einschließlich Testanrufen) und jede Freigabe für den Produktivbetrieb.
- **KI-Agenten (Claude Code) übernehmen** Implementierung, Tests und Code-Review. Jeder Arbeitsschritt beginnt mit einem schriftlichen Auftrag, der Umfang, Grenzen und Prüfungen festlegt. Der ausführende Agent liefert Code, Tests und einen Bericht mit Nachweisen. Ein zweiter Agent in der Rolle des Projektmanagers prüft das Ergebnis unabhängig gegen den Auftrag (Lint, Typprüfung, Tests, Gegenprobe am Testsystem), bevor es in die Testumgebung und nach Freigabe live geht.

Verweise wie „Auftrag E7-01“ in Kommentaren beziehen sich auf diese interne Auftragsdokumentation; sie ist nicht Teil dieses Repositories.

## Über diese Fassung

Dieses Repository ist die öffentliche Fassung des privaten Arbeits-Repositories und wird daraus erzeugt (ein Commit je Veröffentlichung). Nicht enthalten sind Serverkonfiguration, Betriebsskripte und die interne Dokumentation. Die Anschrift im Impressum ist hier durch einen Platzhalter ersetzt; die gültigen Angaben stehen auf [simeas.org](https://simeas.org).

## Grenzen

SIMEAS ist ein Showcase, kein Produkt mit echten Kunden. Die Daten sind erfunden, Lastspitzen eines Massenbetriebs hat das System nicht gesehen.

## Lizenz und Nutzung

Der Quellcode ist zur Ansicht veröffentlicht. Ohne ausdrückliche Zustimmung des Autors werden keine Nutzungs-, Änderungs- oder Weitergaberechte eingeräumt; das gilt auch für Prompts, Wissensartikel, Workflows, Bilder und das Logo. Die Bilder unter `apps/web/public/media` sind KI-generiert.

Fremde Bestandteile:

- Gebündelte Schriftarten: siehe `apps/web/LICENSES.md`.
- `apps/api/data/disposable-domains.txt` stammt aus dem Projekt [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains); es gilt die dort angegebene Lizenz.
- Abhängigkeiten aus `pnpm-lock.yaml` stehen unter ihren jeweiligen Lizenzen.

## Kontakt

Andreas Sott · info@simeas.org
