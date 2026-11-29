import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import de from "../../src/i18n/de.json";
import en from "../../src/i18n/en.json";
import hu from "../../src/i18n/hu.json";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..", "..");

/**
 * Auftrag E15-04a: Die `emotive_*`-Schritte sind echt zugeordnet (`real-scenario/emotive/data.ts`).
 * Seit E15-09b (en) und E15-09c (hu) sind die Schrittbezeichnungen übersetzt; `emotive/data.ts`
 * steht deshalb mit in der Liste des zweiten Tests ("unterscheidet sich von de").
 *
 * Auftrag E10-02b/E10-02b2 §3: die Prozessansicht (`RealWorkflowTimeline`) übersetzt die
 * Hauptzeile je Schritt über `stepLabelKey(event.stepId, extra)` - ein `stepId`, der in keiner
 * der vier Zuordnungstabellen (Shop `STEP_LABEL_KEYS` + drei `*_STEP_LABEL_KEYS`) vorkommt, fällt
 * auf "shop.flow.step.unknown" zurück (sprachneutral uninformativ, aber nie deutscher Text). Die
 * eigentliche Übersetzungsvollständigkeit (jeder Schlüssel in de.json auch in en.json, nicht
 * leer) prüft bereits `test/i18n-completeness.test.ts` generisch über alle Schlüssel - hier geht
 * es nur um die Abdeckung der `stepId`-Zuordnung selbst.
 */
function collectStepIdsFromWorkflows(): Set<string> {
  const ids = new Set<string>();
  for (const file of readdirSync(join(REPO_ROOT, "workflows"))) {
    if (!file.endsWith(".json")) continue;
    const content = readFileSync(join(REPO_ROOT, "workflows", file), "utf-8");
    for (const match of content.matchAll(/stepId['"]?\s*:\s*['"]([a-zA-Z_]+)['"]/g)) {
      ids.add(match[1]);
    }
  }
  return ids;
}

function collectStepIdsFromApi(): Set<string> {
  const ids = new Set<string>();
  const dirs = [join(REPO_ROOT, "apps/api/src/routes"), join(REPO_ROOT, "apps/api/src/lib")];
  for (const dir of dirs) {
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts")) continue;
      const content = readFileSync(join(dir, file), "utf-8");
      for (const match of content.matchAll(/stepId:\s*"([a-zA-Z_]+)"/g)) {
        ids.add(match[1]);
      }
    }
  }
  return ids;
}

function collectMappedStepIds(): Set<string> {
  const ids = new Set<string>();
  const files = [
    join(REPO_ROOT, "apps/web/src/demo/real/components/RealWorkflowTimeline.tsx"),
    join(REPO_ROOT, "apps/web/src/demo/real-scenario/support/data.ts"),
    join(REPO_ROOT, "apps/web/src/demo/real-scenario/techsupport/data.ts"),
    join(REPO_ROOT, "apps/web/src/demo/real-scenario/hotel/data.ts"),
    // Auftrag E15-04a: Patientenservice (`emotive_*`-Schritte aus `apps/api/src/lib/emotive-steps.ts`).
    join(REPO_ROOT, "apps/web/src/demo/real-scenario/emotive/data.ts"),
  ];
  for (const file of files) {
    const content = readFileSync(file, "utf-8");
    for (const match of content.matchAll(/(\w+):\s*"(?:shop\.flow\.step|realScenario\.\w+\.step)\.\w+"/g)) {
      ids.add(match[1]);
    }
  }
  return ids;
}

/** Interne Selbsttest-Marke (`routes/internal.ts` `selftest_step`), erreicht nie die Prozessansicht einer echten Besuchersitzung. */
const KNOWN_UNMAPPED_STEP_IDS = new Set([
  "selftest_step",
]);

describe("Prozessansicht - stepId-Zuordnung (Auftrag E10-02b/E10-02b2 §3)", () => {
  it("jeder von API-Routen/Workflow-JSONs gemeldete stepId ist in einer der vier Zuordnungstabellen gelabelt", () => {
    const backendStepIds = new Set([...collectStepIdsFromWorkflows(), ...collectStepIdsFromApi()]);
    expect(backendStepIds.size).toBeGreaterThan(20);

    const mappedStepIds = collectMappedStepIds();
    expect(mappedStepIds.size).toBeGreaterThan(20);

    const unmapped = [...backendStepIds].filter((id) => !mappedStepIds.has(id) && !KNOWN_UNMAPPED_STEP_IDS.has(id));
    expect(unmapped).toEqual([]);
  });

  it("jeder in den vier Zuordnungstabellen verwendete Übersetzungsschlüssel hat in de.json/en.json/hu.json unterschiedlichen, nicht-leeren Text (keine deutsche Schrittbezeichnung auf /en/.../hu/...)", () => {
    const files = [
      join(REPO_ROOT, "apps/web/src/demo/real/components/RealWorkflowTimeline.tsx"),
      join(REPO_ROOT, "apps/web/src/demo/real-scenario/support/data.ts"),
      join(REPO_ROOT, "apps/web/src/demo/real-scenario/techsupport/data.ts"),
      join(REPO_ROOT, "apps/web/src/demo/real-scenario/hotel/data.ts"),
      join(REPO_ROOT, "apps/web/src/demo/real-scenario/emotive/data.ts"),
    ];
    const keys = new Set<string>();
    for (const file of files) {
      const content = readFileSync(file, "utf-8");
      for (const match of content.matchAll(/"((?:shop\.flow\.step|realScenario\.\w+\.step)\.\w+)"/g)) {
        keys.add(match[1]);
      }
    }
    expect(keys.size).toBeGreaterThan(20);

    const deDictionary: Record<string, string> = de;
    const enDictionary: Record<string, string> = en;
    const huDictionary: Record<string, string> = hu;
    const identicalEn = [...keys].filter((key) => deDictionary[key] && deDictionary[key] === enDictionary[key]);
    expect(identicalEn).toEqual([]);
    const identicalHu = [...keys].filter((key) => deDictionary[key] && deDictionary[key] === huDictionary[key]);
    expect(identicalHu).toEqual([]);
  });
});
