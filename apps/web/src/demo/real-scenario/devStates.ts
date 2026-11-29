import type { HotelOccupancyNight, WorkflowEvent } from "@simeas/shared";
import { getActiveLocale } from "../../i18n";
import { localeTag } from "../../i18n/format";
import type { EmotiveScenarioData } from "./emotive/types";
import { EMPTY_HOTEL_DATA, type HotelScenarioData } from "./hotel/types";
import { EMPTY_SUPPORT_DATA, type SupportScenarioData } from "./support/types";
import { EMPTY_TECH_DATA, type TechScenarioData } from "./techsupport/types";
import type { DevScenarioState, GenericScenarioId, RealScenarioSessionState, RealTranscriptLine } from "./types";

/**
 * Auftrag E8-02 §6: Mock-Zustände für den `DevStateSwitcher`-Nachfolger des generischen Rahmens -
 * bewusst szenario-neutrale Platzhalterdaten (keine erfundenen Fachdaten, Auftrag §3 "keine
 * Attrappen fachlicher Daten"), damit E8-04/06/08 Ansichten und Playwright ohne echten Agenten
 * entwickeln/prüfen können. Domänenspezifische Dev-Zustände liefert jede Szenario-Definition
 * später selbst über `ScenarioDefinition` (Erweiterungspunkt, siehe Bericht).
 */
function devRole(scenario: GenericScenarioId) {
  return {
    id: `DEV-${scenario.toUpperCase()}-1`,
    scenario,
    displayName: "Entwicklungs-Testrolle",
    summary: "Beispielanliegen für die Entwicklung (Dev-Zustand, keine echten Fachdaten).",
    contact: "dev.testrolle@example.com",
  };
}

function devEvents(): WorkflowEvent[] {
  const base = { sessionId: "dev-session", toolCallId: "dev-tool-call", executionId: "dev-execution", workflowVersion: "dev", attempt: 0 };
  const now = new Date().toISOString();
  return [
    { ...base, eventId: "dev-1", stepId: "context_read", sequence: 1, timestamp: now, status: "succeeded", display: {} },
    { ...base, eventId: "dev-2", stepId: "knowledge_search", sequence: 2, timestamp: now, status: "succeeded", display: {} },
    { ...base, eventId: "dev-3", stepId: "action_requested", sequence: 3, timestamp: now, status: "requested", display: {} },
    { ...base, eventId: "dev-4", stepId: "action_confirmed", sequence: 4, timestamp: now, status: "succeeded", display: {} },
  ];
}

const DEV_TRANSCRIPT: RealTranscriptLine[] = [
  { id: "dev-t1", speaker: "visitor", text: "(Dev-Zustand) Beispielanliegen der Testrolle." },
  { id: "dev-t2", speaker: "agent", text: "(Dev-Zustand) Beispielantwort des Agenten." },
];

/**
 * Realistische Fachdaten-Fixturen der Service-Hotline für `?state=…` (Auftrag E8-04 §5) - dieselben
 * Kennungen wie die echten Seeds (E8-03 §7, Briefing §1.4), damit Playwright ohne Agent/Backend
 * einen glaubwürdigen Zustand je Rolle prüfen kann. Kein Aufruf einer echten Route - rein lokal.
 */
export type SupportDevRole = "lea" | "jonas" | "nina";

