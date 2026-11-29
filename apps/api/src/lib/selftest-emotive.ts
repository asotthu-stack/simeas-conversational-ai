import type { Language } from "@simeas/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { demoEmotiveOffers, demoEmotiveSlots } from "../db/schema.js";
import { EMOTIVE_RULES } from "./scenario-rules.js";
import { civilTimeInBudapest } from "./demo-dates.js";
import { signBody } from "./hmac.js";
import { spokenDateTimeLabel } from "./i18n/dates.js";

/**
 * Selbsttest des Szenarios `emotive` (Auftrag E15-02 §3): läuft gegen die INTERNEN Rückrufe
 * `/api/internal/emotive/*` (HMAC-signiert, ohne n8n) auf einer bereits angelegten Dry-Sitzung
 * mit gewählter Startkarte. Jeder Schritt meldet `passed`/`failed`; ein Schritt, dessen
 * Voraussetzung fehlt, wird `skipped` und zählt NIE als bestanden - `ok` ist nur wahr, wenn
 * ausnahmslos jeder Schritt bestanden ist.
 */

export type EmotiveSelftestStatus = "passed" | "failed" | "skipped";
export interface EmotiveSelftestStep {
  step: string;
  status: EmotiveSelftestStatus;
  expected: string;
  actual: string;
}
export interface EmotiveSelftestReport {
  ok: boolean;
  passed: number;
  failed: number;
  skipped: number;
  steps: EmotiveSelftestStep[];
}

type Json = Record<string, unknown>;

/**
 * E15-07a / E15-09e (B-15): ein Beschriftungsfeld muss lokal gesprochen lesbar sein - kein "Z",
 * kein ISO-"T", keine ISO-Zeichenkette - und genau der Text sein, den `spokenDateTimeLabel` für
 * den Zeitpunkt in der Sitzungssprache erzeugt. Verglichen wird gegen dieselbe Quelle statt gegen
 * einen hier nachgebauten (früher deutschen, "… Uhr") Text; die Budapester Ortszeit wird
 * zusätzlich unabhängig geprüft.
 */
export function spokenLabelFindings(where: string, instant: unknown, label: unknown, lang: Language): string[] {
  if (typeof label !== "string" || label.length === 0) return [`${where}: startsAtLabel fehlt`];
  const findings: string[] = [];
  if (/\d{4}-\d{2}-\d{2}|\dT\d|\dZ\b/.test(label)) findings.push(`${where}: Label wirkt wie ISO-Wert`);
  if (typeof instant === "string") {
    const date = new Date(instant);
    const local = civilTimeInBudapest(date);
    const localTime = `${local.hour}:${String(local.minute).padStart(2, "0")}`;
    if (!new RegExp(`(^|\\D)${localTime}(\\D|$)`).test(label)) findings.push(`${where}: lokale Zeit ${localTime} nicht im Label`);
    const expected = spokenDateTimeLabel(date, lang);
    if (label !== expected) findings.push(`${where}: Label "${label}" weicht von "${expected}" (${lang}) ab`);
  }
  return findings;
}

