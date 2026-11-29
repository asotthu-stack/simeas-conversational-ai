#!/usr/bin/env node
// Auftrag E11-02b §3: exportiert die ungarischen Wissensdokumente (`knowledge/<szenario>/<ID>.hu.md`)
// als reine Textdateien nach `Docs/Wissensbasis-HU/<ID>.txt` (ohne Frontmatter, Titel als erste
// Zeile) - der Projektmanager laedt sie selbst bei ElevenLabs hoch. Keine Aenderung an ElevenLabs,
// kein Netzwerkzugriff, nur lokale Dateien.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "..");
const knowledgeDir = path.join(repoRoot, "knowledge");
const outDir = path.join(repoRoot, "Docs", "Wissensbasis-HU");

function parseTitleAndBody(raw, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) {
    throw new Error(`${file}: kein Frontmatter gefunden.`);
  }
  const [, frontmatter, body] = match;
  const titleLine = frontmatter.split(/\r?\n/).find((line) => /^title:\s*/.test(line));
  if (!titleLine) {
    throw new Error(`${file}: kein "title:"-Feld im Frontmatter.`);
  }
  const title = titleLine.replace(/^title:\s*/, "").replace(/^["']|["']$/g, "");
  return { title, body: body.trim() };
}

mkdirSync(outDir, { recursive: true });

const scenarios = readdirSync(knowledgeDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

let count = 0;
for (const scenario of scenarios) {
  const scenarioDir = path.join(knowledgeDir, scenario);
  const files = readdirSync(scenarioDir).filter((name) => name.endsWith(".hu.md"));
  for (const fileName of files) {
    const filePath = path.join(scenarioDir, fileName);
    const id = fileName.replace(/\.hu\.md$/, "");
    const raw = readFileSync(filePath, "utf8");
    const { title, body } = parseTitleAndBody(raw, filePath);
    const outPath = path.join(outDir, `${id}.txt`);
    writeFileSync(outPath, `${title}\n\n${body}\n`, "utf8");
    count += 1;
  }
}

console.log(`${count} ungarische Wissensdokumente nach ${path.relative(repoRoot, outDir)}/ exportiert.`);
