# Wissensbasis

Ablage der Wissensartikel je Szenario (Auftrag E8-01 §5, Briefing `Docs/Demobeispiele-01-03.md`
§1.3/§2.3/§3.3/§4.2). Struktur: `knowledge/<scenario>/<ID>.md`, `<scenario>` eines aus
`support|hotel|techsupport|shop|emotive` (`packages/shared/src/scenario.ts`).

Jede Datei beginnt mit einem YAML-Frontmatter-Block:

```markdown
---
id: SV-01
version: "1"
language: de
valid_from: 2026-01-01
title: Firmenprofil und Servicegebiet
tags: [firma, simulation, servicegebiet]
rules:
  reklamationsfrist_tage: 7
---

Fließtext des Dokuments (Markdown) ...
```

- `id`, `version`, `language`, `valid_from`, `title` sind Pflichtfelder.
- `tags` ist eine Stichwortliste für die Suche (`apps/api/src/lib/knowledge.ts` `searchKnowledge`).
- `rules` ist optional: Zahlwerte (Preise, Fristen), die gegen eine je Szenario registrierte
  Regelkonstante im Backend geprüft werden (`apps/api/src/lib/scenario-rules.ts`
  `SCENARIO_RULE_CONSTANTS`, `checkRuleConsistency`) - Text und Backend-Validierung dürfen nie
  auseinanderlaufen.

Der Lader (`loadKnowledgeBase`) validiert beim Start/in Tests: doppelte IDs über alle Szenarien
hinweg und fehlende Pflichtfelder lassen den Ladevorgang scheitern.

Dieses Verzeichnis ist zum Zeitpunkt von Auftrag E8-01 noch leer - die eigentlichen Dokumente
(`SV-01`…, `TS-01`…, `HT-01`…) kommen mit den jeweiligen Szenarien (E8-03/05/07). Zwei
Testfixtures liegen bewusst außerhalb dieses Verzeichnisses unter
`apps/api/test/fixtures/knowledge/`, damit sie hier keine echten Dokument-IDs vorwegnehmen.
