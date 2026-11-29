import type { TechRoleSeedData } from "../lib/tech-simulator.js";

/**
 * Seed-Daten des technischen Supports "SIMEAS Connect" (Auftrag E8-05 §1, Briefing §2.4),
 * ausgelagert aus `seed.ts` (dessen `main()` beim Modulimport sofort läuft und eine
 * DB-Verbindung erwartet) - dieses Modul hat keine Seiteneffekte und lässt sich deshalb
 * gefahrlos in Tests importieren, analog `seed-data/support.ts`.
 */
export const TECH_ROLES: Array<{ id: string; scenario: "techsupport"; displayName: string; summary: string; contact: string; seed: TechRoleSeedData }> = [
  {
    id: "TS-C201",
    scenario: "techsupport",
    displayName: "Mira König",
    summary: "WLAN im Arbeitszimmer ist langsam",
    contact: "mira.koenig@example.com",
    seed: {
      visibleIds: ["TS-C201", "TS-K5011", "H1-5011", "N1-5012"],
      contractRef: "TS-K5011",
      devices: [
        { deviceId: "H1-5011", kind: "hub_h1", status: "online" },
        // Briefing §2.4: schwaches Signal (SIM-W01), synthetischer Test 18 Mbit/s vor Standortwechsel.
        { deviceId: "N1-5012", kind: "node_n1", status: "online", location: "Arbeitszimmer", signalLevel: 18, knownIssue: "SIM-W01" },
      ],
    },
  },
  {
    id: "TS-C202",
    scenario: "techsupport",
    displayName: "Deniz Weber",
    summary: "Internetverbindung ist ausgefallen",
    contact: "deniz.weber@example.com",
    seed: {
      visibleIds: ["TS-C202", "TS-K5021", "H1-5021", "N1-5022"],
      contractRef: "TS-K5021",
      devices: [
        { deviceId: "H1-5021", kind: "hub_h1", status: "online" },
        // Briefing §2.4: WLAN-Knoten hängt (SIM-N02) - Neustart heilt genau diesen Fall.
        { deviceId: "N1-5022", kind: "node_n1", status: "hung", location: "Büro", signalLevel: 0, knownIssue: "SIM-N02" },
      ],
    },
  },
  {
    id: "TS-C203",
    scenario: "techsupport",
    displayName: "Eva Hartmann",
    summary: "Problem an den Support übergeben",
    contact: "eva.hartmann@example.com",
    seed: {
      visibleIds: ["TS-C203", "TS-K5031", "H1-5031"],
      contractRef: "TS-K5031",
      // Briefing §2.4: bekannte Anschlussstörung (SIM-U03), Hub lokal erreichbar, extern
      // ausgefallen - kein N1 in diesem Haushalt (höchstens ein Mesh-Knoten je Rolle, Briefing
      // §2.2), damit `tech_restart_node` für sie strukturell nie greift (nur N1 wird neu
      // gestartet) - "keine nutzlosen Neustarts" (Briefing §2.4) ist damit erzwungen, nicht nur
      // eine Verhaltensempfehlung an den Agenten.
      devices: [{ deviceId: "H1-5031", kind: "hub_h1", status: "online", knownIssue: "SIM-U03" }],
    },
  },
];

/** Rückruf-Kalenderressource (Auftrag E8-05 §1, Briefing §2.3): Mo-Fr 09:00-17:00, 30-Minuten-Raster, ein Demo-Supportmitarbeiter. */
const TECH_CALLBACK_BUSINESS_HOURS = { "1": { start: "09:00", end: "17:00" }, "2": { start: "09:00", end: "17:00" }, "3": { start: "09:00", end: "17:00" }, "4": { start: "09:00", end: "17:00" }, "5": { start: "09:00", end: "17:00" } };
export const TECH_CALENDAR_RESOURCES = [{ scenario: "techsupport" as const, resourceKey: "support-agent", displayName: "Demo-Supportmitarbeiter", businessHours: TECH_CALLBACK_BUSINESS_HOURS, slotMinutes: 30 }];

/**
 * Ein vollständig belegter Tag (Auftrag E8-05 §1: "damit der Abnahmefall 'keine freie
 * Rückrufkapazität' seedbar ist") - `dayOffset` ist relativ zu T0 der jeweiligen Sitzung, bleibt
 * also unabhängig vom tatsächlichen Kalenderdatum evergreen (analog `seed-data/support.ts`
 * Team-A-Block). Blockiert den gesamten Geschäftstag T0+1, nicht nur einen Ausschnitt, damit eine
 * Anfrage exakt für diesen Tag ehrlich `found:false` liefert.
 */
export const TECH_CALLBACK_FULLY_BOOKED_DAY_OFFSET = 1;
