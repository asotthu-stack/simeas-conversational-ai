import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EMOTIVE_WORKFLOW_IDS } from "../src/lib/n8n.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const workflowsRoot = path.join(here, "..", "..", "..", "workflows");

const FILES = ["emotive-context", "emotive-find-appointments", "emotive-book-appointment", "emotive-create-case", "emotive-request-handoff"] as const;
const WEBHOOK_KEYS: Record<(typeof FILES)[number], string> = {
  "emotive-context": "simeas/emotive/context",
  "emotive-find-appointments": "simeas/emotive/find-appointments",
  "emotive-book-appointment": "simeas/emotive/book-appointment",
  "emotive-create-case": "simeas/emotive/create-case",
  "emotive-request-handoff": "simeas/emotive/request-handoff",
};

interface WorkflowNode {
  name: string;
  type: string;
  parameters?: { jsCode?: string; url?: string; path?: string };
}
interface Workflow {
  id: string;
  name: string;
  nodes: WorkflowNode[];
}

function load(file: string): Workflow {
  return JSON.parse(readFileSync(path.join(workflowsRoot, `${file}.json`), "utf8")) as Workflow;
}

/** Liefert den Text ab `start` (Position einer öffnenden Klammer) bis zur passenden schließenden Klammer. */
function balanced(code: string, start: number): string {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth === 0) return code.slice(start, i + 1);
    }
  }
  return code.slice(start);
}

/** Alle `display:`-Ausdrücke eines Code-Knotens; die lokale `const omitEmpty = ...;`-Definition wird vorher entfernt. */
function displayExpressions(code: string): string[] {
  const withoutDefinition = code.replace(/const omitEmpty = [^;]*;/g, "");
  const result: string[] = [];
  const regex = /display\s*:\s*/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(withoutDefinition))) {
    let i = match.index + match[0].length;
    while (/[A-Za-z0-9_]/.test(withoutDefinition[i])) i++;
    if (withoutDefinition[i] === "{" || withoutDefinition[i] === "(") {
      const start = match.index + match[0].length;
      const open = withoutDefinition.indexOf(withoutDefinition[i], start);
      result.push(withoutDefinition.slice(start, open) + balanced(withoutDefinition, open));
    } else {
      const end = withoutDefinition.indexOf(";", i);
      result.push(withoutDefinition.slice(match.index + match[0].length, end === -1 ? undefined : end));
    }
  }
  return result;
}

/** Entfernt alle `omitEmpty(...)`-Aufrufe samt Argumenten; was an `null` übrig bleibt, wäre unverwahrt. */
function stripOmitEmptyCalls(expression: string): string {
  let out = expression;
  for (;;) {
    const idx = out.indexOf("omitEmpty(");
    if (idx === -1) return out;
    const inner = balanced(out, idx + "omitEmpty".length);
    out = out.slice(0, idx) + out.slice(idx + "omitEmpty".length + inner.length);
  }
}

describe("workflows/emotive-*.json (Auftrag E15-02 §3)", () => {
  it.each(FILES)("%s: Datei lädt und trägt den vorgesehenen Webhook-Pfad", (file) => {
    const workflow = load(file);
    expect(workflow.name).toBe(file);
    const webhook = workflow.nodes.find((n) => n.type === "n8n-nodes-base.webhook");
    expect(webhook?.parameters?.path).toBe(WEBHOOK_KEYS[file]);
  });

  it.each(FILES)("%s: (a) kein null in einem display-Ausdruck außerhalb von omitEmpty(...)", (file) => {
    const workflow = load(file);
    let seen = 0;
    for (const node of workflow.nodes) {
      const code = node.parameters?.jsCode;
      if (!code) continue;
      for (const expression of displayExpressions(code)) {
        seen++;
        expect(/\bnull\b/.test(stripOmitEmptyCalls(expression)), `${node.name}: ${expression}`).toBe(false);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it.each(FILES)("%s: (b) kein Postgres-Knoten", (file) => {
    const workflow = load(file);
    expect(workflow.nodes.filter((n) => /postgres/i.test(n.type))).toEqual([]);
  });

  it.each(FILES)("%s: (c) Umgebungsweiche body.env === 'prod' in jedem Rückruf-Knoten", (file) => {
    const workflow = load(file);
    const httpNodes = workflow.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest");
    expect(httpNodes.length).toBeGreaterThan(0);
    for (const node of httpNodes) {
      expect(node.parameters?.url, node.name).toContain("$('Webhook').first().json.body.env === 'prod' ? 'http://172.18.0.1/prod' : 'http://172.18.0.1'");
      expect(node.parameters?.url, node.name).toMatch(/\/api\/internal\//);
    }
  });

  it("(d) jede Workflow-ID entspricht genau einem Eintrag in EMOTIVE_WORKFLOW_IDS und umgekehrt", () => {
    const ids = FILES.map((file) => load(file).id);
    expect(new Set(ids).size).toBe(FILES.length);
    for (const id of ids) {
      expect(id).toMatch(/^[A-Za-z0-9]{16}$/);
      expect(EMOTIVE_WORKFLOW_IDS.filter((entry) => entry === id)).toHaveLength(1);
    }
    for (const entry of EMOTIVE_WORKFLOW_IDS) {
      expect(ids.filter((id) => id === entry)).toHaveLength(1);
    }
    expect(EMOTIVE_WORKFLOW_IDS).toHaveLength(FILES.length);
  });

  it("HMAC-Kanon: die canonical-Feldreihenfolge entspricht dem Kopfkommentar von routes/emotive-tools.ts", () => {
    const order: Record<(typeof FILES)[number], string[]> = {
      "emotive-context": ["sessionId", "toolCallId"],
      "emotive-find-appointments": ["sessionId", "toolCallId", "fromDate", "timeOfDay"],
      "emotive-book-appointment": ["sessionId", "toolCallId", "offerId", "slotId", "expectedVersion"],
      "emotive-create-case": ["sessionId", "toolCallId", "kind", "summary", "idempotencyKey"],
      "emotive-request-handoff": ["sessionId", "toolCallId", "note"],
    };
    for (const file of FILES) {
      const body = Object.fromEntries(order[file].map((k) => [k, `v-${k}`]));
      const code = load(file).nodes.find((n) => n.name === "Build request body")?.parameters?.jsCode ?? "";
      const run = new Function("$json", code) as (j: unknown) => Array<{ json: { bodyString: string } }>;
      const out = run({ body: { ...body, env: "test" }, headers: {} })[0].json.bodyString;
      expect(out, file).toBe(JSON.stringify(body));
    }
  });
});
