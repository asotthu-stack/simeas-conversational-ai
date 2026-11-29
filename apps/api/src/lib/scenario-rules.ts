import type { HotelCategory, ScenarioId, ServiceKind } from "@simeas/shared";
import { DEMO_TIME_ZONE } from "./demo-dates.js";

/**
 * Geschäftsregeln der Service-Hotline "SIMEAS Objektservice" als eine Quelle (Auftrag E8-03 §1,
 * Briefing §1.2): Backend-Validierung (`lib/service.ts`), Seeds (`seed.ts`), die
 * Wissensartikel-Konsistenzprüfung (`SCENARIO_RULE_CONSTANTS.support` unten) und der Bericht
 * lesen ausschließlich diese Werte - nirgends doppelt gepflegt.
 */
export const SUPPORT_PACKAGES: Record<ServiceKind, { priceEur: number; durationMinutes: number; resourceKeys: string[] }> = {
  office: { priceEur: 89, durationMinutes: 90, resourceKeys: ["team-a"] },
  stairwell: { priceEur: 49, durationMinutes: 60, resourceKeys: ["team-a", "team-b"] },
  windows: { priceEur: 99, durationMinutes: 90, resourceKeys: ["team-b"] },
};

export const SUPPORT_RULES = {
  /** Servicezeiten Mo-Fr 08:00-17:00, Slotraster 30 min (Briefing §1.2). */
  SERVICE_HOURS_START: "08:00",
  SERVICE_HOURS_END: "17:00",
  SLOT_MINUTES: 30,
  /** Kostenfreie Umbuchung bis 24h vor Beginn, danach `manual_review` (Briefing §1.2). */
  RESCHEDULE_MIN_NOTICE_HOURS: 24,
  /** Nachbesserung für einen erledigten Auftrag innerhalb dieser Frist, einmalig, kostenlos (Briefing §1.2). */
  REMEDIATION_WINDOW_DAYS: 7,
  /** Rückrufservice Mo-Fr 09:00-17:00 (Briefing §1.2) - der Agent selbst nimmt Anliegen jederzeit auf. */
  CALLBACK_HOURS_START: "09:00",
  CALLBACK_HOURS_END: "17:00",
} as const;

/**
 * Geschäftsregeln des technischen Supports "SIMEAS Connect" als eine Quelle (Auftrag E8-05 §1,
 * Briefing §2.2/§2.3): Seeds (`seed-data/techsupport.ts`), Simulator (`lib/tech-simulator.ts`),
 * Werkzeuge (`routes/techsupport-tools.ts`), Wissensartikel-Konsistenzprüfung
 * (`SCENARIO_RULE_CONSTANTS.techsupport` unten) und der Bericht lesen ausschließlich diese Werte.
 */
export const TECH_DEVICE_KINDS = ["hub_h1", "node_n1"] as const;

/** Fiktive Diagnosecodes (Briefing §2.3): SIM-W01 schwaches Signal N1, SIM-N02 Knoten hängt, SIM-U03 bekannte Anschlussstörung. */
export const TECH_DIAGNOSTIC_CODES = ["SIM-W01", "SIM-N02", "SIM-U03"] as const;

export const TECH_RULES = {
  /** Rückruf-Betriebszeiten Mo-Fr 09:00-17:00, 30-Minuten-Slots, ein Demo-Supportmitarbeiter (Briefing §2.3). */
  CALLBACK_HOURS_START: "09:00",
  CALLBACK_HOURS_END: "17:00",
  CALLBACK_SLOT_MINUTES: 30,
  /** Mira: synthetischer Test 18 Mbit/s vor, 72 Mbit/s nach dem Standortwechsel (Briefing §2.4). */
  WEAK_SIGNAL_BEFORE_MBPS: 18,
  WEAK_SIGNAL_AFTER_MBPS: 72,
  /** Signalstufen-Schwellen für die "signal"-Diagnose (Mbit/s-Grenzen, eigene Demo-Konvention). */
  SIGNAL_LEVEL_WEAK_BELOW_MBPS: 30,
  SIGNAL_LEVEL_STRONG_AT_OR_ABOVE_MBPS: 60,
} as const;

/**
 * Geschäftsregeln der Hotelrezeption "Hotel Seebogen" (Auftrag E8-07 §1, Briefing §3.1/§3.2):
 * Seeds (`seed-data/hotel.ts`), Fachlogik (`lib/hotel.ts`), Werkzeuge (`routes/hotel-tools.ts`),
 * Wissensartikel-Konsistenzprüfung (`SCENARIO_RULE_CONSTANTS.hotel` unten) und der Bericht lesen
 * ausschließlich diese Werte - nirgends doppelt gepflegt.
 */
