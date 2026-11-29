/**
 * ÖFFENTLICHE VARIANTE: Die Anschrift ist durch einen Platzhalter ersetzt; die Zeile für PLZ/Ort bleibt
 * leer und entfällt in der Darstellung. Original: nur im privaten Repository.
 *
 * Anbieterangaben der Rechtstexte (Impressum / Verantwortlicher im Datenschutz) an EINER Stelle.
 * `content.ts` bezieht Name, Anschrift und E-Mail ausschließlich von hier. Die öffentliche
 * Quelltextfassung (scripts/export-public.sh) ersetzt diese Datei durch eine Variante mit
 * Platzhalter statt Anschrift (deploy/public/overlay/…); ein Prod-Deploy damit sperrt
 * deploy/scripts/check-legal-placeholders.sh.
 */
export type ProviderLocale = "de" | "en" | "hu";

export const provider = {
  name: "Andreas Sott",
  street: "[Anschrift: siehe Impressum auf simeas.org]",
  postalCity: "",
  country: { de: "Ungarn", en: "Hungary", hu: "Magyarország" } satisfies Record<ProviderLocale, string>,
  email: "info@simeas.org",
};

/** Anschrift als einzelne Zeilen (Impressum); leere Bestandteile entfallen. */
export function providerAddressLines(locale: ProviderLocale): string[] {
  return [provider.name, provider.street, provider.postalCity, provider.country[locale]].filter(Boolean);
}

/** Anschrift in einer Zeile (Datenschutz, „Verantwortlicher“); leere Bestandteile entfallen. */
export function providerAddressInline(locale: ProviderLocale): string {
  return providerAddressLines(locale).join(", ");
}
