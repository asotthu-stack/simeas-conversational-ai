# Wissensbasis – hochzuladende Dateien

Der Projektmanager lädt diese zehn Dateien unverändert in die ElevenLabs-Wissensbasis des
Agenten "Alex" (Szenario `techsupport`). Dieselben Dateien sind die maßgebliche Quelle im
Backend (`knowledge/techsupport/`, geladen über `lib/knowledge.ts`) – beide Stellen müssen
inhaltlich übereinstimmen, deshalb keine Kopie, sondern derselbe Dateiinhalt.

| Datei | Dokument-ID | Titel |
| --- | --- | --- |
| `knowledge/techsupport/TS-01.md` | `TS-01` | Anbieter, Demo-Kennzeichnung, Aufgaben und Grenzen des Agenten |
| `knowledge/techsupport/TS-02.md` | `TS-02` | Hub H1: Funktionen und Zustandsanzeigen |
| `knowledge/techsupport/TS-03.md` | `TS-03` | Node N1: Verbindung zum Hub, Standort und LED-Anzeigen |
| `knowledge/techsupport/TS-04.md` | `TS-04` | Diagnosebaum „schwaches Signal“ (SIM-W01) |
| `knowledge/techsupport/TS-05.md` | `TS-05` | Diagnosebaum „Knoten reagiert nicht“ (SIM-N02) |
| `knowledge/techsupport/TS-06.md` | `TS-06` | Diagnosebaum „bekannte Anschlussstörung“ (SIM-U03) |
| `knowledge/techsupport/TS-07.md` | `TS-07` | Verbindungsausfall von langsamem WLAN unterscheiden |
| `knowledge/techsupport/TS-08.md` | `TS-08` | Rückruf- und Eskalationsregeln, Supportzeiten |
| `knowledge/techsupport/TS-09.md` | `TS-09` | Grenzen: keine Passwörter, kein Fernzugriff, kein Werksreset |
| `knowledge/techsupport/TS-10.md` | `TS-10` | Übersicht der drei fiktiven Diagnosecodes |

Hinweise für den Upload:
- Die YAML-Kopfzeile (`id`, `version`, `language`, `valid_from`, `title`, `tags`, ggf.
  `rules`) ist Teil der Datei und kann mit hochgeladen werden; ElevenLabs behandelt sie als
  Text, sie stört die Antwortqualität nicht, hilft aber beim Wiedererkennen der Version.
- Bei einer inhaltlichen Änderung immer auf **beiden** Seiten aktualisieren: Datei im Repo
  (`version`/`valid_from` erhöhen) **und** die ElevenLabs-Wissensbasis neu hochladen – sonst
  driften Backend-Konsistenzprüfung (`lib/scenario-rules.ts` `SCENARIO_RULE_CONSTANTS.techsupport`)
  und das, was der Agent tatsächlich vorliest, auseinander.
- Reale Zugangsdaten, WLAN-Schlüssel oder Passwörter gehören nie in diese Dateien (siehe `TS-09`).
- TS-04/TS-05/TS-06 enthalten die drei geforderten Diagnosebäume als nummerierte Schritte -
  beim Hochladen nicht kürzen, die Reihenfolge ist Teil der Anleitung.
