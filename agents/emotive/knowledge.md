# Wissensbasis – hochzuladende Dateien

Der Projektmanager lädt diese acht Dateien unverändert in die ElevenLabs-Wissensbasis des
Agenten "Nora" (Szenario `emotive`). Dieselben Dateien sind die maßgebliche Quelle im Backend
(`knowledge/emotive/`, geladen über `lib/knowledge.ts`) – beide Stellen müssen inhaltlich
übereinstimmen, deshalb keine Kopie, sondern derselbe Dateiinhalt.

| Datei | Dokument-ID | Titel |
| --- | --- | --- |
| `knowledge/emotive/EM-01.md` | `EM-01` | Wer wir sind und was diese Demo ist |
| `knowledge/emotive/EM-02.md` | `EM-02` | Termine: Regeln der Demo-Praxis |
| `knowledge/emotive/EM-03.md` | `EM-03` | Vorgänge: Nachrückliste, Rückruf, Vorgangsnummer |
| `knowledge/emotive/EM-04.md` | `EM-04` | Gesprächsprinzipien: geeignete und ungeeignete Formulierungen |
| `knowledge/emotive/EM-05.md` | `EM-05` | Tempo, Wiederholen, Pausen, Unterbrechungen |
| `knowledge/emotive/EM-06.md` | `EM-06` | Gesundheitsthemen, akute Beschwerden, Notfall |
| `knowledge/emotive/EM-07.md` | `EM-07` | Echte Daten, echte Anliegen, Themen außerhalb der Demo |
| `knowledge/emotive/EM-08.md` | `EM-08` | Transparenz: KI, Sprechweise, keine Erkennung, keine Aufnahme |

Hinweise:
- Die YAML-Kopfzeile ist Teil der Datei und kann mit hochgeladen werden.
- Es gibt kein Werkzeug `emotive_search_knowledge`; die Artikel werden ausschließlich über die
  ElevenLabs-Wissensbasis des Agenten genutzt. Das Backend lädt sie für Konsistenzprüfung und
  `searchKnowledge("emotive", …)`.
- Diese Liste nennt die deutschen Fassungen (`language: de`). Die englischen Fassungen
  (`EM-0x.en.md`, E15-09b) stehen in `agents/emotive/knowledge.en.md`, die ungarischen
  (`EM-0x.hu.md`, E15-09c) in `agents/emotive/knowledge.hu.md`.
