// Auftrag E11-01b §2: erzeugt `dist/hu/index.html` aus dem bereits gebauten `dist/index.html`
// (nach `vite build`, Build-Variablen VITE_PUBLIC_BASE_URL/VITE_ROBOTS_CONTENT sind darin schon
// ersetzt) - analog zu `scripts/build-en-index.mjs`: nur `lang`, Titel/Beschreibung,
// `og:locale`/`og:url`/`og:image` werden auf die ungarische Fassung umgeschrieben, alles andere
// (robots, Favicons, Skript-Tag mit den gehashten Asset-Pfaden) bleibt unverändert, da
// `/assets/...`-Pfade wurzelrelativ sind und auch unter `/hu/` auflösen. Titel/Beschreibung aus
// `Docs/Ungarisch-Entwurf/mailtexte-hu.md` §2 (identisch mit `hu.json` `meta.home.title`/
// `.description`). Aufruf: node scripts/build-hu-index.mjs (nach `vite build`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(SCRIPT_DIR, "..");
const DIST_DIR = path.join(WEB_ROOT, "dist");
const SRC_PATH = path.join(DIST_DIR, "index.html");

const HU_TITLE = "SIMEAS – Hangasszisztensek, amelyek elintézik az ügyeket";
const HU_DESCRIPTION =
  "Élő bemutató a konverzációs MI-ről: öt MI hangasszisztens foglal, rendel és old meg ügyeket – a mögöttük zajló folyamatokkal együtt, láthatóan. Andreas Sott projektje.";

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
html = html.replace('<html lang="de">', '<html lang="hu">');

if (!/<title>[^<]*<\/title>/.test(html)) {
  throw new Error("<title> nicht gefunden.");
}
html = html.replace(/<title>[^<]*<\/title>/, `<title>${HU_TITLE}</title>`);

html = replaceTagContent(html, 'name="description"', HU_DESCRIPTION);
html = replaceTagContent(html, 'property="og:locale"', "hu_HU");
html = replaceTagContent(html, 'property="og:title"', HU_TITLE);
html = replaceTagContent(html, 'property="og:description"', HU_DESCRIPTION);
// Startseite ist "/" (de) bzw. "/hu" (hu, siehe apps/web/src/i18n/routes.ts ROUTE_PATHS.hu.home) -
// og:url enthält immer "<BASE_URL>/" (ein Schrägstrich), daraus wird "<BASE_URL>/hu".
html = transformTagContent(html, 'property="og:url"', (value) => (value.endsWith("/") ? `${value}hu` : `${value}/hu`));
html = transformTagContent(html, 'property="og:image"', (value) => {
  if (!value.endsWith("og-image.png")) throw new Error(`og:image endet nicht auf og-image.png: ${value}`);
  return value.replace(/og-image\.png$/, "og-image-hu.png");
});

const outDir = path.join(DIST_DIR, "hu");
mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, "index.html");
writeFileSync(outPath, html);
console.log(`${path.relative(WEB_ROOT, outPath)} erzeugt aus ${path.relative(WEB_ROOT, SRC_PATH)}.`);
