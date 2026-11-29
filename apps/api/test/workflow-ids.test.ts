import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as n8n from "../src/lib/n8n.js";

/**
 * Auftrag E15-03 §0 (Befund B-06): jede Datei unter `workflows/*.json` muss mit ihrer `id` in genau
 * einer Szenarioliste (`*_WORKFLOW_IDS` in `lib/n8n.ts`) stehen, und jede ID jeder Liste muss zu genau
 * einer Datei gehören - sonst fehlen Ausführungen in der Löschkette (`deleteExecutionsForSession`).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const workflowsRoot = path.join(here, "..", "..", "..", "workflows");

const files = readdirSync(workflowsRoot).filter((name) => name.endsWith(".json")).sort();
const fileIds = files.map((name) => ({ name, id: (JSON.parse(readFileSync(path.join(workflowsRoot, name), "utf8")) as { id: string }).id }));

const lists = Object.entries(n8n).filter(([key, value]) => /_WORKFLOW_IDS$/.test(key) && Array.isArray(value)) as Array<[string, readonly string[]]>;

describe("workflows/*.json und Szenario-ID-Listen (Auftrag E15-03 §0)", () => {
  it("es gibt Workflow-Dateien und Szenariolisten", () => {
    expect(fileIds.length).toBeGreaterThan(0);
    expect(lists.length).toBeGreaterThanOrEqual(5);
  });

  it.each(fileIds)("$name: id steht in genau einer Szenarioliste (genau einmal)", ({ id }) => {
    const hits = lists.flatMap(([, ids]) => ids.filter((entry) => entry === id));
    expect(hits).toHaveLength(1);
  });

  it("jede ID jeder Liste gehört zu genau einer Datei", () => {
    for (const [key, ids] of lists) {
      for (const entry of ids) {
        expect(fileIds.filter((f) => f.id === entry), `${key}: ${entry}`).toHaveLength(1);
      }
    }
  });

  it("Dateien tragen untereinander verschiedene IDs", () => {
    expect(new Set(fileIds.map((f) => f.id)).size).toBe(fileIds.length);
  });
});
