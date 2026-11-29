import {
  TechBookCallbackResultSchema,
  TechCreateTicketResultSchema,
  TechFindCallbackSlotsResultSchema,
  TechGetContextResultSchema,
  TechRestartNodeResultSchema,
  TechRunDiagnosticsResultSchema,
  TechSearchKnowledgeResultSchema,
} from "@simeas/shared";
import type { TechCallbackSlotView, TechDeviceStatus, TechDiagnosisState, TechDiagnosticCode, TechDiagnosticView, TechTestType } from "@simeas/shared";
import { t, tf, type TranslationKey } from "../../../i18n";
import * as sessionApi from "../../session/api";
import type { OutboxCardData, RealScenarioSessionState, ScenarioResultData, ScenarioResultLine, ScenarioToolResponseProps, SessionRef } from "../types";
import { asTechData, type TechScenarioData } from "./types";

export { asTechData };

/**
 * Zusätzliche Ablauf-Schritt-Labels des technischen Supports (Auftrag E8-06 §1, E8-05 §8):
 * `request_check` nutzt bewusst das bereits vorhandene generische Label (wie bei `support`), da
 * dieselbe erste Prüfung wie beim Shop/Service.
 */
export const TECH_STEP_LABEL_KEYS: Record<string, TranslationKey> = {
  tech_context_read: "realScenario.techsupport.step.contextRead",
  tech_knowledge_search: "realScenario.techsupport.step.knowledgeSearch",
  tech_diagnostics: "realScenario.techsupport.step.diagnostics",
  tech_verification: "realScenario.techsupport.step.verification",
  tech_restart_requested: "realScenario.techsupport.step.restartRequested",
  tech_restart_complete: "realScenario.techsupport.step.restartComplete",
  tech_ticket_create: "realScenario.techsupport.step.ticketCreate",
  tech_callback_book: "realScenario.techsupport.step.callbackBook",
  tech_visitor_relocate: "realScenario.techsupport.step.visitorRelocate",
};

/** Schritte, deren bestätigtes (`succeeded`/`failed`) Eintreffen einen `GET .../techsupport/state`-Refresh auslösen (Auftrag E8-06 §1). */
export const TECH_DATA_REFRESH_STEP_IDS = new Set([
  "tech_context_read",
  "tech_diagnostics",
  "tech_verification",
  "tech_restart_complete",
  "tech_ticket_create",
  "tech_callback_book",
  "tech_visitor_relocate",
]);

export const TECH_DEVICE_KIND_LABEL_KEYS: Record<string, TranslationKey> = {
  hub_h1: "realScenario.techsupport.deviceKind.hub",
  node_n1: "realScenario.techsupport.deviceKind.node",
};

export const TECH_DEVICE_STATUS_LABEL_KEYS: Record<TechDeviceStatus, TranslationKey> = {
  online: "realScenario.techsupport.deviceStatus.online",
  offline: "realScenario.techsupport.deviceStatus.offline",
  hung: "realScenario.techsupport.deviceStatus.hung",
};

export const TECH_TEST_TYPE_LABEL_KEYS: Record<TechTestType, TranslationKey> = {
  connection: "realScenario.techsupport.testType.connection",
  signal: "realScenario.techsupport.testType.signal",
  speed: "realScenario.techsupport.testType.speed",
  status: "realScenario.techsupport.testType.status",
};

/** Klartext der drei fiktiven Diagnosecodes (Auftrag E8-05 §6.1, E8-06 §3) - nie der Rohcode allein. */
export const TECH_DIAGNOSTIC_CODE_LABEL_KEYS: Record<TechDiagnosticCode, TranslationKey> = {
  "SIM-W01": "realScenario.techsupport.diagnosticCode.simW01",
  "SIM-N02": "realScenario.techsupport.diagnosticCode.simN02",
  "SIM-U03": "realScenario.techsupport.diagnosticCode.simU03",
};

export function diagnosticCodeLabel(code: TechDiagnosticCode | null): string {
  return code ? t(TECH_DIAGNOSTIC_CODE_LABEL_KEYS[code]) : t("realScenario.techsupport.diagnosticCode.none");
}

