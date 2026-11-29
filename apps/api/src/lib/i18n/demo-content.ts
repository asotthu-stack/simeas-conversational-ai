/**
 * Englische und ungarische Fassungen der Demodaten (Auftrag E10-02b §2, Ungarisch ergänzt in
 * E11-02a §2). Werte, die n8n direkt aus SQL als Freitext zurückgibt
 * (`shop_check_stock`-Produktname/-Meldungstext, `shop_customer_context`-`segment`/
 * Bestellhistorie), übersetzt die aufrufende Route (`routes/tools.ts`) nach dem Webhook-Aufruf
 * per `sku`/fester Wörterliste - die Workflow-JSON selbst bleibt unverändert (siehe Bericht
 * "Restpunkte" für die verbleibenden Lücken, z. B. Freitext-Suchbegriffe ohne
 * Wörterbucheintrag). Eigennamen (Personennamen, "Hotel Seebogen", "Lindenhafen",
 * Produktfamilien) bleiben unverändert - nur Gattungswörter werden übersetzt (PM-Vorgabe
 * E10-02b §2.1/E11-02a PM-Vorgaben Ungarisch).
 */

import type { Language } from "@simeas/shared";
import { EMOTIVE_ROLE_TEXT } from "./texts.js";

/** `demoRoles.summary` je Rollen-ID (`seed-data/{hotel,support,techsupport}.ts`). */
const ROLE_SUMMARY_EN: Record<string, string> = {
  "HT-G301": "Looking for a double room for two people",
  "HT-G302": "Wants to extend the stay by one night or rebook",
  "HT-G303": "Checked in, wants to request a late check-out",
  "SV-C101": "Reschedule the office cleaning appointment",
  "SV-C102": "Complain about the stairwell cleaning",
  "SV-C103": "Request window cleaning",
  "TS-C201": "Wi-Fi in the study is slow",
  "TS-C202": "Internet connection is down",
  "TS-C203": "Hand off the problem to support",
};

const ROLE_SUMMARY_HU: Record<string, string> = {
  "HT-G301": "Kétágyas szobát keres két fő részére",
  "HT-G302": "Szeretné a tartózkodást egy éjszakával meghosszabbítani vagy átfoglalni",
  "HT-G303": "Bejelentkezett, késői kijelentkezést szeretne kérni",
  "SV-C101": "Irodatakarítási időpont átütemezése",
  "SV-C102": "Lépcsőháztakarítás reklamálása",
  "SV-C103": "Ablaktisztítás igénylése",
  "TS-C201": "Lassú a Wi-Fi a dolgozószobában",
  "TS-C202": "Nem működik az internetkapcsolat",
  "TS-C203": "A probléma átadása az ügyfélszolgálatnak",
};

/** `objectLabel` (`seed-data/support.ts`, Rollen-Grunddaten + Auftrag), Eigennamen unverändert. */
const OBJECT_LABEL_EN: Record<string, string> = {
  'Büro „Atelier Morgen“': 'Office "Atelier Morgen"',
  'Hausverwaltung „Lindenhöfe“, Haus B': 'Property management "Lindenhöfe", building B',
  "Einfamilienhaus, Uferweg 7, Lindenhafen": "Single-family home, Uferweg 7, Lindenhafen",
};

const OBJECT_LABEL_HU: Record<string, string> = {
  'Büro „Atelier Morgen“': 'Iroda „Atelier Morgen”',
  'Hausverwaltung „Lindenhöfe“, Haus B': "Lindenhöfe ingatlankezelés, B épület",
  "Einfamilienhaus, Uferweg 7, Lindenhafen": "Családi ház, Uferweg 7, Lindenhafen",
};

/** `demoTechDevices.location` (`seed-data/techsupport.ts`), bevor ein Standortwechsel sie überschreibt. */
const DEVICE_LOCATION_EN: Record<string, string> = {
  Arbeitszimmer: "Study",
  Büro: "Office",
};

const DEVICE_LOCATION_HU: Record<string, string> = {
  Arbeitszimmer: "Dolgozószoba",
  Büro: "Iroda",
};

/** `demoCustomers.segment` (`seed.ts` `CUSTOMERS`), direkt im Statustext der Bestell-Hotline sichtbar (`RealSessionContext.tsx` "Kundenkontext geladen"). */
const CUSTOMER_SEGMENT_EN: Record<string, string> = {
  Privatkunde: "private customer",
  Gewerbekunde: "business customer",
};