export const HOTEL_CATEGORIES = ["single", "comfort_double", "superior_double", "family"] as const;

export const HOTEL_CATEGORY_INFO: Record<HotelCategory, { priceEur: number; maxOccupancy: number; roomCount: number; label: string }> = {
  single: { priceEur: 89, maxOccupancy: 1, roomCount: 12, label: "Einzelzimmer" },
  comfort_double: { priceEur: 119, maxOccupancy: 2, roomCount: 18, label: "Komfort-Doppelzimmer" },
  superior_double: { priceEur: 149, maxOccupancy: 2, roomCount: 12, label: "Superior-Doppelzimmer" },
  family: { priceEur: 189, maxOccupancy: 4, roomCount: 6, label: "Familienzimmer" },
};

export const HOTEL_RULES = {
  /** Check-in ab 15:00, Check-out bis 11:00 (Briefing §3.2, nur informativ - keine Zugangssteuerung in dieser Version). */
  CHECK_IN_TIME: "15:00",
  CHECK_OUT_TIME: "11:00",
  /** Frühstück 07:00-10:00, Preise je Altersgruppe und Nacht (Briefing §3.2). */
  BREAKFAST_ADULT_MIN_AGE: 12,
  BREAKFAST_ADULT_EUR: 16,
  BREAKFAST_CHILD_MIN_AGE: 6,
  BREAKFAST_CHILD_EUR: 8,
  /** Parkplatz 12 EUR/Nacht, 12 Plätze insgesamt, höchstens einer je Buchung (Briefing §3.1/§3.2). */
  PARKING_EUR_PER_NIGHT: 12,
  PARKING_TOTAL_SPOTS: 12,
  /** Late Check-out bis 13:00, 25 EUR je Aufenthalt, nur als Anfrage - nie als Preisposition (Briefing §3.2). */
  LATE_CHECKOUT_FEE_EUR: 25,
  /** 1-7 Nächte, höchstens 4 Personen je Buchung, genau ein Zimmer (Briefing §3.2). */
  MIN_NIGHTS: 1,
  MAX_NIGHTS: 7,
  MAX_PERSONS: 4,
  /** Angebot gilt 5 Minuten innerhalb der Sitzung (Briefing §3.2/§3.6). */
  QUOTE_TTL_MINUTES: 5,
  /** Kostenfreie Stornierung/automatische Umbuchung nur bis 18:00 Uhr (Europe/Budapest) am Vortag der Anreise (Briefing §3.2). */
  CHANGE_CUTOFF_HOUR: 18,
  /** Zwei der zwölf Superior-Zimmer sind stufenlos zugänglich (Briefing §3.1/§3.4), feste Kennungen aus `seed-data/hotel.ts`. */
  ACCESSIBLE_ROOM_IDS: ["SUP-01", "SUP-02"] as string[],
} as const;

/**
 * Geschäftsregeln des fiktiven Patientenservice "SIMEAS DemoCare" (Szenario `emotive`, Auftrag
 * E15-01 §1): Seeds (`seed-data/emotive.ts`), Fachlogik (`lib/emotive.ts`), Werkzeuge
 * (`routes/emotive-tools.ts`) und die Wissensartikel-Konsistenzprüfung
 * (`SCENARIO_RULE_CONSTANTS.emotive` unten) lesen ausschließlich diese Werte.
 *
 * Fachgrenze: Terminbezeichnungen tragen weder Fachrichtung noch Anlass; in der Datenbank
 * stehen keine Gesundheitsangaben (nur die sachliche Kurzzusammenfassung, hart begrenzt).
 *
 * Auftrag E15-09a §2: In `demo_emotive_slots.label`/`demo_emotive_appointments.label` steht nur
 * noch einer dieser Schlüssel, kein Anzeigetext. Übersetzt wird beim Lesen
 * (`lib/i18n/texts.ts` `emotiveAppointmentLabel`, Tabelle `EMOTIVE_APPOINTMENT_LABEL`).
 */
export const EMOTIVE_APPOINTMENT_KINDS = ["checkup", "routine", "screening"] as const;
export type EmotiveAppointmentKind = (typeof EMOTIVE_APPOINTMENT_KINDS)[number];