export const TECH_DIAGNOSIS_STATE_LABEL_KEYS: Record<TechDiagnosisState, TranslationKey> = {
  unexamined: "realScenario.techsupport.diagnosisState.unexamined",
  diagnosed: "realScenario.techsupport.diagnosisState.diagnosed",
  action_pending: "realScenario.techsupport.diagnosisState.actionPending",
  verified: "realScenario.techsupport.diagnosisState.verified",
  escalated: "realScenario.techsupport.diagnosisState.escalated",
};

export const TECH_TICKET_STATUS_LABEL_KEYS: Record<string, TranslationKey> = {
  open: "realScenario.techsupport.ticket.status.open",
  callback_scheduled: "realScenario.techsupport.ticket.status.callbackScheduled",
};

export const TECH_ACTION_STATUS_LABEL_KEYS: Record<string, TranslationKey> = {
  in_progress: "realScenario.techsupport.action.status.inProgress",
  done: "realScenario.techsupport.action.status.done",
};

/** "2026-09-29" -> "29.09.2026" wie `support/data.ts` `formatCivilDateDisplay`. */
function formatCivilDateDisplay(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

export function formatOfferedCallbackSlotLabel(slot: TechCallbackSlotView): string {
  return `${slot.weekdayLabel}, ${formatCivilDateDisplay(slot.date)}, ${slot.startTime}–${slot.endTime} Uhr`;
}

/**
 * Der jüngste Befund eines Geräts (Auftrag E8-05 §9.2 sortiert `diagnostics` bereits neueste
 * zuerst) - berücksichtigt eine noch nicht im `state` widergespiegelte Werkzeugantwort
 * (`lastDiagnostic`, Auftrag E8-06 §1), damit Verbindungsfarbe/Schaltfläche nicht auf den nächsten
 * SSE-ausgelösten Refresh warten müssen. `null` = noch keine Diagnose für dieses Gerät.
 */
export function latestDiagnosticForDevice(data: TechScenarioData, deviceId: string): TechDiagnosticView | null {
  const fromState = data.tech?.diagnostics.find((diagnostic) => diagnostic.deviceId === deviceId) ?? null;
  if (data.lastDiagnostic?.deviceId === deviceId) {
    if (!fromState || new Date(data.lastDiagnostic.createdAt).getTime() >= new Date(fromState.createdAt).getTime()) {
      return data.lastDiagnostic;
    }
  }
  return fromState;
}

/** Befundliste "neueste zuerst" (Auftrag E8-06 §3), ergänzt um eine noch nicht im `state` widergespiegelte Werkzeugantwort (siehe `latestDiagnosticForDevice`). */
export function allDiagnostics(data: TechScenarioData): TechDiagnosticView[] {
  const base = data.tech?.diagnostics ?? [];
  if (data.lastDiagnostic && !base.some((diagnostic) => diagnostic.diagnosticId === data.lastDiagnostic!.diagnosticId)) {
    return [data.lastDiagnostic, ...base];
  }
  return base;
}

export type TechConnectionColor = "gray" | "yellow" | "green" | "red";

/**
 * Verbindungsfarbregel (Auftrag E8-06 §2, Tabelle im Bericht): `farDeviceStatus`/`latestCode`
 * beziehen sich auf das "entfernte" Ende der Leitung - den Knoten N1, falls die Rolle einen hat,
 * sonst den Hub selbst (Verbindung Hub->Internet, einzig mögliche Leitung für Eva/SIM-U03, siehe
 * Bericht §Verbindungsfarbregel für die Begründung dieser Auslegung).
 */
export function computeConnectionColor(diagnosisState: TechDiagnosisState, farDeviceStatus: TechDeviceStatus, latestDiagnostic: TechDiagnosticView | null): TechConnectionColor {
  const code = latestDiagnostic?.code ?? undefined;
  if (diagnosisState === "escalated" || farDeviceStatus === "offline" || code === "SIM-U03") return "red";
  if (diagnosisState === "action_pending" || code === "SIM-W01" || code === "SIM-N02") return "yellow";
  if (diagnosisState === "verified") return "green";
  if (latestDiagnostic !== null && latestDiagnostic.code === null) return "green";
  return "gray";
}

export const CONNECTION_COLOR_LABEL_KEYS: Record<TechConnectionColor, TranslationKey> = {
  gray: "realScenario.techsupport.connection.gray",
  yellow: "realScenario.techsupport.connection.yellow",
  green: "realScenario.techsupport.connection.green",
  red: "realScenario.techsupport.connection.red",
};

function parseFullResult(fullResult: string | undefined): unknown {
  if (!fullResult) return undefined;
  try {
    return JSON.parse(fullResult);
  } catch {
    return undefined;
  }
}

/** `ScenarioDefinition.loadScenarioData` (Auftrag E8-06 §1): maßgebliche Quelle für "System"/"Diagnose", ergänzt die ephemeren Werkzeugkarten statt sie zu überschreiben. */
export async function loadTechScenarioData(session: SessionRef, previous: unknown): Promise<TechScenarioData> {
  const data = asTechData(previous);
  const tech = await sessionApi.getTechState(session.sessionId, session.sessionToken);
  return { ...data, tech };
}

/**
 * `ScenarioDefinition.onToolResponse` (Auftrag E8-06 §1): wertet alle sieben Techniksupport-
 * Werkzeuge aus. `tech_get_context` baut wie `service_get_context` keine eigene Karte - der
 * amtliche Gerätekontext kommt aus `state.tech` (aktuell gehalten über den SSE-ausgelösten
 * Refresh oben).
 */
export function onTechToolResponse(previous: unknown, response: ScenarioToolResponseProps): unknown {
  const data = asTechData(previous);
  const raw = parseFullResult(response.fullResult);
  if (raw === undefined) return undefined;

  switch (response.toolName) {
    case "tech_get_context": {
      const parsed = TechGetContextResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return undefined;
    }

    case "tech_search_knowledge": {
      const parsed = TechSearchKnowledgeResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { ...data, knowledgeResult: parsed.data.found && parsed.data.results.length > 0 ? parsed.data.results[0] : null };
    }

    case "tech_run_diagnostics": {
      const parsed = TechRunDiagnosticsResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      if (!result.found) return undefined;
      return {
        ...data,
        lastDiagnostic: { diagnosticId: result.diagnosticId, deviceId: result.deviceId, testType: result.testType, code: result.code, values: result.values, simulated: true as const, createdAt: result.createdAt },
      };
    }

    case "tech_restart_node": {
      const parsed = TechRestartNodeResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { ...data, lastRestart: { ok: parsed.data.ok, message: parsed.data.message } };
    }

    case "tech_create_ticket": {
      const parsed = TechCreateTicketResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { ...data, lastTicket: { ok: parsed.data.ok, message: parsed.data.message } };
    }

    case "tech_find_callback_slots": {
      const parsed = TechFindCallbackSlotsResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const result = parsed.data;
      if (!result.found) {
        if ("reason" in result) {
          return { ...data, offeredCallbackSlots: null, callbackNotFound: { message: result.message, alternatives: result.alternatives ?? [] } };
        }
        return { ...data, offeredCallbackSlots: null, callbackNotFound: null };
      }
      return { ...data, offeredCallbackSlots: { slots: result.slots, message: result.message }, callbackNotFound: null };
    }

    case "tech_book_callback": {
      const parsed = TechBookCallbackResultSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { ...data, lastCallback: { ok: parsed.data.ok, message: parsed.data.message } };
    }

    default:
      return undefined;
  }
}

/** Nur Mbit/s-Werte (Auftrag E8-06 §4: "18 -> 72 Mbit/s, Simulation") - andere Testarten liefern keinen numerischen Vorher/Nachher-Vergleich. */
function mbitValue(diagnostic: TechDiagnosticView | undefined): number | null {
  const value = diagnostic?.values.mbit_s;
  return typeof value === "number" ? value : null;
}

/**
 * `ScenarioDefinition.resultMapper` (Auftrag E8-06 §4): **gesichert** nur bei `diagnosisState:
 * "verified"` (mit Vorher/Nachher-Messwert, falls vorhanden) und Tickets mit `callback_scheduled`;
 * **offen** bei `diagnosed`/`action_pending` sowie Tickets `open`; ein Ticket mit gebuchtem Rückruf
 * erscheint dabei nur unter "gesichert", nie zusätzlich unter "offen" (`escalated` selbst hat keine
 * eigene Zeile - der Zustand entsteht ausschließlich durch ein Ticket, das bereits einzeln gezählt
 * wird). Ein Neustart allein oder ein guter Messwert ohne `verified` erscheint nie als "gesichert".
 */
export function techResultMapper(state: RealScenarioSessionState): ScenarioResultData {
  const data = asTechData(state.scenarioData);
  const confirmed: ScenarioResultLine[] = [];
  const pending: ScenarioResultLine[] = [];
  const failed: ScenarioResultLine[] = [];
  const tech = data.tech;

  if (tech) {
    if (tech.diagnosisState === "verified") {
      const after = tech.diagnostics.find((diagnostic) => diagnostic.code === null);
      const before = after ? tech.diagnostics.find((diagnostic) => diagnostic.deviceId === after.deviceId && diagnostic.code !== null) : undefined;
      const afterMbit = mbitValue(after);
      const beforeMbit = mbitValue(before);
      if (afterMbit !== null && beforeMbit !== null) {
        confirmed.push({ id: "diagnosis-verified", label: tf("realScenario.techsupport.result.verifiedSpeed", { before: beforeMbit, after: afterMbit }) });
      } else {
        confirmed.push({ id: "diagnosis-verified", label: t("realScenario.techsupport.result.verifiedGeneric") });
      }
    } else if (tech.diagnosisState === "diagnosed" || tech.diagnosisState === "action_pending") {
      pending.push({ id: "diagnosis-pending", label: t(tech.diagnosisState === "diagnosed" ? "realScenario.techsupport.result.diagnosed" : "realScenario.techsupport.result.actionPending") });
    }

    for (const ticket of tech.tickets) {
      if (ticket.status === "callback_scheduled" && ticket.callback) {
        confirmed.push({ id: `ticket-${ticket.ticketId}`, label: tf("realScenario.techsupport.result.callbackScheduled", { ticketId: ticket.ticketId, weekday: ticket.callback.weekdayLabel }) });
      } else {
        pending.push({ id: `ticket-${ticket.ticketId}`, label: tf("realScenario.techsupport.result.ticketOpen", { ticketId: ticket.ticketId }) });
      }
    }
  }

  for (const event of state.events) {
    if (event.status === "failed") {
      failed.push({ id: event.eventId, label: t(TECH_STEP_LABEL_KEYS[event.stepId] ?? "shop.flow.step.unknown") });
    }
  }

  return { confirmed, pending, failed };
}

/** `ScenarioDefinition.outboxMapper` (Auftrag E8-06 §1, Briefing §0.3). */
export function techOutboxMapper(state: RealScenarioSessionState): OutboxCardData | null {
  const data = asTechData(state.scenarioData);
  const entries = data.tech?.outbox ?? [];
  if (entries.length === 0 || !state.role) return null;
  return {
    subject: t("realScenario.techsupport.outbox.subject"),
    recipient: state.role.contact,
    body: entries.map((entry) => entry.detail).join("\n"),
  };
}

/** `ScenarioDefinition.hasOpenBusiness` (Auftrag E8-06 §4): eine laufende Diagnose/Aktion oder ein offenes Ticket hält die Sitzung im Nachgespräch offen statt sofort zu beenden. */
export function techHasOpenBusiness(state: RealScenarioSessionState): boolean {
  const data = asTechData(state.scenarioData);
  const tech = data.tech;
  if (!tech) return false;
  if (tech.diagnosisState === "diagnosed" || tech.diagnosisState === "action_pending") return true;
  return tech.tickets.some((ticket) => ticket.status === "open");
}

export function techAfterCallMessage(): string {
  return t("realScenario.techsupport.afterCall.openDiagnosis");
}
