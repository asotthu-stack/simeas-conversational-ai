# Knowledge base (English) – files to upload

The project manager uploads these eight files unchanged into the ElevenLabs knowledge base of the
English agent "Nora" (scenario `emotive`, language `en`). The same files are the authoritative
source in the backend (`knowledge/emotive/`, loaded via `lib/knowledge.ts`) – both places must
match in content, so no copy, but the same file content.

| File | Document ID | Title |
| --- | --- | --- |
| `knowledge/emotive/EM-01.en.md` | `EM-01` | Who we are and what this demo is |
| `knowledge/emotive/EM-02.en.md` | `EM-02` | Appointments: rules of the demo practice |
| `knowledge/emotive/EM-03.en.md` | `EM-03` | Cases: waiting list, callback, case number |
| `knowledge/emotive/EM-04.en.md` | `EM-04` | Conversation principles: suitable and unsuitable phrasing |
| `knowledge/emotive/EM-05.en.md` | `EM-05` | Pace, repeating, pauses, interruptions |
| `knowledge/emotive/EM-06.en.md` | `EM-06` | Health topics, acute symptoms, emergencies |
| `knowledge/emotive/EM-07.en.md` | `EM-07` | Real data, real requests, topics outside the demo |
| `knowledge/emotive/EM-08.en.md` | `EM-08` | Transparency: AI, speaking style, no recognition, no recording |

Notes:
- The YAML header is part of the file and can be uploaded with it. The `tags` are deliberately the
  same as in the German version (as for all other `*.en.md` articles).
- There is no tool `emotive_search_knowledge`; the articles are used exclusively via the agent's
  ElevenLabs knowledge base. The backend loads them for consistency checks and
  `searchKnowledge("emotive", …)` (filtered by session language).
- German version: `agents/emotive/knowledge.md`. Hungarian version (E15-09c): `agents/emotive/knowledge.hu.md`.
