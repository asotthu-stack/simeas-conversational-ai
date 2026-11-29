// Auftrag E10-01c Teil D1: erzeugt `dist/en/index.html` aus dem bereits gebauten `dist/index.html`
// (nach `vite build`, Build-Variablen VITE_PUBLIC_BASE_URL/VITE_ROBOTS_CONTENT sind darin schon
// ersetzt) - nur `lang`, Titel/Beschreibung, `og:locale`/`og:url`/`og:image` werden auf die
// englische Fassung umgeschrieben, alles andere (robots, Favicons, Skript-Tag mit den gehashten
// Asset-Pfaden) bleibt unverändert, da `/assets/...`-Pfade wurzelrelativ sind und auch unter
// `/en/` auflösen. Aufruf: node scripts/build-en-index.mjs (nach `vite build`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(SCRIPT_DIR, "..");
const DIST_DIR = path.join(WEB_ROOT, "dist");
const SRC_PATH = path.join(DIST_DIR, "index.html");

const EN_TITLE = "SIMEAS – Voice assistants that get things done";
const EN_DESCRIPTION =
  "Live demo of conversational AI: five AI voice assistants book, order and resolve requests – with the processes behind them made visible. A project by Andreas Sott.";

function replaceTagContent(html, attrMatch, newContent) {
  const re = new RegExp(`(<meta ${attrMatch} content=")[^"]*("\\s*/>)`);
  if (!re.test(html)) throw new Error(`Meta-Tag nicht gefunden (dist/index.html fehlt oder Struktur hat sich geändert): ${attrMatch}`);
  return html.replace(re, `$1${newContent}$2`);
}

function transformTagContent(html, attrMatch, transform) {
  const re = new RegExp(`(<meta ${attrMatch} content=")([^"]*)("\\s*/>)`);
  const match = re.exec(html);
  if (!match) throw new Error(`Meta-Tag nicht gefunden (dist/index.html fehlt oder Struktur hat sich geändert): ${attrMatch}`);
  return html.replace(re, `$1${transform(match[2])}$3`);
}

if (!existsSync(SRC_PATH)) {
  console.error(`${path.relative(WEB_ROOT, SRC_PATH)} nicht gefunden - erst "vite build" ausführen.`);
  process.exit(1);
}

let html = readFileSync(SRC_PATH, "utf8");

if (!html.includes('<html lang="de">')) {
  throw new Error('<html lang="de"> nicht gefunden - dist/index.html-Struktur hat sich geändert.');
}
html = html.replace('<html lang="de">', '<html lang="en">');

if (!/<title>[^<]*<\/title>/.test(html)) {
  throw new Error("<title> nicht gefunden.");
}
html = html.replace(/<title>[^<]*<\/title>/, `<title>${EN_TITLE}</title>`);

html = replaceTagContent(html, 'name="description"', EN_DESCRIPTION);
html = replaceTagContent(html, 'property="og:locale"', "en_GB");
html = replaceTagContent(html, 'property="og:title"', EN_TITLE);
html = replaceTagContent(html, 'property="og:description"', EN_DESCRIPTION);
// Startseite ist "/" (de) bzw. "/en" (en, siehe apps/web/src/i18n/routes.ts ROUTE_PATHS.en.home) -
// og:url enthält immer "<BASE_URL>/" (ein Schrägstrich), daraus wird "<BASE_URL>/en".
html = transformTagContent(html, 'property="og:url"', (value) => (value.endsWith("/") ? `${value}en` : `${value}/en`));
html = transformTagContent(html, 'property="og:image"', (value) => {
  if (!value.endsWith("og-image.png")) throw new Error(`og:image endet nicht auf og-image.png: ${value}`);
  return value.replace(/og-image\.png$/, "og-image-en.png");
});

const outDir = path.join(DIST_DIR, "en");
mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, "index.html");
writeFileSync(outPath, html);
console.log(`${path.relative(WEB_ROOT, outPath)} erzeugt aus ${path.relative(WEB_ROOT, SRC_PATH)}.`);