const CUSTOMER_SEGMENT_HU: Record<string, string> = {
  Privatkunde: "lakossági ügyfél",
  Gewerbekunde: "üzleti ügyfél",
};

export function customerSegmentText(deSegment: string, lang: Language): string {
  return pick(CUSTOMER_SEGMENT_EN, CUSTOMER_SEGMENT_HU, deSegment, deSegment, lang);
}

/** `demoProducts.name` (`seed.ts` `CATALOG`) - Produktfamilien (Luna/Nova/Bosco/Arc/Lino/Dena/Luma/Vio/Stripe/Stipa) unverändert, nur das Gattungswort übersetzt; Wortlaut EN abgestimmt mit `apps/web/src/i18n/en.json`. */
const PRODUCT_NAME_EN: Record<string, string> = {
  "luna-stuhl": "Luna chair",
  "nova-stuhl": "Nova chair",
  "bosco-hocker": "Bosco bar stool",
  "arc-tisch": "Arc table",
  "lino-beistelltisch": "Lino side table",
  "dena-schreibtisch": "Dena desk",
  "luma-leuchte": "Luma floor lamp",
  "vio-tischleuchte": "Vio table lamp",
  "stripe-led": "Stripe LED strip",
  "regal-stipa": "Stipa shelf",
  "bodengleiter-set": "Floor glide set",
  "kissenset-leinen": "Linen cushion set",
};

const PRODUCT_NAME_HU: Record<string, string> = {
  "luna-stuhl": "Luna szék",
  "nova-stuhl": "Nova szék",
  "bosco-hocker": "Bosco bárszék",
  "arc-tisch": "Arc asztal",
  "lino-beistelltisch": "Lino dohányzóasztal",
  "dena-schreibtisch": "Dena íróasztal",
  "luma-leuchte": "Luma állólámpa",
  "vio-tischleuchte": "Vio asztali lámpa",
  "stripe-led": "Stripe LED-szalag",
  "regal-stipa": "Stipa polc",
  "bodengleiter-set": "Bútorcsúszka-készlet",
  "kissenset-leinen": "Vászon párnakészlet",
};

/**
 * Für `shop_check_stock` (Auftrag E10-02b §2.2, Ungarisch E11-02a §2): die SQL-Suche selbst liegt
 * in `workflows/shop-check-stock.json` (ILIKE auf deutschen `name`/`description`), das dieser
 * Auftrag nicht ändern darf. Statt dort einzugreifen, übersetzen diese Tabellen englische/
 * ungarische Suchbegriffe vor dem Webhook-Aufruf in die deutschen Gattungswörter, die
 * tatsächlich in `demoProducts.name` stehen (z. B. "chair"/"szék" -> "stuhl", passend zu "Luna
 * Stuhl") - Eigennamen wie "Luna" bleiben unverändert stehen, weil sie nicht im Wörterbuch
 * vorkommen. Mehrwort-Phrasen zuerst (längste zuerst), damit deutsche Komposita ohne Leerzeichen
 * entstehen ("table lamp"/"asztali lámpa" -> "tischleuchte", nicht "tisch leuchte").
 */
const SHOP_SEARCH_PHRASES_EN_TO_DE: ReadonlyArray<[RegExp, string]> = [
  // Auftrag E12-04e Punkt 6: ganze Oberflächennamen zuerst, vor den einzelnen Gattungswort-Regeln
  // unten - die deutsche Wortstellung/Schreibung ("Regal Stipa", "Bodengleiter-Set", "Kissenset
  // Leinen") weicht von einer wortweisen Übersetzung in englischer Reihenfolge ab ("Stipa shelf"
  // würde sonst zu "Stipa regal", kein Substring-Treffer in `demo_products.name`).
  [/\bstipa (?:shelfs?|shelves)\b/gi, "regal stipa"],
  [/\bfloor glide sets?\b/gi, "bodengleiter-set"],
  [/\blinen cushion sets?\b/gi, "kissenset leinen"],
  [/\bside tables?\b/gi, "beistelltisch"],
  [/\btable lamps?\b/gi, "tischleuchte"],
  [/\bfloor lamps?\b/gi, "leuchte"],
  [/\bfloor glides?\b/gi, "bodengleiter"],
  [/\bled strips?\b/gi, "led"],
  [/\bbar stools?\b/gi, "hocker"],
  [/\bchairs?\b/gi, "stuhl"],
  [/\bstools?\b/gi, "hocker"],
  [/\bdesks?\b/gi, "schreibtisch"],
  [/\btables?\b/gi, "tisch"],
  [/\blamps?\b/gi, "leuchte"],
  [/\bshelves\b/gi, "regal"],
  [/\bshelfs?\b/gi, "regal"],
  [/\bcushions?\b/gi, "kissen"],
  [/\bglides?\b/gi, "gleiter"],
  [/\blinen\b/gi, "leinen"],
  [/\blightings?\b/gi, "beleuchtung"],
  [/\blights?\b/gi, "licht"],
  [/\bseating\b/gi, "sitzmöbel"],
  [/\baccessor(?:y|ies)\b/gi, "zubehör"],
];

