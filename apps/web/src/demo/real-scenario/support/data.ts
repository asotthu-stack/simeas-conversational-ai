import {
  ServiceCommitAppointmentResultSchema,
  ServiceFindSlotsResultSchema,
  ServiceGetContextResultSchema,
  ServiceOpenCaseResultSchema,
  ServiceSearchKnowledgeResultSchema,
} from "@simeas/shared";
import type { ServiceSlotView } from "@simeas/shared";
import { getActiveLocale, t, tf, type TranslationKey } from "../../../i18n";
import { formatCurrencyEur } from "../../../i18n/format";
import * as sessionApi from "../../session/api";
import type { OutboxCardData, RealScenarioSessionState, ScenarioResultData, ScenarioResultLine, ScenarioToolResponseProps, SessionRef } from "../types";
import { asSupportData, type SupportScenarioData } from "./types";

export { asSupportData };

/** "2026-09-29" -> "29.09.2026" - reines Textformat, kein Zeitzonenbezug nötig (Datum kommt bereits lokalisiert aus dem Backend). */
function formatCivilDateDisplay(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

/** Label für einen angebotenen Slot (Auftrag E8-04 §3) - nutzt die bereits Europe/Budapest-lokalisierten Felder aus der Werkzeugantwort statt einer erneuten Zeitzonen-Umrechnung im Client. */
export function formatOfferedSlotLabel(slot: ServiceSlotView): string {
  return `${slot.weekdayLabel}, ${formatCivilDateDisplay(slot.date)}, ${slot.startTime}–${slot.endTime} Uhr (${slot.team})`;
}

/**
 * Zusätzliche Ablauf-Schritt-Labels der Service-Hotline (Auftrag E8-04 §4, E8-03 §6): über die
 * generischen Shop-Labels aus `RealWorkflowTimeline` hinaus - `request_check` nutzt bewusst das
 * bereits vorhandene generische Label, da dieselbe erste Prüfung wie beim Shop.
 */
export const SUPPORT_STEP_LABEL_KEYS: Record<string, TranslationKey> = {
  service_customer_lookup: "realScenario.support.step.customerLookup",
  service_knowledge_search: "realScenario.support.step.knowledgeSearch",
  service_policy_check: "realScenario.support.step.policyCheck",
  service_slots_read: "realScenario.support.step.slotsRead",
  service_appointment_commit: "realScenario.support.step.appointmentCommit",
  service_case_create: "realScenario.support.step.caseCreate",
};

/** Schritte, deren bestätigtes (`succeeded`/`failed`) Eintreffen einen `GET .../support/state`-Refresh auslösen (Auftrag E8-04 §2). */
export const SUPPORT_DATA_REFRESH_STEP_IDS = new Set(["service_customer_lookup", "service_appointment_commit", "service_case_create"]);

/** `ScenarioDefinition.loadScenarioData` (Auftrag E8-04 §2): maßgebliche Quelle für "Vorgänge"/"Termine", ergänzt die ephemeren Werkzeugkarten statt sie zu überschreiben. */
export async function loadSupportScenarioData(session: SessionRef, previous: unknown): Promise<SupportScenarioData> {
  const data = asSupportData(previous);
  const service = await sessionApi.getServiceState(session.sessionId, session.sessionToken);
  return { ...data, service };
}

/** Wie `RealCartView`/`RealProductCard` (Shop) - dieselbe sprachabhängige EUR-Formatierung (Auftrag E10-01 §A4). */
export function formatEur(value: number): string {
  return formatCurrencyEur(getActiveLocale(), value);
}

function parseFullResult(fullResult: string | undefined): unknown {
  if (!fullResult) return undefined;
  try {
    return JSON.parse(fullResult);
  } catch {
    return undefined;
  }
}

/**
 * `ScenarioDefinition.onToolResponse` (Auftrag E8-04 §4): wertet die fünf Service-Werkzeuge aus.
 * `service_get_context` baut keine eigene Karte (die Kundenkarte liest `scenarioData.service`,
 * aktuell gehalten über den SSE-ausgelösten Refresh oben) - hier wird nur `knownAppointments`
 * nachgeführt, die einzige verlässliche, nicht auf SSE-Timing angewiesene Quelle für das "Vorher"
 * der nächsten Buchung/Umbuchung.
 */
export function onSupportToolResponse(previous: unknown, response: ScenarioToolResponseProps): unknown {
  const data = asSupportData(previous);
  const raw = parseFullResult(response.fullResult);
  if (raw === undefined) return undefined;

  switch (response.toolName) {
    case "service_get_context": {
      const parsed = ServiceGetContextResultSchema.safeParse(raw);
      if (!parsed.success || !parsed.data.found) return undefined;
      const knownAppointments = { ...data.knownAppointments };
      for (const order of parsed.data.orders) knownAppointments[order.orderRef] = order.appointment;
      for (const caseView of parsed.data.cases) knownAppointments[caseView.caseId] = caseView.appointment;
      return { ...data, knownAppointments };
    }

    case "service_search_knowledge": {
      const parsed = ServiceSearchKnowledgeResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { ...data, knowledgeResult: parsed.data.found && parsed.data.results.length > 0 ? parsed.data.results[0] : null };
    }

    case "service_find_slots": {
      const parsed = ServiceFindSlotsResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      if (!result.found || !("slots" in result)) return { ...data, offeredSlots: null };
      return { ...data, offeredSlots: { slots: result.slots, priceEur: result.priceEur, durationMinutes: result.durationMinutes, message: result.message } };
    }

    case "service_commit_appointment": {
      const parsed = ServiceCommitAppointmentResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      if (!result.ok || !result.appointment) {
        return { ...data, lastCommit: { ok: false, message: result.message, before: null, after: null } };
      }
      const key = result.orderRef ?? result.caseId;
      const before = key ? (data.knownAppointments[key] ?? null) : null;
      const knownAppointments = key ? { ...data.knownAppointments, [key]: result.appointment } : data.knownAppointments;
      return {
        ...data,
        knownAppointments,
        lastCommit: {
          ok: true,
          message: result.message,
          before,
          after: result.appointment,
          freeOfCharge: result.freeOfCharge,
          priceEur: result.priceEur,
          orderRef: result.orderRef,
          caseId: result.caseId,
        },
      };
    }

    case "service_open_case": {
      const parsed = ServiceOpenCaseResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      return {
        ...data,
        lastCase: { ok: result.ok, message: result.message, caseId: result.caseId, eligible: result.eligible, reason: result.reason, allowedServiceKind: result.allowedServiceKind },
      };
    }

    default:
      return undefined;
  }
}

/**
 * `ScenarioDefinition.resultMapper` (Auftrag E8-04 §4): geschäftliche Ergebnisübersicht aus
 * `service.orders`/`service.cases` statt der generischen Ableitung aus rohen `WorkflowEvent`s (die
 * bleiben separat in der Ablauf-Zeitleiste sichtbar) - ein Fall ohne Termin erscheint immer unter
 * "offen", nie unter "gesichert" (Briefing §1.8).
 */
export function supportResultMapper(state: RealScenarioSessionState): ScenarioResultData {
  const data = asSupportData(state.scenarioData);
  const confirmed: ScenarioResultLine[] = [];
  const pending: ScenarioResultLine[] = [];
  const failed: ScenarioResultLine[] = [];

  for (const order of data.service?.orders ?? []) {
    if (order.status === "appointment_confirmed" && order.appointment) {
      confirmed.push({ id: `order-${order.orderRef}`, label: tf("realScenario.support.result.orderConfirmed", { orderRef: order.orderRef, weekday: order.appointment.weekdayLabel }) });
    } else if (order.status === "manual_review") {
      pending.push({ id: `order-${order.orderRef}`, label: tf("realScenario.support.result.orderManualReview", { orderRef: order.orderRef }) });
    }
  }
  for (const serviceCase of data.service?.cases ?? []) {
    if (serviceCase.status === "scheduled" && serviceCase.appointment) {
      confirmed.push({ id: `case-${serviceCase.caseId}`, label: tf("realScenario.support.result.caseScheduled", { caseId: serviceCase.caseId, weekday: serviceCase.appointment.weekdayLabel }) });
    } else {
      pending.push({ id: `case-${serviceCase.caseId}`, label: tf("realScenario.support.result.caseOpen", { caseId: serviceCase.caseId }) });
    }
  }
  for (const event of state.events) {
    if (event.status === "failed") {
      failed.push({ id: event.eventId, label: t(SUPPORT_STEP_LABEL_KEYS[event.stepId] ?? "shop.flow.step.unknown") });
    }
  }
  return { confirmed, pending, failed };
}

/** `ScenarioDefinition.outboxMapper` (Auftrag E8-04 §4, Briefing §0.3): eine Karte, auch wenn mehrere Bestätigungen vorliegen (mehrzeiliger Text). */
export function supportOutboxMapper(state: RealScenarioSessionState): OutboxCardData | null {
  const data = asSupportData(state.scenarioData);
  const entries = data.service?.outbox ?? [];
  if (entries.length === 0 || !state.role) return null;
  return {
    subject: t("realScenario.support.outbox.subject"),
    recipient: state.role.contact,
    body: entries.map((entry) => entry.detail).join("\n"),
  };
}

/** `ScenarioDefinition.hasOpenBusiness` (Auftrag E8-04 §5): ein weitergegebener/offener Fall ohne Termin hält die Sitzung im Nachgespräch offen statt sofort zu beenden. */
export function supportHasOpenBusiness(state: RealScenarioSessionState): boolean {
  const data = asSupportData(state.scenarioData);
  return (data.service?.cases ?? []).some((serviceCase) => serviceCase.status === "open" || serviceCase.status === "manual_review");
}

export function supportAfterCallMessage(): string {
  return t("realScenario.support.afterCall.openCase");
}
