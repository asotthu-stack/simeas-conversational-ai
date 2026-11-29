import type { ServiceRoleSeedData } from "../lib/service.js";

/**
 * Seed-Daten der Service-Hotline (Auftrag E8-03 §2, Briefing §1.4), ausgelagert aus `seed.ts`
 * (dessen `main()` beim Modulimport sofort läuft und eine DB-Verbindung erwartet - dieses Modul
 * hat keine Seiteneffekte und lässt sich deshalb gefahrlos in Tests importieren, z. B. für den
 * geforderten Beleg der T0-Übersetzung, Auftrag E8-03 §10).
 */
export const SUPPORT_ROLES: Array<{ id: string; scenario: "support"; displayName: string; summary: string; contact: string; seed: ServiceRoleSeedData }> = [
  {
    id: "SV-C101",
    scenario: "support",
    displayName: "Lea Sommer",
    summary: "Termin für die Büroreinigung verschieben",
    contact: "lea.sommer@example.com",
    seed: {
      visibleIds: ["SV-C101", "SV-O101"],
      objectLabel: "Büro „Atelier Morgen“",
      orders: [
        {
          orderRef: "SV-O101",
          serviceKind: "office",
          objectLabel: "Büro „Atelier Morgen“",
          status: "appointment_confirmed",
          // Briefing §1.4: "zweiter kommender Werktag 09:00-10:30, bestätigt".
          appointment: { rule: "nth_business_day", n: 2, startMinute: 9 * 60, durationMinutes: 90, resourceKey: "team-a" },
        },
      ],
    },
  },
  {
    id: "SV-C102",
    scenario: "support",
    displayName: "Jonas Feld",
    summary: "Treppenhausreinigung reklamieren",
    contact: "jonas.feld@example.com",
    seed: {
      visibleIds: ["SV-C102", "SV-O102"],
      objectLabel: "Hausverwaltung „Lindenhöfe“, Haus B",
      orders: [
        {
          orderRef: "SV-O102",
          serviceKind: "stairwell",
          objectLabel: "Hausverwaltung „Lindenhöfe“, Haus B",
          status: "completed",
          // Briefing §1.4: "an T0-2 Tagen abgeschlossen" - bewusst ohne Werktagsprüfung, ein
          // historischer Termin muss keine aktuelle Geschäftsregel erfüllen (lib/service.ts).
          appointment: { rule: "t0_offset", dayOffset: -2, startMinute: 10 * 60, durationMinutes: 60, resourceKey: "team-a" },
        },
      ],
    },
  },
  {
    id: "SV-C103",
    scenario: "support",
    displayName: "Nina Berger",
    summary: "Fensterreinigung anfragen",
    contact: "nina.berger@example.com",
    seed: {
      visibleIds: ["SV-C103"],
      objectLabel: "Einfamilienhaus, Uferweg 7, Lindenhafen",
      orders: [],
    },
  },
];

/** Kalenderressourcen der Service-Hotline (Auftrag E8-03 §2, Briefing §1.2): Mo-Fr 08:00-17:00, 30-Minuten-Raster. */
export const SUPPORT_BUSINESS_HOURS = { "1": { start: "08:00", end: "17:00" }, "2": { start: "08:00", end: "17:00" }, "3": { start: "08:00", end: "17:00" }, "4": { start: "08:00", end: "17:00" }, "5": { start: "08:00", end: "17:00" } };
export const SUPPORT_CALENDAR_RESOURCES = [
  { scenario: "support" as const, resourceKey: "team-a", displayName: "Team A", businessHours: SUPPORT_BUSINESS_HOURS, slotMinutes: 30 },
  { scenario: "support" as const, resourceKey: "team-b", displayName: "Team B", businessHours: SUPPORT_BUSINESS_HOURS, slotMinutes: 30 },
];

/**
 * Geteilte Belegung für Team A, jeden der ersten zwölf Tage nach T0 15:30-17:00 (Auftrag E8-03
 * §2, Briefing §1.4: "ein freier Slot und ein ausdrücklich belegter Alternativslot"). Leas
 * Umbuchungsziel (14:00-15:30) bleibt frei, der direkt anschließende Nachmittagsslot ist belegt -
 * unabhängig davon, auf welchen Wochentag T0 fällt, da "n-ter kommender Werktag" je nach T0
 * variiert; ein fester Kalendertag würde die Vorführung sonst nicht zuverlässig treffen. Dient
 * zugleich als der laut Briefing geforderte Konflikt-Testfall (nicht Teil eines normalen
 * Gesprächs über 14:00 Uhr, aber gezielt über 15:30 Uhr erreichbar).
 */
export const SUPPORT_BLOCK_DAY_OFFSETS = Array.from({ length: 12 }, (_, i) => i + 1);