export async function runEmotiveSelftest(app: FastifyInstance, db: Db, config: Config, sessionId: string, lang: Language = "de"): Promise<EmotiveSelftestReport> {
  const steps: EmotiveSelftestStep[] = [];
  const secret = config.N8N_WEBHOOK_SECRET;

  async function call(path: string, payload: Json): Promise<Json> {
    if (!secret) throw new Error("N8N_WEBHOOK_SECRET fehlt");
    const raw = JSON.stringify(payload);
    const response = await app.inject({
      method: "POST",
      url: `/api/internal/emotive/${path}`,
      payload: raw,
      headers: { "content-type": "application/json", "x-simeas-signature": signBody(raw, secret) },
    });
    return { httpStatus: response.statusCode, ...(response.json() as Json) };
  }

  const record = (step: string, expected: string, actual: string, passed: boolean): boolean => {
    steps.push({ step, status: passed ? "passed" : "failed", expected, actual });
    return passed;
  };
  const skip = (step: string, expected: string, why: string): void => {
    steps.push({ step, status: "skipped", expected, actual: `übersprungen: ${why}` });
  };
  const errorOf = (r: Json): string => (typeof r.error === "string" ? r.error : r.ok === true || r.found === true ? "none" : "unknown");
  const expectError = (step: string, r: Json, code: string): boolean => record(step, `ok:false, error=${code}`, `ok=${String(r.ok)}, error=${errorOf(r)}`, r.ok === false && r.error === code);
  const op = (label: string): string => `selftest-${sessionId}-${label}`;

  // 1. Kontext lesen
  const context = await call("context", { sessionId });
  const version = typeof (context.patient as Json | undefined)?.version === "number" ? ((context.patient as Json).version as number) : null;
  const contextOk = record("context", "found:true, patient.version, kein gebuchter Termin", `found=${String(context.found)}, version=${String(version)}, booked=${String(context.bookedAppointment ?? null)}`, context.found === true && version !== null && (context.bookedAppointment ?? null) === null);

  // 2. Suche mit Tageszeitfilter
  let offerId: string | null = null;
  let slotIds: string[] = [];
  const spokenFindings: string[] = [];
  const checkLabel = (where: string, instant: unknown, label: unknown): void => {
    spokenFindings.push(...spokenLabelFindings(where, instant, label, lang));
  };
  if (!contextOk) {
    skip("find_morning", "found:true, nur Vormittagstermine", "Kontext nicht bestanden");
  } else {
    const find = await call("find-appointments", { sessionId, timeOfDay: "morning" });
    const slots = Array.isArray(find.slots) ? (find.slots as Array<{ slotId: string; startsAt: string }>) : [];
    const allMorning = slots.every((s) => civilTimeInBudapest(new Date(s.startsAt)).hour < 12);
    const found = record("find_morning", "found:true, mindestens ein Slot, alle vor 12 Uhr", `found=${String(find.found)}, slots=${slots.length}, alleVormittags=${String(allMorning)}`, find.found === true && slots.length > 0 && allMorning);
    for (const s of slots as Array<{ startsAt: string; startsAtLabel?: unknown }>) checkLabel("find.slots", s.startsAt, s.startsAtLabel);
    if (typeof find.expiresInMinutes !== "number" || !Number.isInteger(find.expiresInMinutes) || find.expiresInMinutes < 0) spokenFindings.push("find: expiresInMinutes fehlt oder ist keine ganze Zahl");
    if (found) {
      offerId = String(find.offerId);
      slotIds = slots.map((s) => s.slotId);
    }
  }

  // 3. Angebot (Gültigkeit und Bindung der Slots)
  if (!offerId) {
    skip("offer", "Angebot mit Ablaufzeit liegt vor", "keine Suche");
  } else {
    const [offer] = await db.select().from(demoEmotiveOffers).where(and(eq(demoEmotiveOffers.sessionId, sessionId), eq(demoEmotiveOffers.offerId, offerId))).limit(1);
    record("offer", "Angebot gespeichert, Ablaufzeit in der Zukunft, Slots passen", `gefunden=${String(Boolean(offer))}, slots=${offer?.slotIds.length ?? 0}`, Boolean(offer) && offer.expiresAt.getTime() > Date.now() && offer.slotIds.join() === slotIds.join());
  }

  // 4. Fehlerfall offer_expired (zweites Angebot künstlich abgelaufen; vor der Buchung, sonst greift already_booked)
  const expiredFind = contextOk ? await call("find-appointments", { sessionId, timeOfDay: "any" }) : null;
  if (!expiredFind || expiredFind.found !== true || slotIds.length === 0) {
    skip("offer_expired", "ok:false, error=offer_expired", "kein zweites Angebot");
  } else {
    const expiredOfferId = String(expiredFind.offerId);
    await db.update(demoEmotiveOffers).set({ expiresAt: new Date(Date.now() - 1000) }).where(and(eq(demoEmotiveOffers.sessionId, sessionId), eq(demoEmotiveOffers.offerId, expiredOfferId)));
    const expiredSlot = String(((expiredFind.slots as Array<{ slotId: string }>)[0] ?? { slotId: slotIds[0] }).slotId);
    expectError("offer_expired", await call("book-appointment", { operationId: op("expired"), sessionId, offerId: expiredOfferId, slotId: expiredSlot, expectedVersion: version ?? 1 }), "offer_expired");
  }

  // 5. Fehlerfall slot_taken (ein im Seed vergebener Slot)
  if (!offerId || version === null) {
    skip("slot_taken", "ok:false, error=slot_taken", "kein gültiges Angebot");
  } else {
    const [taken] = await db.select({ slotId: demoEmotiveSlots.slotId }).from(demoEmotiveSlots).where(and(eq(demoEmotiveSlots.sessionId, sessionId), eq(demoEmotiveSlots.taken, true))).limit(1);
    if (!taken) {
      record("slot_taken", "ok:false, error=slot_taken", "kein vergebener Slot in der Sitzung", false);
    } else {
      expectError("slot_taken", await call("book-appointment", { operationId: op("taken"), sessionId, offerId, slotId: taken.slotId, expectedVersion: version }), "slot_taken");
    }
  }

  // 6. Fehlerfall stale_version
  if (!offerId || version === null) {
    skip("stale_version", "ok:false, error=stale_version", "kein gültiges Angebot");
  } else {
    expectError("stale_version", await call("book-appointment", { operationId: op("stale"), sessionId, offerId, slotId: slotIds[0], expectedVersion: version + 5 }), "stale_version");
  }

  // 7. Buchung, 8. Wiederholung (idempotent), 9. weiterer Termin -> already_booked
  let booked = false;
  if (!offerId || version === null) {
    skip("book", "ok:true, version+1, alreadyBooked:false", "kein gültiges Angebot");
    skip("book_repeat", "ok:true, alreadyBooked:true, dieselbe Terminnummer", "keine Buchung");
    skip("already_booked", "ok:false, error=already_booked", "keine Buchung");
  } else {
    const first = await call("book-appointment", { operationId: op("book"), sessionId, offerId, slotId: slotIds[0], expectedVersion: version });
    const firstId = (first.appointment as Json | undefined)?.appointmentId;
    booked = record("book", `ok:true, version=${version + 1}, alreadyBooked:false`, `ok=${String(first.ok)}, version=${String(first.version)}, alreadyBooked=${String(first.alreadyBooked)}`, first.ok === true && first.version === version + 1 && first.alreadyBooked === false);
    if (!booked) {
      skip("book_repeat", "ok:true, alreadyBooked:true, dieselbe Terminnummer", "Buchung nicht bestanden");
      skip("already_booked", "ok:false, error=already_booked", "Buchung nicht bestanden");
    } else {
      const again = await call("book-appointment", { operationId: op("book-again"), sessionId, offerId, slotId: slotIds[0], expectedVersion: version + 1 });
      record("book_repeat", "ok:true, alreadyBooked:true, dieselbe Terminnummer", `ok=${String(again.ok)}, alreadyBooked=${String(again.alreadyBooked)}, gleicheNummer=${String((again.appointment as Json | undefined)?.appointmentId === firstId)}`, again.ok === true && again.alreadyBooked === true && (again.appointment as Json | undefined)?.appointmentId === firstId);
      if (slotIds.length > 1) {
        expectError("already_booked", await call("book-appointment", { operationId: op("second"), sessionId, offerId, slotId: slotIds[1], expectedVersion: version + 1 }), "already_booked");
      } else {
        skip("already_booked", "ok:false, error=already_booked", "nur ein Slot im Angebot");
      }
    }
  }

  // 10. Nachrückliste/Rückruf als Vorgang, 11. Idempotenz (gleicher Vorgang -> gleiche Nummer), 12. invalid_kind
  const caseKey = `selftest-${sessionId}-case`;
  const created = await call("create-case", { operationId: op("case"), sessionId, kind: "waitlist", summary: "Selbsttest: Nachrückliste für einen früheren Termin", idempotencyKey: caseKey });
  const caseOk = record("create_case", "ok:true, caseNo, kind=waitlist", `ok=${String(created.ok)}, kind=${String(created.kind)}, caseNo=${typeof created.caseNo === "string" ? "vorhanden" : "fehlt"}`, created.ok === true && typeof created.caseNo === "string" && created.kind === "waitlist");
  if (!caseOk) {
    skip("create_case_idempotent", "dieselbe caseNo bei wiederholtem Vorgang", "Anlage nicht bestanden");
  } else {
    const repeat = await call("create-case", { operationId: op("case-again"), sessionId, kind: "waitlist", summary: "Selbsttest: Nachrückliste für einen früheren Termin", idempotencyKey: caseKey });
    record("create_case_idempotent", "dieselbe caseNo bei wiederholtem Vorgang", `gleicheNummer=${String(repeat.caseNo === created.caseNo)}`, repeat.ok === true && repeat.caseNo === created.caseNo);
  }
  expectError("invalid_kind", await call("create-case", { operationId: op("kind"), sessionId, kind: "unbekannt", summary: "x" }), "invalid_kind");

  // 13. Übergabe vormerken
  const handoff = await call("request-handoff", { operationId: op("handoff"), sessionId, note: "Selbsttest: Rückmeldung durch das Praxisteam gewünscht" });
  record("request_handoff", "ok:true, state=noted", `ok=${String(handoff.ok)}, state=${String(handoff.state)}`, handoff.ok === true && handoff.state === "noted");

  // 14. Kontext danach: Buchung, Vorgang, Übergabe sichtbar
  const after = await call("context", { sessionId });
  const openCases = Array.isArray(after.openCases) ? after.openCases.length : -1;
  record(
    "context_after",
    "gebuchter Termin, ein offener Vorgang, Übergabe vorgemerkt",
    `booked=${String(Boolean(after.bookedAppointment))}, openCases=${openCases}, handoff=${String(Boolean(after.handoff))}`,
    booked && after.found === true && Boolean(after.bookedAppointment) && openCases === 1 && Boolean(after.handoff),
  );

  // 15. Gesprochene Zeitangaben (E15-07a): Labels in Kontext und Buchung führen die lokale Zeit, nie den UTC-Wert.
  const cancelledCtx = after.cancelledAppointment as Json | undefined;
  checkLabel("context.cancelledAppointment", cancelledCtx?.startsAt, cancelledCtx?.startsAtLabel);
  const bookedCtx = after.bookedAppointment as Json | undefined;
  if (bookedCtx) checkLabel("context.bookedAppointment", bookedCtx.startsAt, bookedCtx.startsAtLabel);
  record("spoken_times", `jedes Zeitfeld führt startsAtLabel in lokaler Zeit (${EMOTIVE_RULES.TIME_ZONE}), Angebot mit expiresInMinutes`, spokenFindings.length === 0 ? "alle Labels lokal und ohne ISO-Zeichen" : spokenFindings.join("; "), spokenFindings.length === 0);

  const passed = steps.filter((s) => s.status === "passed").length;
  const failed = steps.filter((s) => s.status === "failed").length;
  const skipped = steps.filter((s) => s.status === "skipped").length;
  return { ok: failed === 0 && skipped === 0, passed, failed, skipped, steps };
}
