// Bild-Pipeline für Auftrag E8-13: liest die Master-PNGs aus `Assets/` (Andreas' Codex-Agenten,
// siehe `Assets/README.md` und die READMEs der Unterordner) und schreibt optimierte WebP/AVIF-
// Varianten nach `apps/web/public/media/<gruppe>/<name>-<breite>.webp`. Primärpfad: `sharp`
// (Workspace-devDependency); falls dessen Installation scheitert, ImageMagick `convert` (prüft
// dabei automatisch, ob dessen WebP-Delegate verfügbar ist - AVIF entfällt dann laut Auftrag).
// Aufruf: pnpm --filter web run build:images [assetsDir]
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(SCRIPT_DIR, "..");
const ASSETS_DIR = path.resolve(WEB_ROOT, process.argv[2] ?? process.env.SIMEAS_ASSETS_DIR ?? "../../Assets");
const MEDIA_DIR = path.join(WEB_ROOT, "public", "media");
const BRAND_DIR = path.join(WEB_ROOT, "brand");
const PUBLIC_DIR = path.join(WEB_ROOT, "public");
const BRAND_BACKGROUND = { r: 0x0b, g: 0x10, b: 0x17, alpha: 1 };

const MAX_BYTES_DEFAULT = 250 * 1024;
const MAX_BYTES_HERO_1920 = 400 * 1024;

/** Reihenfolge/Zuordnung laut `Assets/README.md`. */
const GROUPS = [
  {
    key: "hero",
    dir: "Hero",
    prefix: "simeas-hero-",
    files: ["simeas-hero-voice-flow-v1.png"],
    widths: [960, 1440, 1920],
    portrait: true,
  },
  {
    key: "closing",
    dir: "Closing",
    prefix: "simeas-closing-",
    files: ["simeas-closing-conversation-v1.png"],
    widths: [960, 1440, 1920],
    portrait: true,
  },
  {
    key: "about",
    dir: "",
    prefix: "simeas_landing_",
    files: ["simeas_landing_about.png"],
    widths: [480, 960],
    portrait: false,
  },
  {
    key: "scenario-cards",
    dir: "Scenario-Cards",
    prefix: "simeas-card-",
    widths: [320, 640, 960],
    square: true,
  },
  {
    key: "competency-cards",
    dir: "Competency-Cards",
    prefix: "simeas-competency-",
    widths: [320, 640, 960],
    square: true,
  },
  {
    key: "products",
    dir: "Products",
    prefix: "simeas-product-",
    widths: [320, 640, 960],
    square: true,
  },
];

function slugify(fileName, prefix) {
  let base = fileName.replace(/\.png$/i, "");
  if (base.startsWith(prefix)) base = base.slice(prefix.length);
  base = base.replace(/-v\d+$/i, "");
  return base;
}

function listPngFiles(dirPath) {
  return readdirSync(dirPath)
    .filter((name) => name.toLowerCase().endsWith(".png"))
    .sort();
}

