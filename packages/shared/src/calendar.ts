import { z } from "zod";

/**
 * Vertrag für den internen Slot-Kalender nach ADR-004 (Auftrag E8-01 §4). Genutzt von
 * `apps/api/src/lib/calendar.ts` und den szenariospezifischen Werkzeugen ab E8-03/05
 * (`service_find_slots`/`service_commit_appointment`, `tech_find_callback_slots`/
 * `tech_book_callback`, …) - hier nur die geteilte Form, keine Route in diesem Auftrag.
 */
export const CalendarSlotSchema = z.object({
  resourceKey: z.string(),
  /** Tage relativ zu T0 der Sitzung (Briefing §0.4). */
  dayOffset: z.number().int(),
  /** Minuten seit lokaler Mitternacht (Europe/Budapest). */
  startMinute: z.number().int().nonnegative(),
  durationMinutes: z.number().int().positive(),
  /** Aufgelöste Zeitpunkte (ISO 8601, UTC) für die Anzeige. */
  start: z.string(),
  end: z.string(),
});
export type CalendarSlot = z.infer<typeof CalendarSlotSchema>;

export const AppointmentStatusSchema = z.enum(["confirmed", "rescheduled", "cancelled"]);
export type AppointmentStatus = z.infer<typeof AppointmentStatusSchema>;

export const AppointmentSchema = z.object({
  id: z.string(),
  scenario: z.string(),
  resourceKey: z.string(),
  start: z.string(),
  end: z.string(),
  status: AppointmentStatusSchema,
  caseRef: z.string().nullable(),
  version: z.number().int().positive(),
});
export type Appointment = z.infer<typeof AppointmentSchema>;

/**
 * Fachliche Ablehnungen des Kalenders (Briefing §4.1: "erwartete fachliche Ablehnungen ...
 * sind von technischen Fehlern unterscheidbar") - kein technischer Fehler, sondern ein
 * erfolgreich geprüftes negatives Ergebnis.
 */
export const CalendarRejectionSchema = z.enum(["slot_taken", "outside_hours", "too_late_to_change", "stale_version", "unknown_resource", "not_found"]);
export type CalendarRejection = z.infer<typeof CalendarRejectionSchema>;