function supportFixture(devRole: SupportDevRole): SupportScenarioData {
  if (devRole === "jonas") {
    return {
      ...EMPTY_SUPPORT_DATA,
      service: {
        role: { id: "SV-C102", displayName: "Jonas Feld", summary: "Hausverwaltung „Lindenhöfe“, Objekt „Haus B“.", objectLabel: "Haus B (Lindenhöfe)" },
        orders: [
          {
            orderRef: "SV-O102",
            serviceKind: "stairwell",
            objectLabel: "Haus B (Lindenhöfe)",
            status: "completed",
            priceEur: 49,
            durationMinutes: 60,
            version: 1,
            appointment: { id: "dev-appt-jonas-1", start: "2026-09-23T08:00:00.000Z", end: "2026-09-23T09:00:00.000Z", weekdayLabel: "Mittwoch", status: "confirmed", version: 1 },
          },
        ],
        cases: [
          {
            caseId: "SV-F1DEV0",
            kind: "complaint",
            orderRef: "SV-O102",
            description: "Treppenabsatz im zweiten Stock wurde ausgelassen.",
            eligible: true,
            reason: "within_remediation_window",
            allowedServiceKind: "stairwell",
            status: "open",
            priority: "normal",
            version: 1,
            appointment: null,
          },
        ],
        outbox: [],
      },
    };
  }
  if (devRole === "nina") {
    return {
      ...EMPTY_SUPPORT_DATA,
      service: { role: { id: "SV-C103", displayName: "Nina Berger", summary: "Neukundin, Fensterpaket noch offen.", objectLabel: "Demo-Objekt Lindenhafen" }, orders: [], cases: [], outbox: [] },
    };
  }
  // "lea"
  return {
    ...EMPTY_SUPPORT_DATA,
    service: {
      role: { id: "SV-C101", displayName: "Lea Sommer", summary: "Büro „Atelier Morgen“.", objectLabel: "Atelier Morgen" },
      orders: [
        {
          orderRef: "SV-O101",
          serviceKind: "office",
          objectLabel: "Atelier Morgen",
          status: "appointment_confirmed",
          priceEur: 89,
          durationMinutes: 90,
          version: 1,
          appointment: { id: "dev-appt-lea-1", start: "2026-09-29T07:00:00.000Z", end: "2026-09-29T08:30:00.000Z", weekdayLabel: "Dienstag", status: "confirmed", version: 1 },
        },
      ],
      cases: [],
      outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "SV-O101: Atelier Morgen, Dienstag 29.09.2026, 89 EUR." }],
    },
  };
}

/**
 * Realistische Fachdaten-Fixturen des technischen Supports für `?state=…&role=…` (Auftrag E8-06 §5)
 * - dieselben Kennungen wie die echten Seeds (E8-05 §1, `seed-data/techsupport.ts`). Kein Aufruf
 * einer echten Route - rein lokal.
 */
export type TechDevRole = "mira" | "deniz" | "eva";