function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(1)} kB`;
}

const report = [];

async function runWithSharp() {
  const { default: sharp } = await import("sharp");

  async function encodeVariant({ input, outBase, width, height, fit, maxBytes }) {
    const resizeOpts = height ? { width, height, fit: fit ?? "cover", position: "center" } : { width };
    const pipeline = () => sharp(input).resize(resizeOpts);

    for (const format of ["webp", "avif"]) {
      let quality = format === "webp" ? 80 : 58;
      const minQuality = format === "webp" ? 40 : 30;
      let buffer;
      for (;;) {
        const encoded = pipeline()[format]({ quality });
        buffer = await encoded.toBuffer();
        if (buffer.length <= maxBytes || quality <= minQuality) break;
        quality -= 8;
      }
      const outPath = `${outBase}.${format}`;
      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, buffer);
      report.push({ path: path.relative(WEB_ROOT, outPath), bytes: buffer.length, quality, overBudget: buffer.length > maxBytes });
    }
  }

  for (const group of GROUPS) {
    const sourceDir = group.dir ? path.join(ASSETS_DIR, group.dir) : ASSETS_DIR;
    const files = group.files ?? listPngFiles(sourceDir);
    const outDir = path.join(MEDIA_DIR, group.key);
    mkdirSync(outDir, { recursive: true });

    for (const file of files) {
      const input = path.join(sourceDir, file);
      const name = slugify(file, group.prefix);
      const outBase = path.join(outDir, name);
      const meta = await sharp(input).metadata();

      for (const width of group.widths) {
        const maxBytes = width === 1920 ? MAX_BYTES_HERO_1920 : MAX_BYTES_DEFAULT;
        if (group.square) {
          await encodeVariant({ input, outBase: `${outBase}-${width}`, width, height: width, fit: "cover", maxBytes });
        } else {
          await encodeVariant({ input, outBase: `${outBase}-${width}`, width, maxBytes });
        }
      }

      if (group.portrait) {
        const portraitWidth = 960;
        const portraitHeight = Math.round((portraitWidth * 4) / 3);
        await encodeVariant({
          input,
          outBase: `${outBase}-portrait`,
          width: portraitWidth,
          height: portraitHeight,
          fit: "cover",
          maxBytes: MAX_BYTES_DEFAULT,
        });
      }

      report.push({ path: `(Quelle) ${path.relative(ASSETS_DIR, input)}`, bytes: statSync(input).size, source: true, dims: `${meta.width}x${meta.height}` });
    }
  }
}

/** Kopfzeilen-Logo (1x/2x/3x bei Anzeigehöhe 32px) und Favicons aus `apps/web/brand/*.png` (Auftrag E9-03 §A). */
async function buildBrandAssets() {
  const { default: sharp } = await import("sharp");
  const logoInput = path.join(BRAND_DIR, "simeas-logo.png");
  const signetInput = path.join(BRAND_DIR, "simeas-signet.png");
  const brandOutDir = path.join(PUBLIC_DIR, "brand");
  mkdirSync(brandOutDir, { recursive: true });

  for (const heightPx of [32, 64, 96]) {
    const pipeline = sharp(logoInput).resize({ height: heightPx });
    const webpBuffer = await pipeline.clone().webp({ quality: 90 }).toBuffer();
    const pngBuffer = await pipeline.clone().png().toBuffer();
    for (const [ext, buffer] of [["webp", webpBuffer], ["png", pngBuffer]]) {
      const outPath = path.join(brandOutDir, `simeas-logo-${heightPx}.${ext}`);
      writeFileSync(outPath, buffer);
      report.push({ path: path.relative(WEB_ROOT, outPath), bytes: buffer.length });
    }
  }

  async function iconWithBackground(size, padRatio) {
    const inner = Math.round(size * (1 - padRatio * 2));
    const signetBuffer = await sharp(signetInput).resize(inner, inner).toBuffer();
    return sharp({ create: { width: size, height: size, channels: 4, background: BRAND_BACKGROUND } })
      .composite([{ input: signetBuffer, gravity: "center" }])
      .png()
      .toBuffer();
  }

  const faviconSizes = [16, 32, 48];
  const faviconPngPaths = faviconSizes.map((size) => path.join(PUBLIC_DIR, `.favicon-src-${size}.png`));
  for (const [index, size] of faviconSizes.entries()) {
    const buffer = await sharp(signetInput).resize(size, size).png().toBuffer();
    writeFileSync(faviconPngPaths[index], buffer);
    if (size === 32) {
      const faviconPngPath = path.join(PUBLIC_DIR, "favicon-32.png");
      writeFileSync(faviconPngPath, buffer);
      report.push({ path: path.relative(WEB_ROOT, faviconPngPath), bytes: buffer.length });
    }
  }
  const icoPath = path.join(PUBLIC_DIR, "favicon.ico");
  execFileSync("convert", [...faviconPngPaths, icoPath]);
  report.push({ path: path.relative(WEB_ROOT, icoPath), bytes: statSync(icoPath).size });
  for (const p of faviconPngPaths) rmSync(p);

  for (const [name, size] of [["apple-touch-icon", 180], ["icon-192", 192], ["icon-512", 512]]) {
    const buffer = await iconWithBackground(size, 0.12);
    const outPath = path.join(PUBLIC_DIR, `${name}.png`);
    writeFileSync(outPath, buffer);
    report.push({ path: path.relative(WEB_ROOT, outPath), bytes: buffer.length });
  }

  const manifest = {
    name: "SIMEAS",
    short_name: "SIMEAS",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    theme_color: "#0B1017",
    background_color: "#0B1017",
    display: "standalone",
  };
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestPath = path.join(PUBLIC_DIR, "site.webmanifest");
  writeFileSync(manifestPath, manifestJson);
  report.push({ path: path.relative(WEB_ROOT, manifestPath), bytes: Buffer.byteLength(manifestJson) });
}

