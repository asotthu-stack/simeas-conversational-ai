/**
 * SKU → Produktbild (Auftrag E8-13 §4): Zuordnung der zwölf Katalog-SKUs
 * (`apps/api/src/seed.ts`, `lib/shop.ts`) zu den Dateistämmen unter
 * `public/media/products/` (erzeugt aus `Assets/Products/`, siehe
 * `Assets/Products/README.md`). Nur der Bildindex ist lokal - Namen, Preise
 * und Bestände bleiben ausschließlich Server-Daten (Konzept §15.4).
 *
 * Die Dateistämme weichen bei zwei Produkten geringfügig vom internen
 * Seed-Feld `name` ab (SKU "bosco-hocker" → Bild "bosco-barhocker", SKU
 * "luma-leuchte" → Bild "luma-bodenleuchte"); die für Besucher sichtbaren
 * i18n-Namen ("Bosco Barhocker", "Luma Bodenleuchte", `src/i18n/de.json`)
 * stimmen mit den Bildnamen überein, siehe Docs/Etappen/E8-13-Grafiken.md.
 */
export const PRODUCT_IMAGE_BY_SKU: Record<string, string> = {
  "luna-stuhl": "luna-stuhl",
  "nova-stuhl": "nova-stuhl",
  "bosco-hocker": "bosco-barhocker",
  "arc-tisch": "arc-tisch",
  "lino-beistelltisch": "lino-beistelltisch",
  "dena-schreibtisch": "dena-schreibtisch",
  "luma-leuchte": "luma-bodenleuchte",
  "vio-tischleuchte": "vio-tischleuchte",
  "stripe-led": "stripe-led-leiste",
  "regal-stipa": "regal-stipa",
  "bodengleiter-set": "bodengleiter-set",
  "kissenset-leinen": "kissenset-leinen",
};

const PRODUCT_IMAGE_WIDTHS = [320, 640, 960] as const;

export function productImageName(sku: string): string | undefined {
  return PRODUCT_IMAGE_BY_SKU[sku];
}

export function productImageWidths(): number[] {
  return [...PRODUCT_IMAGE_WIDTHS];
}