function techFixture(devRole: TechDevRole): TechScenarioData {
  if (devRole === "eva") {
    return {
      ...EMPTY_TECH_DATA,
      tech: {
        role: { id: "TS-C203", displayName: "Eva Hartmann", summary: "Problem an den Support übergeben", contractRef: "TS-K5031" },
        devices: [{ deviceId: "H1-5031", kind: "hub_h1", status: "online", signalLevel: null, location: null, version: 1 }],
        diagnostics: [
          { diagnosticId: "TS-DDEV03", deviceId: "H1-5031", testType: "connection", code: "SIM-U03", values: { lokal: "erreichbar", extern: "ausgefallen" }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" },
        ],
        diagnosisState: "escalated",
        actions: [],
        tickets: [
          {
            ticketId: "TS-TDEV03",
            summary: "Bekannte Anschlussstörung, kein Neustart möglich.",
            diagnosticIds: ["TS-DDEV03"],
            stepsTaken: ["Diagnose (connection)"],
            contactPreference: "phone",
            priority: "high",
            status: "callback_scheduled",
            version: 2,
            callback: { id: "dev-callback-eva", start: "2026-09-30T08:00:00.000Z", end: "2026-09-30T08:30:00.000Z", weekdayLabel: "Mittwoch", status: "confirmed", version: 1 },
          },
        ],
        outbox: [
          { label: "Demo-Bestätigung – nicht versendet", detail: "TS-TDEV03: Supportticket angelegt (Priorität hoch)." },
          { label: "Demo-Bestätigung – nicht versendet", detail: "TS-TDEV03: Rückruf bestätigt, Mittwoch 30.09.2026." },
        ],
        t0Date: "2026-09-26",
      },
    };
  }
  if (devRole === "deniz") {
    return {
      ...EMPTY_TECH_DATA,
      tech: {
        role: { id: "TS-C202", displayName: "Deniz Weber", summary: "Internetverbindung ist ausgefallen", contractRef: "TS-K5021" },
        devices: [
          { deviceId: "H1-5021", kind: "hub_h1", status: "online", signalLevel: null, location: null, version: 1 },
          { deviceId: "N1-5022", kind: "node_n1", status: "online", signalLevel: 0, location: "Büro", version: 2 },
        ],
        diagnostics: [{ diagnosticId: "TS-DDEV02", deviceId: "N1-5022", testType: "status", code: "SIM-N02", values: { status: "hung" }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" }],
        diagnosisState: "action_pending",
        actions: [{ actionId: "TS-ADEV02", deviceId: "N1-5022", status: "done", createdAt: "2026-09-26T09:01:00.000Z" }],
        tickets: [],
        outbox: [],
        t0Date: "2026-09-26",
      },
    };
  }
  // "mira"
  return {
    ...EMPTY_TECH_DATA,
    tech: {
      role: { id: "TS-C201", displayName: "Mira König", summary: "WLAN im Arbeitszimmer ist langsam", contractRef: "TS-K5011" },
      devices: [
        { deviceId: "H1-5011", kind: "hub_h1", status: "online", signalLevel: null, location: null, version: 1 },
        { deviceId: "N1-5012", kind: "node_n1", status: "online", signalLevel: 18, location: "Arbeitszimmer", version: 1 },
      ],
      diagnostics: [{ diagnosticId: "TS-DDEV01", deviceId: "N1-5012", testType: "speed", code: "SIM-W01", values: { mbit_s: 18 }, simulated: true, createdAt: "2026-09-26T09:00:00.000Z" }],
      diagnosisState: "diagnosed",
      actions: [],
      tickets: [],
      outbox: [],
      t0Date: "2026-09-26",
    },
  };
}

/**
 * Realistische Fachdaten-Fixturen der Hotelrezeption für `?state=…&role=…` (Auftrag E8-08 §5) -
 * dieselben Kennungen wie die echten Seeds (E8-07 §5/§9, Briefing §3.4). Kein Aufruf einer echten
 * Route - rein lokal.
 */
export type HotelDevRole = "anna" | "kovacs" | "michael";

/**
 * Dev-Fixturen des Patientenservice (Auftrag E15-04b §5): `offer` = abgesagter Termin + Vorschläge mit
 * Countdown, `booked` = gebuchter Termin, Vorgang, vorgemerkte Übergabe und beobachtete Ereignisse,
 * `empty` = nur der abgesagte Termin, ohne Beobachtungen (Karte vor dem Agenten verborgen).
 */
export type EmotiveDevRole = "offer" | "booked" | "empty";

export type ScenarioDevRole = SupportDevRole | TechDevRole | HotelDevRole | EmotiveDevRole;

const EMOTIVE_DEV_CANCELLED = { appointmentId: "dev-apt-0", label: "Kontrolltermin", startsAt: "2026-10-14T08:00:00.000Z", startsAtLabel: "Mittwoch, 14. Oktober, 10:00 Uhr", durationMinutes: 20, state: "cancelled" as const };

function emotiveFixture(devRole_: EmotiveDevRole): EmotiveScenarioData {
  const base = { role: null, patient: { demoId: "DEV-EMO-1", displayName: "Dev Patientin", version: 1 }, cases: [], handoff: null, feedback: null, outbox: [], t0Date: "2026-10-13" };
  if (devRole_ === "booked") {
    return {
      emotive: {
        ...base,
        patient: { ...base.patient, version: 2 },
        appointments: [EMOTIVE_DEV_CANCELLED, { appointmentId: "dev-apt-1", label: "Kontrolltermin", startsAt: "2026-10-15T07:20:00.000Z", startsAtLabel: "Donnerstag, 15. Oktober, 9:20 Uhr", durationMinutes: 20, state: "booked" }],
        activeOffer: null,
        cases: [{ caseNo: "EM-C1DEV0", kind: "waitlist", summary: "Nachrückliste für einen früheren Termin.", state: "open" }],
        handoff: { state: "noted", note: null },
        outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "Kontrolltermin am 15.10.2026 gebucht; Vorgang EM-C1DEV0 angelegt." }],
      },
    };
  }
  if (devRole_ === "offer") {
    return {
      emotive: {
        ...base,
        appointments: [EMOTIVE_DEV_CANCELLED],
        activeOffer: {
          offerId: "dev-offer-1",
          expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          slots: [
            { slotId: "dev-slot-1", startsAt: "2026-10-15T07:20:00.000Z", startsAtLabel: "Donnerstag, 15. Oktober, 9:20 Uhr", durationMinutes: 20, label: "Kontrolltermin" },
            { slotId: "dev-slot-2", startsAt: "2026-10-16T12:40:00.000Z", startsAtLabel: "Freitag, 16. Oktober, 14:40 Uhr", durationMinutes: 20, label: "Kontrolltermin" },
          ],
        },
      },
    };
  }
  return { emotive: { ...base, appointments: [EMOTIVE_DEV_CANCELLED], activeOffer: null } };
}

const HOTEL_DEV_T0 = "2026-09-26";

/** 22 Nächte T0…T0+21 mit voller Kapazität (Auftrag E8-07 §5: 12/18/12/6 Zimmer, 12 Parkplätze), optional je Kategorie/Parkplatz um die übergebenen Daten reduziert (eigene Buchung belegt sichtbar ein Zimmer/einen Parkplatz). */
function buildDevOccupancy(t0: string, categoryDeductions: Partial<Record<"single" | "comfort_double" | "superior_double" | "family", string[]>> = {}, parkingDeductions: string[] = []): HotelOccupancyNight[] {
  const totals = { single: 12, comfort_double: 18, superior_double: 12, family: 6 } as const;
  const start = new Date(`${t0}T00:00:00Z`);
  const weekdayFormatter = new Intl.DateTimeFormat(localeTag(getActiveLocale()), { weekday: "long", timeZone: "UTC" });
  const nights: HotelOccupancyNight[] = [];
  for (let i = 0; i < 22; i += 1) {
    const day = new Date(start.getTime() + i * 86_400_000);
    const date = day.toISOString().slice(0, 10);
    const categories = Object.fromEntries(
      (Object.keys(totals) as (keyof typeof totals)[]).map((category) => {
        const total = totals[category];
        const deducted = (categoryDeductions[category] ?? []).includes(date) ? 1 : 0;
        return [category, { free: total - deducted, total }];
      }),
    ) as HotelOccupancyNight["categories"];
    const parkingTotal = 12;
    const parkingDeducted = parkingDeductions.includes(date) ? 1 : 0;
    nights.push({ date, weekdayLabel: weekdayFormatter.format(day), categories, parking: { free: parkingTotal - parkingDeducted, total: parkingTotal } });
  }
  return nights;
}

function dateAtOffset(t0: string, offsetDays: number): string {
  const day = new Date(`${t0}T00:00:00Z`).getTime() + offsetDays * 86_400_000;
  return new Date(day).toISOString().slice(0, 10);
}

function hotelFixture(devRole_: HotelDevRole): HotelScenarioData {
  const weekdayFormatter = new Intl.DateTimeFormat(localeTag(getActiveLocale()), { weekday: "long", timeZone: "UTC" });
  const weekdayAt = (offset: number) => weekdayFormatter.format(new Date(`${dateAtOffset(HOTEL_DEV_T0, offset)}T00:00:00Z`));

  if (devRole_ === "kovacs") {
    const arrival = dateAtOffset(HOTEL_DEV_T0, 17);
    const departure = dateAtOffset(HOTEL_DEV_T0, 20);
    const nights = [dateAtOffset(HOTEL_DEV_T0, 17), dateAtOffset(HOTEL_DEV_T0, 18), dateAtOffset(HOTEL_DEV_T0, 19)];
    const booking = {
      bookingId: "HT-B302",
      status: "confirmed" as const,
      version: 2,
      category: "family" as const,
      arrivalDate: arrival,
      departureDate: departure,
      weekdayLabelArrival: weekdayAt(17),
      weekdayLabelDeparture: weekdayAt(20),
      nights: 3,
      adults: 2,
      childrenAges: [5, 9],
      breakfast: true,
      parking: false,
      positions: [
        { label: "Familienzimmer, 3 Nacht/Nächte × 189 €", totalEur: 567 },
        { label: "Frühstück, 3 Nacht/Nächte × 40 €", totalEur: 120 },
      ],
      totalEur: 687,
      arrivalNote: null,
    };
    return {
      ...EMPTY_HOTEL_DATA,
      knownCategories: { family: { category: "family", available: true, priceEur: 189, maxOccupancy: 4, accessibleNote: null, recommended: false } },
      lastQuote: {
        ok: true,
        quoteId: "HT-QDEV02",
        category: "family",
        positions: booking.positions,
        totalEur: 687,
        previousTotalEur: 687,
        differenceEur: 0,
        version: 2,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        alternatives: null,
        message: "Umbuchung auf die Ausweichtermine bestätigt: weiterhin 687 €.",
      },
      lastCommit: { ok: true, message: "Buchung HT-B302 geändert (Version 2).", alreadyCommitted: false, booking, alternatives: null },
      hotel: {
        role: { id: "HT-G302", displayName: "Familie Kovács", summary: "Bestehende Familienbuchung, möchte ggf. verlängern oder umbuchen." },
        bookings: [booking],
        activeQuote: null,
        guestRequests: [],
        occupancy: buildDevOccupancy(HOTEL_DEV_T0, { family: nights }),
        outbox: [{ label: "Demo-Bestätigung – nicht versendet", detail: "HT-B302: Umbuchung bestätigt (Version 2, 687 €)." }],
        t0Date: HOTEL_DEV_T0,
      },
    };
  }

  if (devRole_ === "michael") {
    const booking = {
      bookingId: "HT-B303",
      status: "checked_in" as const,
      version: 1,
      category: "superior_double" as const,
      arrivalDate: dateAtOffset(HOTEL_DEV_T0, -1),
      departureDate: dateAtOffset(HOTEL_DEV_T0, 1),
      weekdayLabelArrival: weekdayAt(-1),
      weekdayLabelDeparture: weekdayAt(1),
      nights: 2,
      adults: 1,
      childrenAges: [],
      breakfast: false,
      parking: false,
      positions: [{ label: "Superior-Doppelzimmer, 2 Nacht/Nächte × 149 €", totalEur: 298 }],
      totalEur: 298,
      arrivalNote: null,
    };
    return {
      ...EMPTY_HOTEL_DATA,
      knownCategories: { superior_double: { category: "superior_double", available: true, priceEur: 149, maxOccupancy: 2, accessibleNote: null, recommended: false } },
      lastGuestRequest: {
        ok: true,
        message: "Late-Checkout-Wunsch aufgenommen, wird geprüft.",
        request: { requestId: "HT-RDEV03", bookingId: "HT-B303", type: "late_checkout", status: "pending_review", description: "Später Check-out gewünscht, bis ca. 13 Uhr.", priority: "normal", createdAt: `${HOTEL_DEV_T0}T09:00:00.000Z` },
      },
      lastCancel: { ok: false, message: "Ein bereits eingecheckter Aufenthalt wird nie automatisch storniert." },
      hotel: {
        role: { id: "HT-G303", displayName: "Michael Brandt", summary: "Bereits eingecheckt, Superior-Doppelzimmer." },
        bookings: [booking],
        activeQuote: null,
        guestRequests: [{ requestId: "HT-RDEV03", bookingId: "HT-B303", type: "late_checkout", status: "pending_review", description: "Später Check-out gewünscht, bis ca. 13 Uhr.", priority: "normal", createdAt: `${HOTEL_DEV_T0}T09:00:00.000Z` }],
        occupancy: buildDevOccupancy(HOTEL_DEV_T0, { superior_double: [HOTEL_DEV_T0] }),
        outbox: [],
        t0Date: HOTEL_DEV_T0,
      },
    };
  }

  // "anna": aktives Angebot, noch keine Buchung.
  const arrival = dateAtOffset(HOTEL_DEV_T0, 7);
  const departure = dateAtOffset(HOTEL_DEV_T0, 9);
  return {
    ...EMPTY_HOTEL_DATA,
    knownCategories: {
      comfort_double: { category: "comfort_double", available: true, priceEur: 119, maxOccupancy: 2, accessibleNote: null, recommended: true },
      superior_double: { category: "superior_double", available: true, priceEur: 149, maxOccupancy: 2, accessibleNote: null, recommended: false },
    },
    lastAvailability: {
      found: true,
      categories: [
        { category: "comfort_double", available: true, priceEur: 119, maxOccupancy: 2, accessibleNote: null, recommended: true },
        { category: "superior_double", available: true, priceEur: 149, maxOccupancy: 2, accessibleNote: null, recommended: false },
      ],
      parkingAvailable: true,
      alternatives: null,
      message: "Komfort- und Superior-Doppelzimmer verfügbar, Parkplatz frei.",
    },
    lastQuote: {
      ok: true,
      quoteId: "HT-QDEV01",
      category: "comfort_double",
      positions: [
        { label: "Komfort-Doppelzimmer, 2 Nacht/Nächte × 119 €", totalEur: 238 },
        { label: "Frühstück, 2 Nacht/Nächte × 32 €", totalEur: 64 },
        { label: "Parkplatz, 2 Nacht/Nächte × 12 €", totalEur: 24 },
      ],
      totalEur: 326,
      version: 1,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      alternatives: null,
      message: "Angebot erstellt: 326 €.",
    },
    hotel: {
      role: { id: "HT-G301", displayName: "Anna Seidel", summary: "Sucht ein Doppelzimmer für zwei Personen" },
      bookings: [],
      activeQuote: { quoteId: "HT-QDEV01", category: "comfort_double", arrivalDate: arrival, departureDate: departure, totalEur: 326, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(), bookingId: null, parking: true },
      guestRequests: [],
      occupancy: buildDevOccupancy(HOTEL_DEV_T0),
      outbox: [],
      t0Date: HOTEL_DEV_T0,
    },
  };
}

export function buildDevScenarioStatePatch(scenario: GenericScenarioId, target: DevScenarioState, devRole_: ScenarioDevRole = "lea"): Partial<RealScenarioSessionState> {
  if (target === "none") return {};

  const role = devRole(scenario);
  const session = { sessionId: "dev-session", sessionToken: "dev-token" };
  const scenarioData =
    scenario === "support" ? supportFixture(devRole_ as SupportDevRole) : scenario === "techsupport" ? techFixture(devRole_ as TechDevRole) : scenario === "hotel" ? hotelFixture(devRole_ as HotelDevRole) : scenario === "emotive" ? emotiveFixture(devRole_ as EmotiveDevRole) : null;
  const emotivePatch: Partial<RealScenarioSessionState> =
    scenario === "emotive"
      ? {
          selectedRoleId: "EM-R01",
          hideHintFromAgent: devRole_ === "empty",
          observations: devRole_ === "booked" ? { interruptions: 1, pausesWaited: 1 } : { interruptions: 0, pausesWaited: 0 },
        }
      : {};

  // Auftrag E15-04a: beim Patientenservice zeigt `?state=roleSelected` die Vorgesprächsfläche samt
  // vier Startkarten (Rollenwahl-Schritt, ohne Auswahl) - die Karte ist dort freiwillig. Reine
  // Entwicklungsdaten, ausdrücklich keine echten Kartentexte.
  if (target === "roleSelected" && scenario === "emotive") {
    return {
      startStep: "role",
      roles: ["EM-R01", "EM-R02", "EM-R03", "EM-R04"].map((id, index) => ({
        id,
        displayName: `Entwicklungs-Startkarte ${index + 1}`,
        summary: "Beispieltext für die Entwicklung (Dev-Zustand, kein echter Kartentext).",
        visibleIds: [],
      })),
      demoIdentity: { patientName: "Dev Patientin", patientId: "DEV-EMO-1", cancelledAppointmentLabel: "Kontrolltermin" },
      selectedRoleId: null,
    };
  }

  if (target === "roleSelected") {
    return {
      startStep: "ready",
      roles: [{ id: role.id, displayName: role.displayName, summary: role.summary, visibleIds: ["DEV-0001"] }],
      selectedRoleId: role.id,
    };
  }

  if (target === "active") {
    return {
      phase: "active",
      session,
      role,
      roleLocked: false,
      remainingSeconds: 480,
      connectionStatus: "connected",
      voiceState: "listening",
      events: devEvents(),
      transcript: DEV_TRANSCRIPT,
      scenarioData,
      ...emotivePatch,
    };
  }

  if (target === "afterCall") {
    return {
      phase: "afterCall",
      session,
      role,
      roleLocked: true,
      remainingSeconds: 240,
      connectionStatus: "disconnected",
      voiceState: "ended",
      events: devEvents(),
      transcript: DEV_TRANSCRIPT,
      endReason: "manual",
      scenarioData,
      ...emotivePatch,
    };
  }

  // "ended"
  return {
    phase: "ended",
    session,
    role,
    roleLocked: true,
    remainingSeconds: 0,
    connectionStatus: "disconnected",
    voiceState: "ended",
    events: devEvents(),
    transcript: DEV_TRANSCRIPT,
    endReason: "manual",
    scenarioData,
    ...emotivePatch,
  };
}
