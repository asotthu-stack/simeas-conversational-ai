# Wissensbasis – hochzuladende Dateien

Der Projektmanager lädt diese acht Dateien unverändert in die ElevenLabs-Wissensbasis des
Agenten "Mara" (Szenario `support`). Dieselben Dateien sind die maßgebliche Quelle im
Backend (`knowledge/support/`, geladen über `lib/knowledge.ts`) – beide Stellen müssen
inhaltlich übereinstimmen, deshalb keine Kopie, sondern derselbe Dateiinhalt.

| Datei | Dokument-ID | Titel |
| --- | --- | --- |
| `knowledge/support/SV-01.md` | `SV-01` | Firmenprofil, Servicegebiet und Rolle des Agenten |
| `knowledge/support/SV-02.md` | `SV-02` | Die drei Standardpakete |
| `knowledge/support/SV-03.md` | `SV-03` | Einsatzzeiten, Slotraster und Umbuchungsregeln |
| `knowledge/support/SV-04.md` | `SV-04` | Reklamation und einmalige Nachbesserung |
| `knowledge/support/SV-05.md` | `SV-05` | Ablauf eines Gesprächs mit Mara |
| `knowledge/support/SV-06.md` | `SV-06` | Preisregeln und Vertragskunden |
| `knowledge/support/SV-07.md` | `SV-07` | Zugang zum Objekt und Vorbereitung |
| `knowledge/support/SV-08.md` | `SV-08` | Nicht unterstützte Anliegen und menschliche Übergabe |

Hinweise für den Upload:
- Die YAML-Kopfzeile (`id`, `version`, `language`, `valid_from`, `title`, `tags`, ggf.
  `rules`) ist Teil der Datei und kann mit hochgeladen werden; ElevenLabs behandelt sie als
  Text, sie stört die Antwortqualität nicht, hilft aber beim Wiedererkennen der Version.
- Bei einer inhaltlichen Änderung immer auf **beiden** Seiten aktualisieren: Datei im Repo
  (`version`/`valid_from` erhöhen) **und** die ElevenLabs-Wissensbasis neu hochladen – sonst
  driften Backend-Konsistenzprüfung (`lib/scenario-rules.ts` `SCENARIO_RULE_CONSTANTS.support`)
  und das, was der Agent tatsächlich vorliest, auseinander.
- Reale Kontaktdaten, Zugangscodes oder Schlüsseltresorcodes gehören nie in diese Dateien
  (siehe `SV-01`/`SV-07`).