export const EMOTIVE_RULES = {
  /**
   * Zeitzone der Demo-Praxis (E15-07a): gesprochene Zeiten per `Intl`, nie über einen festen Offset
   * (Sommerzeitwechsel). Auftrag E15-07b §3: aus der projektweiten Zone abgeleitet statt eigenem
   * Literal "Europe/Berlin" (gleiche Uhrzeit und Sommerzeitumstellung, Befund B-09).
   */
  TIME_ZONE: DEMO_TIME_ZONE,
  /** Praxiszeiten Mo-Fr 08:00-17:00, Slotraster 20 min. */
  OFFICE_HOURS_START: "08:00",
  OFFICE_HOURS_END: "17:00",
  SLOT_MINUTES: 20,
  /** Ein Terminangebot gilt 5 Minuten (wie das Hotelangebot). */
  OFFER_VALID_MINUTES: 5,
  MAX_SLOTS_PER_SEARCH: 3,
  /** Rückrufzeiten Mo-Fr 09:00-16:00 - der Agent nimmt Anliegen jederzeit auf. */
  CALLBACK_HOURS_START: "09:00",
  CALLBACK_HOURS_END: "16:00",
  CASE_SUMMARY_MAX_CHARS: 200,
  /** Die Übergabe wird nur vorgemerkt - es wird niemand verbunden. */
  HANDOFF_IS_SIMULATED: true,
} as const;

/**
 * Registrierte Regelkonstanten je Szenario (Auftrag E8-01 §5), gegen die
 * `lib/knowledge.ts` `checkRuleConsistency` die `rules`-Zahlwerte der Wissensartikel prüft.
 * Die Schlüssel hier sind die in `knowledge/support/*.md`/`knowledge/techsupport/*.md` unter
 * `rules:` verwendeten Namen.
 */
export const SCENARIO_RULE_CONSTANTS: Partial<Record<ScenarioId, Record<string, number>>> = {
  support: {
    office_price_eur: SUPPORT_PACKAGES.office.priceEur,
    office_duration_minutes: SUPPORT_PACKAGES.office.durationMinutes,
    stairwell_price_eur: SUPPORT_PACKAGES.stairwell.priceEur,
    stairwell_duration_minutes: SUPPORT_PACKAGES.stairwell.durationMinutes,
    windows_price_eur: SUPPORT_PACKAGES.windows.priceEur,
    windows_duration_minutes: SUPPORT_PACKAGES.windows.durationMinutes,
    reschedule_min_notice_hours: SUPPORT_RULES.RESCHEDULE_MIN_NOTICE_HOURS,
    remediation_window_days: SUPPORT_RULES.REMEDIATION_WINDOW_DAYS,
    slot_minutes: SUPPORT_RULES.SLOT_MINUTES,
  },
  techsupport: {
    callback_slot_minutes: TECH_RULES.CALLBACK_SLOT_MINUTES,
    weak_signal_before_mbps: TECH_RULES.WEAK_SIGNAL_BEFORE_MBPS,
    weak_signal_after_mbps: TECH_RULES.WEAK_SIGNAL_AFTER_MBPS,
  },
  hotel: {
    single_price_eur: HOTEL_CATEGORY_INFO.single.priceEur,
    comfort_double_price_eur: HOTEL_CATEGORY_INFO.comfort_double.priceEur,
    superior_double_price_eur: HOTEL_CATEGORY_INFO.superior_double.priceEur,
    family_price_eur: HOTEL_CATEGORY_INFO.family.priceEur,
    breakfast_adult_eur: HOTEL_RULES.BREAKFAST_ADULT_EUR,
    breakfast_child_eur: HOTEL_RULES.BREAKFAST_CHILD_EUR,
    parking_eur_per_night: HOTEL_RULES.PARKING_EUR_PER_NIGHT,
    parking_total_spots: HOTEL_RULES.PARKING_TOTAL_SPOTS,
    late_checkout_fee_eur: HOTEL_RULES.LATE_CHECKOUT_FEE_EUR,
    max_nights: HOTEL_RULES.MAX_NIGHTS,
    max_persons: HOTEL_RULES.MAX_PERSONS,
  },
  emotive: {
    slot_minutes: EMOTIVE_RULES.SLOT_MINUTES,
    offer_valid_minutes: EMOTIVE_RULES.OFFER_VALID_MINUTES,
    max_slots_per_search: EMOTIVE_RULES.MAX_SLOTS_PER_SEARCH,
    case_summary_max_chars: EMOTIVE_RULES.CASE_SUMMARY_MAX_CHARS,
  },
};
