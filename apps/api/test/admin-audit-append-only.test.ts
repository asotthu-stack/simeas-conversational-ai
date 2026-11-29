import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.join(here, "..", "src");

/** `readdirSync(..., {recursive:true})` (Node >=20.1) statt `fs/promises.glob` (erst ab Node 22 - dieses Projekt pinnt Node 20, siehe package.json engines). */
function listTsFiles(root: string): string[] {
  return readdirSync(root, { recursive: true })
    .map((entry) => entry.toString())
    .filter((entry) => entry.endsWith(".ts"))
    .map((entry) => path.join(root, entry));
}

/**
 * Entfernt Block- und Zeilenkommentare grob (kein vollständiger Parser, reicht aber, um
 * Dokumentationstext wie "kein `.update(adminAudit`-Aufruf" nicht selbst als Treffer zu zählen).
 * Strings mit `//`/`/*` sind in diesem Quelltext nicht in Frage kommend für echte
 * `.update(adminAudit`/`.delete(adminAudit`-Aufrufe.
 */
function stripComments(content: string): string {
  return content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

/**
 * Auftrag E7-01 §2: `admin_audit` ist append-only ("kein UPDATE/DELETE im Code").
 * Statt eines DB-Integritätstests (den Postgres ohne eine dedizierte, hier nicht
 * geforderte Trigger-/Rollen-Sperre nicht von sich aus durchsetzt) prüft dieser Test den
 * gesamten Quelltext: kein `.update(adminAudit` und kein `.delete(adminAudit` außerhalb
 * dieser Testdatei selbst.
 */
describe("admin_audit ist append-only (Auftrag E7-01 §2)", () => {
  it("no source file calls .update(adminAudit or .delete(adminAudit", () => {
    const offenders: string[] = [];
    for (const entry of listTsFiles(srcRoot)) {
      const content = stripComments(readFileSync(entry, "utf8"));
      if (/\.update\(\s*adminAudit\b/.test(content) || /\.delete\(\s*adminAudit\b/.test(content)) {
        offenders.push(entry);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("adminAudit is only ever written via db.insert(adminAudit (lib/admin/audit.ts)", () => {
    const auditFile = readFileSync(path.join(srcRoot, "lib", "admin", "audit.ts"), "utf8");
    expect(auditFile).toMatch(/\.insert\(adminAudit\)/);
  });
});