/**
 * Ungarische Gattungswörter (Singular/Plural) -> deutsches Suchwort, gleiches Prinzip wie oben -
 * `\b` erkennt bei Vokalen mit Akzent (á, é, í, ó, ö, ő, ú, ü, ű) keine Wortgrenze (JS-`\w` kennt
 * nur ASCII-Buchstaben), deshalb hier Unicode-Lookaround (`\p{L}`/`\p{N}`, Flag `u`) statt `\b`.
 * Singular/Plural stehen als vollständige, eigenständige Alternativen (kein Suffix-`?`), weil die
 * ungarische Pluralbildung oft den Stammvokal verlängert (lámpa -> lámpák, párna -> párnák) statt
 * nur ein Suffix anzuhängen - ein Suffix-`?` wie beim Englischen ("chairs?") würde hier die
 * falsche Form erzeugen.
 */
function huWord(...forms: string[]): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${forms.join("|")})(?![\\p{L}\\p{N}])`, "giu");
}

const SHOP_SEARCH_PHRASES_HU_TO_DE: ReadonlyArray<[RegExp, string]> = [
  // Auftrag E12-04e Punkt 6: ganze Oberflächennamen zuerst, analog zur EN-Tabelle oben - "Stipa
  // polc" würde über die allgemeine "polc"-Regel unten zu "Stipa regal" (falsche Wortstellung,
  // Produktname ist "Regal Stipa"); "Vászon párnakészlet" erhält hier zusätzlich einen exakten
  // Treffer ("kissenset leinen" statt nur "kissen" aus der bestehenden Regel weiter unten).
  [huWord("stipa polc", "stipa polcok"), "regal stipa"],
  [huWord("vászon párnakészlet", "vászon párnakészletek"), "kissenset leinen"],
  [huWord("asztali lámpa", "asztali lámpák"), "tischleuchte"],
  [huWord("állólámpa", "állólámpák"), "leuchte"],
  [huWord("led[- ]szalag", "led[- ]szalagok"), "led"],
  [huWord("bútorcsúszó", "bútorcsúszók"), "bodengleiter"],
  // Auftrag E12-03b §2: Oberflächenname (hu.json) lautet "Bútorcsúszka-készlet", nicht
  // "Bútorcsúszó-készlet" - eigener Eintrag zusätzlich zum bestehenden "bútorcsúszó" oben.
  [huWord("bútorcsúszka", "bútorcsúszkák"), "bodengleiter"],
  [huWord("bárszék", "bárszékek"), "hocker"],
  [huWord("zsámoly", "zsámolyok"), "hocker"],
  [huWord("szék", "székek"), "stuhl"],
  [huWord("íróasztal", "íróasztalok"), "schreibtisch"],
  [huWord("kisasztal", "kisasztalok"), "beistelltisch"],
  // Auftrag E12-03b §2: Oberflächenname für "lino-beistelltisch" lautet "Lino dohányzóasztal"
  // ("dohányzóasztal" = Couchtisch) - ohne eigenen Eintrag bliebe das Wort unübersetzt, weil die
  // generische "asztal"-Regel wegen der Wortgrenzenprüfung nicht innerhalb des Kompositums greift.
  [huWord("dohányzóasztal", "dohányzóasztalok"), "beistelltisch"],
  [huWord("asztal", "asztalok"), "tisch"],
  [huWord("lámpa", "lámpák"), "leuchte"],
  [huWord("polc", "polcok"), "regal"],
  // Auftrag E12-03b §2: Oberflächenname für "kissenset-leinen" lautet "Vászon párnakészlet" -
  // eigener Eintrag vor der generischen "párna"-Regel (die das verschmolzene Kompositum
  // "párnakészlet" aus demselben Grund wie oben nicht erfasst).
  [huWord("vászon párnakészlet", "vászon párnakészletek", "párnakészlet", "párnakészletek"), "kissen"],
  [huWord("vászon párna", "vászon párnák"), "leinen"],
  [huWord("párna", "párnák"), "kissen"],
  [huWord("csúszó", "csúszók"), "gleiter"],
  [huWord("lenvászon"), "leinen"],
  [huWord("világítás", "világítások"), "beleuchtung"],
  [huWord("fény", "fények"), "licht"],
  [huWord("ülőbútor", "ülőbútorok"), "sitzmöbel"],
  [huWord("kiegészítő", "kiegészítők", "tartozék", "tartozékok"), "zubehör"],
  // Auftrag E12-03b §2: "készlet" (Set/Bestand) als Suffix von Oberflächennamen wie
  // "Bútorcsúszka-készlet" - Übersetzung nach "set" ergibt zusammen mit obigem "bodengleiter" die
  // SKU-genaue Zeichenkette "bodengleiter-set" (Exakttreffer in `shop-check-stock.json`).
  [huWord("készlet", "készletek"), "set"],
];

/** Übersetzt englische/ungarische Suchbegriffe für den `shop_check_stock`-Webhook-Aufruf (s.o.); in `de`-Sitzungen unverändert. */
export function translateShopSearchQuery(query: string, lang: Language): string {
  const phrases = lang === "en" ? SHOP_SEARCH_PHRASES_EN_TO_DE : lang === "hu" ? SHOP_SEARCH_PHRASES_HU_TO_DE : null;
  if (!phrases) return query;
  let result = query;
  for (const [pattern, replacement] of phrases) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function pick(enMap: Record<string, string>, huMap: Record<string, string>, key: string | null | undefined, fallback: string, lang: Language): string {
  if (key === null || key === undefined) {
    return fallback;
  }
  if (lang === "en") return enMap[key] ?? fallback;
  if (lang === "hu") return huMap[key] ?? fallback;
  return fallback;
}

export function roleSummaryText(roleId: string, deSummary: string, lang: Language): string {
  const emotive = EMOTIVE_ROLE_TEXT[lang][roleId];
  if (emotive && lang !== "de") return emotive.summary;
  return pick(ROLE_SUMMARY_EN, ROLE_SUMMARY_HU, roleId, deSummary, lang);
}

/**
 * `demoRoles.displayName` je Sprache (Auftrag E15-09a §3). Bei Hotel/Service/Technik ist es ein
 * Personenname (Eigenname, unverändert); nur die Startkarten des Patientenservice tragen dort eine
 * Beschreibung ("Verärgert und ungeduldig") und werden nach `EMOTIVE_ROLE_TEXT` übersetzt.
 */
export function roleDisplayNameText(roleId: string, deDisplayName: string, lang: Language): string {
  const emotive = EMOTIVE_ROLE_TEXT[lang][roleId];
  return emotive && lang !== "de" ? emotive.displayName : deDisplayName;
}

/** Spielhinweis der Patientenservice-Startkarte für den Agenten (Auftrag E15-09a §3); `de`/unbekannt: gespeicherter Text. */
export function emotiveRolePlayHintText(roleId: string | null | undefined, deHint: string, lang: Language): string {
  const emotive = roleId ? EMOTIVE_ROLE_TEXT[lang][roleId] : undefined;
  return emotive?.rolePlayHint && lang !== "de" ? emotive.rolePlayHint : deHint;
}

export function objectLabelText(deLabel: string, lang: Language): string {
  return pick(OBJECT_LABEL_EN, OBJECT_LABEL_HU, deLabel, deLabel, lang);
}

export function deviceLocationText(deLocation: string | null, lang: Language): string | null {
  if (deLocation === null) return null;
  return pick(DEVICE_LOCATION_EN, DEVICE_LOCATION_HU, deLocation, deLocation, lang);
}

export function productNameText(sku: string, deName: string, lang: Language): string {
  return pick(PRODUCT_NAME_EN, PRODUCT_NAME_HU, sku, deName, lang);
}

/**
 * `demoProducts.description` (`seed.ts` `CATALOG`) enthält nur den i18n-Schlüssel
 * (`shop.product.<sku>.description`), nie aufgelösten Text - anders als `name`, das bereits
 * den deutschen Rohtext trägt. Die API kann die Beschreibung deshalb nicht wie bei
 * `productNameText` mit deutschem Fallback auflösen, sondern braucht für alle drei Sprachen
 * eine eigene Tabelle. Werte wörtlich aus `apps/web/src/i18n/{de,en,hu}.json` übernommen
 * (Auftrag E13-02 §1) - Abgleich gegen diese drei Dateien in `test/i18n-catalog.test.ts`.
 */
const PRODUCT_DESCRIPTION_DE: Record<string, string> = {
  "luna-stuhl": "Gepolsterter Stuhl mit Eichenbeinen, passend zu runden und ovalen Esstischen.",
  "nova-stuhl": "Stuhl mit Armlehnen und Leinenbezug, etwas breiter als der Luna Stuhl.",
  "bosco-hocker": "Barhocker mit Fußstütze, für Küchentheken und hohe Tische.",
  "arc-tisch": "Runder Esstisch aus massiver Eiche für bis zu sechs Personen.",
  "lino-beistelltisch": "Kleiner runder Beistelltisch, passend neben Sofa oder Sessel.",
  "dena-schreibtisch": "Schreibtisch mit Kabeldurchlass für das Homeoffice.",
  "luma-leuchte": "Bodenleuchte mit Stoffschirm und dimmbarem LED-Leuchtmittel.",
  "vio-tischleuchte": "Kleine Tischleuchte mit Touch-Dimmer für Nachttisch oder Regal.",
  "stripe-led": "Selbstklebende LED-Leiste für indirekte Beleuchtung an Regalen.",
  "regal-stipa": "Offenes Regal mit zwei Fachböden aus Eichenfurnier.",
  "bodengleiter-set": "Filzgleiter-Set, 16 Stück – 4 je Stuhl oder Tisch, reicht für vier Möbelstücke und schützt den Boden vor Kratzern.",
  "kissenset-leinen": "Zwei Sitzkissen aus Leinen für Stühle oder Bänke.",
};

const PRODUCT_DESCRIPTION_EN: Record<string, string> = {
  "luna-stuhl": "Upholstered chair with oak legs, matching round and oval dining tables.",
  "nova-stuhl": "Armchair with a linen cover, slightly wider than the Luna chair.",
  "bosco-hocker": "Bar stool with footrest, for kitchen counters and high tables.",
  "arc-tisch": "Round dining table in solid oak, seats up to six people.",
  "lino-beistelltisch": "Small round side table, fitting next to a sofa or armchair.",
  "dena-schreibtisch": "Desk with cable pass-through for the home office.",
  "luma-leuchte": "Floor lamp with fabric shade and dimmable LED bulb.",
  "vio-tischleuchte": "Small table lamp with touch dimmer for a nightstand or shelf.",
  "stripe-led": "Self-adhesive LED strip for indirect lighting on shelves.",
  "regal-stipa": "Open shelf with two shelves in oak veneer.",
  "bodengleiter-set": "Felt glide set of 16 – 4 per chair or table, enough for four pieces of furniture, and protects floors from scratches.",
  "kissenset-leinen": "Two linen seat cushions for chairs or benches.",
};

const PRODUCT_DESCRIPTION_HU: Record<string, string> = {
  "luna-stuhl": "Kárpitozott szék tölgyfa lábakkal, kerek és ovális étkezőasztalokhoz illeszkedik.",
  "nova-stuhl": "Fotel vászonhuzattal, valamivel szélesebb, mint a Luna szék.",
  "bosco-hocker": "Bárszék lábtartóval, konyhapulthoz és magas asztalokhoz.",
  "arc-tisch": "Kerek étkezőasztal tömör tölgyfából, akár hat személynek is helyet ad.",
  "lino-beistelltisch": "Kis kerek dohányzóasztal, kanapé vagy fotel mellé illik.",
  "dena-schreibtisch": "Íróasztal kábelátvezetővel, otthoni irodához.",
  "luma-leuchte": "Állólámpa textilernyővel és dimmelhető LED-izzóval.",
  "vio-tischleuchte": "Kis asztali lámpa érintős fényerőszabályzóval, éjjeliszekrényhez vagy polchoz.",
  "stripe-led": "Öntapadó LED-szalag közvetett világításhoz polcokon.",
  "regal-stipa": "Nyitott polc két polcszinttel, tölgyfurnérban.",
  "bodengleiter-set": "Filccsúszka-készlet, 16 darab – székenként vagy asztalonként 4 darab, négy bútorhoz elég, és megvédi a padlót a karcolásoktól.",
  "kissenset-leinen": "Két vászon ülőpárna székekhez vagy padokhoz.",
};

/** Löst `demoProducts.description` (immer der i18n-Schlüssel) in den Beschreibungstext der Sitzungssprache auf. */
export function productDescriptionText(sku: string, lang: Language): string {
  const map = lang === "en" ? PRODUCT_DESCRIPTION_EN : lang === "hu" ? PRODUCT_DESCRIPTION_HU : PRODUCT_DESCRIPTION_DE;
  return map[sku] ?? "";
}
