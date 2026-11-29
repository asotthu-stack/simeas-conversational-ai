# Wissensbasis – hochzuladende Dateien

Der Projektmanager lädt diese zehn Dateien unverändert in die ElevenLabs-Wissensbasis des
Agenten "Lena" (Szenario `hotel`). Dieselben Dateien sind die maßgebliche Quelle im Backend
(`knowledge/hotel/`, geladen über `lib/knowledge.ts`) – beide Stellen müssen inhaltlich
übereinstimmen, deshalb keine Kopie, sondern derselbe Dateiinhalt.

| Datei | Dokument-ID | Titel |
| --- | --- | --- |
| `knowledge/hotel/HT-01.md` | `HT-01` | Hotelprofil, fiktive Lage, Zielgruppen und Demo-Hinweis |
| `knowledge/hotel/HT-02.md` | `HT-02` | Vier Zimmerkategorien, Belegung, Bettenbeschreibung und Unterschiede |
| `knowledge/hotel/HT-03.md` | `HT-03` | Ausstattung, Aufzug, Sauna, Bistro, WLAN und nicht vorhandene Angebote |
| `knowledge/hotel/HT-04.md` | `HT-04` | Check-in/-out, späte Anreise, Gepäckaufbewahrung |
| `knowledge/hotel/HT-05.md` | `HT-05` | Frühstückszeiten, Altersgruppen und optionale Frühstücksbuchung |
| `knowledge/hotel/HT-06.md` | `HT-06` | Parken, Fahrradraum, Kapazitätsprüfung |
| `knowledge/hotel/HT-07.md` | `HT-07` | Reservierung, Bestätigung, Stornierungs- und Umbuchungsregeln |
| `knowledge/hotel/HT-08.md` | `HT-08` | Familien, Kinderalter und Belegungsgrenzen |
| `knowledge/hotel/HT-09.md` | `HT-09` | Konkrete Zugänglichkeitsmerkmale und Umgang mit individuellen Rückfragen |
| `knowledge/hotel/HT-10.md` | `HT-10` | Gästewünsche, Late Check-out als Anfrage, menschliche Übergabe |

Hinweise für den Upload:
- Die YAML-Kopfzeile (`id`, `version`, `language`, `valid_from`, `title`, `tags`, ggf.
  `rules`) ist Teil der Datei und kann mit hochgeladen werden; ElevenLabs behandelt sie als
  Text, sie stört die Antwortqualität nicht, hilft aber beim Wiedererkennen der Version.
- Bei einer inhaltlichen Änderung immer auf **beiden** Seiten aktualisieren: Datei im Repo
  (`version`/`valid_from` erhöhen) **und** die ElevenLabs-Wissensbasis neu hochladen – sonst
  driften Backend-Konsistenzprüfung (`lib/scenario-rules.ts` `SCENARIO_RULE_CONSTANTS.hotel`)
  und das, was der Agent tatsächlich vorliest, auseinander.
- Keine aktuelle Belegung, keine Gästedaten und keine Zahlungsdaten gehören in diese Dateien
  (siehe `HT-07`) – Verfügbarkeit, Preise einer konkreten Anfrage und Buchungen kommen immer aus
  den sieben Werkzeugen, nie aus der Wissensbasis.