/**
 * Linkvorschau-Bild (Auftrag E9-04 §B2): 1200x630, Markenhintergrund `#0B1017`, Logo plus
 * Headline-Satz in heller Schrift - mit `sharp` erzeugt (Primärpfad dieser Pipeline), kein
 * ImageMagick-Fallback (reines Vorschaubild, nicht Teil der responsiven Bild-Varianten oben).
 * Text wird über ein SVG-Overlay gerastert (sharp selbst kann keinen Text zeichnen) - Schriftart
 * absichtlich die auf dem Server installierte "Lato" mit generischem `sans-serif`-Fallback statt
 * der Marken-Webfonts (Manrope/Inter, nicht im Server-Fontconfig installiert).
 */
async function buildOgImage() {
  const { default: sharp } = await import("sharp");
  const WIDTH = 1200;
  const HEIGHT = 630;
  const logoInput = path.join(BRAND_DIR, "simeas-logo.png");
  const logoWidth = 640;
  const logoBuffer = await sharp(logoInput).resize({ width: logoWidth }).toBuffer();
  const logoLeft = Math.round((WIDTH - logoWidth) / 2);
  const logoTop = 150;

  const textSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <text x="${WIDTH / 2}" y="420" text-anchor="middle" font-family="Lato, sans-serif" font-weight="700" font-size="56" fill="#F3F6FA">Aus Gespr&#228;chen werden</text>
    <text x="${WIDTH / 2}" y="488" text-anchor="middle" font-family="Lato, sans-serif" font-weight="700" font-size="56" fill="#F3F6FA">erledigte Aufgaben.</text>
  </svg>`;

  const buffer = await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: BRAND_BACKGROUND } })
    .composite([
      { input: logoBuffer, left: logoLeft, top: logoTop },
      { input: Buffer.from(textSvg), left: 0, top: 0 },
    ])
    .png({ quality: 90 })
    .toBuffer();

  const outPath = path.join(PUBLIC_DIR, "brand", "og-image.png");
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, buffer);
  report.push({ path: path.relative(WEB_ROOT, outPath), bytes: buffer.length, overBudget: buffer.length > 200 * 1024 });
}

/**
 * Englisches Gegenstück zu `buildOgImage` (Auftrag E10-01c Teil D1): gleicher Rahmen/gleiche
 * Maße/gleiches Logo, Unterzeile "From conversations to completed tasks." auf zwei Zeilen
 * umgebrochen (wie die deutsche Fassung), damit sie bei Schriftgröße 56 in die 1200px-Breite passt.
 */
async function buildOgImageEn() {
  const { default: sharp } = await import("sharp");
  const WIDTH = 1200;
  const HEIGHT = 630;
  const logoInput = path.join(BRAND_DIR, "simeas-logo.png");
  const logoWidth = 640;
  const logoBuffer = await sharp(logoInput).resize({ width: logoWidth }).toBuffer();
  const logoLeft = Math.round((WIDTH - logoWidth) / 2);
  const logoTop = 150;

  const textSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <text x="${WIDTH / 2}" y="420" text-anchor="middle" font-family="Lato, sans-serif" font-weight="700" font-size="56" fill="#F3F6FA">From conversations to</text>
    <text x="${WIDTH / 2}" y="488" text-anchor="middle" font-family="Lato, sans-serif" font-weight="700" font-size="56" fill="#F3F6FA">completed tasks.</text>
  </svg>`;

  const buffer = await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: BRAND_BACKGROUND } })
    .composite([
      { input: logoBuffer, left: logoLeft, top: logoTop },
      { input: Buffer.from(textSvg), left: 0, top: 0 },
    ])
    .png({ quality: 90 })
    .toBuffer();

  const outPath = path.join(PUBLIC_DIR, "brand", "og-image-en.png");
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, buffer);
  report.push({ path: path.relative(WEB_ROOT, outPath), bytes: buffer.length, overBudget: buffer.length > 200 * 1024 });
}

/**
 * Ungarisches Gegenstück zu `buildOgImage` (Auftrag E11-01b §2): gleicher Rahmen/gleiche
 * Maße/gleiches Logo, Claim "A beszélgetéstől az elvégzett feladatig." (PM-Vorgabe) auf zwei
 * Zeilen umgebrochen, damit er bei Schriftgröße 56 in die 1200px-Breite passt.
 */
async function buildOgImageHu() {
  const { default: sharp } = await import("sharp");
  const WIDTH = 1200;
  const HEIGHT = 630;
  const logoInput = path.join(BRAND_DIR, "simeas-logo.png");
  const logoWidth = 640;
  const logoBuffer = await sharp(logoInput).resize({ width: logoWidth }).toBuffer();
  const logoLeft = Math.round((WIDTH - logoWidth) / 2);
  const logoTop = 150;

  const textSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <text x="${WIDTH / 2}" y="420" text-anchor="middle" font-family="Lato, sans-serif" font-weight="700" font-size="56" fill="#F3F6FA">A besz&#233;lget&#233;st&#337;l</text>
    <text x="${WIDTH / 2}" y="488" text-anchor="middle" font-family="Lato, sans-serif" font-weight="700" font-size="56" fill="#F3F6FA">az elv&#233;gzett feladatig.</text>
  </svg>`;

  const buffer = await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: BRAND_BACKGROUND } })
    .composite([
      { input: logoBuffer, left: logoLeft, top: logoTop },
      { input: Buffer.from(textSvg), left: 0, top: 0 },
    ])
    .png({ quality: 90 })
    .toBuffer();

  const outPath = path.join(PUBLIC_DIR, "brand", "og-image-hu.png");
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, buffer);
  report.push({ path: path.relative(WEB_ROOT, outPath), bytes: buffer.length, overBudget: buffer.length > 200 * 1024 });
}

function runWithImageMagick() {
  let webpSupported = false;
  try {
    const delegates = execFileSync("convert", ["-list", "delegate"], { encoding: "utf8" });
    webpSupported = /png\s*<=\s*webp/.test(delegates);
  } catch {
    // convert selbst fehlt - Abbruch weiter unten über den fehlenden Aufruf.
  }
  if (!webpSupported) {
    throw new Error("Weder sharp noch eine ImageMagick-WebP-Delegate (cwebp) verfügbar - Bildpipeline kann keine Web-Varianten erzeugen.");
  }

  for (const group of GROUPS) {
    const sourceDir = group.dir ? path.join(ASSETS_DIR, group.dir) : ASSETS_DIR;
    const files = group.files ?? listPngFiles(sourceDir);
    const outDir = path.join(MEDIA_DIR, group.key);
    mkdirSync(outDir, { recursive: true });

    for (const file of files) {
      const input = path.join(sourceDir, file);
      const name = slugify(file, group.prefix);

      for (const width of group.widths) {
        const maxBytes = width === 1920 ? MAX_BYTES_HERO_1920 : MAX_BYTES_DEFAULT;
        const outPath = path.join(outDir, `${name}-${width}.webp`);
        const resizeArg = group.square ? `${width}x${width}^` : `${width}x`;
        let quality = 80;
        for (;;) {
          const args = ["convert", input, "-resize", resizeArg];
          if (group.square) args.push("-gravity", "center", "-extent", `${width}x${width}`);
          args.push("-quality", String(quality), outPath);
          execFileSync(args[0], args.slice(1));
          const bytes = statSync(outPath).size;
          if (bytes <= maxBytes || quality <= 40) {
            report.push({ path: path.relative(WEB_ROOT, outPath), bytes, quality, overBudget: bytes > maxBytes });
            break;
          }
          quality -= 8;
        }
      }

      if (group.portrait) {
        const portraitWidth = 960;
        const portraitHeight = Math.round((portraitWidth * 4) / 3);
        const outPath = path.join(outDir, `${name}-portrait.webp`);
        execFileSync("convert", [
          input,
          "-resize",
          `${portraitWidth}x${portraitHeight}^`,
          "-gravity",
          "center",
          "-extent",
          `${portraitWidth}x${portraitHeight}`,
          "-quality",
          "78",
          outPath,
        ]);
        report.push({ path: path.relative(WEB_ROOT, outPath), bytes: statSync(outPath).size });
      }
    }
  }
  report.push({ note: "ImageMagick-Fallback verwendet: keine AVIF-Varianten erzeugt (kein AVIF-Delegate geprüft/verfügbar)." });
}

if (!existsSync(ASSETS_DIR)) {
  console.error(`Assets-Verzeichnis nicht gefunden: ${ASSETS_DIR}`);
  process.exit(1);
}

let usedSharp = true;
try {
  await runWithSharp();
} catch (error) {
  usedSharp = false;
  report.length = 0;
  console.error(`sharp-Pfad fehlgeschlagen (${error.message}); Fallback auf ImageMagick convert.`);
  runWithImageMagick();
}

if (!existsSync(BRAND_DIR)) {
  console.error(`Marken-Verzeichnis nicht gefunden: ${BRAND_DIR}`);
  process.exit(1);
}
try {
  await buildBrandAssets();
} catch (error) {
  console.error(`Marken-Assets (Logo/Favicons) konnten nicht erzeugt werden: ${error.message}`);
  process.exit(1);
}
try {
  await buildOgImage();
  await buildOgImageEn();
  await buildOgImageHu();
} catch (error) {
  console.error(`Linkvorschau-Bild (og-image*.png) konnte nicht erzeugt werden: ${error.message}`);
  process.exit(1);
}

console.log(`\nBild-Pipeline (${usedSharp ? "sharp" : "ImageMagick convert"}), Quelle: ${ASSETS_DIR}\n`);
console.log("Datei | Größe | Qualität | Budget");
console.log("--- | --- | --- | ---");
let totalBytes = 0;
for (const entry of report) {
  if (entry.note) {
    console.log(entry.note);
    continue;
  }
  if (entry.source) {
    console.log(`${entry.path} | ${formatKB(entry.bytes)} (${entry.dims}) | – | Quelle`);
    continue;
  }
  totalBytes += entry.bytes;
  console.log(`${entry.path} | ${formatKB(entry.bytes)} | ${entry.quality ?? "–"} | ${entry.overBudget ? "ÜBER BUDGET" : "ok"}`);
}
console.log(`\nGesamtgröße erzeugter Web-Varianten: ${formatKB(totalBytes)}`);

const overBudget = report.filter((entry) => entry.overBudget);
if (overBudget.length > 0) {
  console.error(`\n${overBudget.length} Variante(n) über dem Größenbudget trotz Mindestqualität - siehe Tabelle oben.`);
}
