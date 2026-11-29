import { DEMO_TIME_ZONE, type EmotiveCaseKind } from "@simeas/shared";
import { getActiveLocale, t, tf, type TranslationKey } from "../../../i18n";
import { localeTag } from "../../../i18n/format";
import * as sessionApi from "../../session/api";
import type { OutboxCardData, RealScenarioSessionState, ScenarioResultData, ScenarioResultLine, SessionRef } from "../types";
import { asEmotiveData, type EmotiveScenarioData } from "./types";

/**
 * Ablauf-Schritt-Labels des Patientenservice (Auftrag E15-04a §2, Schritt-Kennungen aus
 * `apps/api/src/lib/emotive-steps.ts`). Der Patientenservice gibt es nur deutsch: die Übersetzungen
 * in `en.json`/`hu.json` tragen vorerst die deutschen Zeichenketten und werden mit E15-09 ersetzt.
 */
export const EMOTIVE_STEP_LABEL_KEYS: Record<string, TranslationKey> = {
  emotive_context: "realScenario.emotive.step.context",
  emotive_search: "realScenario.emotive.step.search",
  emotive_offer: "realScenario.emotive.step.offer",
  emotive_booking: "realScenario.emotive.step.booking",
  emotive_case: "realScenario.emotive.step.case",
  emotive_handoff: "realScenario.emotive.step.handoff",
};

/**
 * Schritte, deren bestätigtes Eintreffen einen `GET .../emotive/state`-Refresh auslöst (Auftrag
 * E15-04b §1). Es gibt keine Werkzeugantwort-Karten - die Ansichten lesen allein den Backend-Stand.
 */
export const EMOTIVE_DATA_REFRESH_STEP_IDS = new Set(["emotive_context", "emotive_search", "emotive_offer", "emotive_booking", "emotive_case", "emotive_handoff"]);

export const EMOTIVE_CASE_KIND_LABEL_KEYS: Record<EmotiveCaseKind, TranslationKey> = {
  waitlist: "realScenario.emotive.caseKind.waitlist",
  callback: "realScenario.emotive.caseKind.callback",
  other: "realScenario.emotive.caseKind.other",
};

/** `ScenarioDefinition.loadScenarioData` (Auftrag E15-04b §1). */
export async function loadEmotiveScenarioData(session: SessionRef): Promise<EmotiveScenarioData> {
  return { emotive: await sessionApi.getEmotiveState(session.sessionId, session.sessionToken) };
}

/** Restsekunden bis zum Ablauf des Angebots (nie negativ) - dieselbe Rechnung wie die Hotel-Angebotskarte. */
export function emotiveOfferRemainingSeconds(expiresAt: string, now: number = Date.now()): number {
  return Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000));
}

/** Ein noch gültiges Terminangebot (für `hasOpenBusiness`/`afterCallMessage`) - abgelaufene Angebote zählen nicht. */
export function emotiveHasLiveOffer(data: EmotiveScenarioData, now: number = Date.now()): boolean {
  const offer = data.emotive?.activeOffer;
  return Boolean(offer && emotiveOfferRemainingSeconds(offer.expiresAt, now) > 0);
}

/** "2026-10-15T07:20:00.000Z" -> "Do., 15.10.2026, 09:20" in der projektweiten Zeitzone der Demo (`DEMO_TIME_ZONE` aus `@simeas/shared`, Auftrag E15-07c §2). */
export function formatEmotiveDateTime(iso: string): string {
  return new Intl.DateTimeFormat(localeTag(getActiveLocale()), {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DEMO_TIME_ZONE,
  }).format(new Date(iso));
}

/** `hasOpenBusiness`: ein gültiges Angebot oder ein offener Vorgang hält die Sitzung im Nachgespräch offen. */
export function emotiveHasOpenBusiness(state: RealScenarioSessionState): boolean {
  const data = asEmotiveData(state.scenarioData);
  return emotiveHasLiveOffer(data) || (data.emotive?.cases.length ?? 0) > 0;
}

/** `afterCallMessage`: Angebot vor Vorgang; sonst (nur bei fälschlichem Aufruf) keine Meldung. */
export function emotiveAfterCallMessage(state: RealScenarioSessionState): string {
  const data = asEmotiveData(state.scenarioData);
  if (emotiveHasLiveOffer(data)) return t("realScenario.emotive.afterCall.offer");
  if ((data.emotive?.cases.length ?? 0) > 0) return t("realScenario.emotive.afterCall.case");
  return "";
}

/**
 * `resultMapper`: **bestätigt** = gebuchter Termin; **offen** = noch gültiger Vorschlag, Vorgänge,
 * vorgemerkte Übergabe (nie als verbunden/erledigt); **fehlgeschlagen** = fehlgeschlagene Schritte.
 */
export function emotiveResultMapper(state: RealScenarioSessionState): ScenarioResultData {
  const emotive = asEmotiveData(state.scenarioData).emotive;
  const confirmed: ScenarioResultLine[] = [];
  const pending: ScenarioResultLine[] = [];
  const failed: ScenarioResultLine[] = [];

  if (emotive) {
    for (const appointment of emotive.appointments) {
      if (appointment.state === "booked") {
        confirmed.push({ id: `appointment-${appointment.appointmentId}`, label: tf("realScenario.emotive.result.booked", { when: formatEmotiveDateTime(appointment.startsAt) }) });
      }
    }
    if (emotiveHasLiveOffer(asEmotiveData(state.scenarioData))) {
      pending.push({ id: "offer", label: t("realScenario.emotive.result.offerOpen") });
    }
    for (const entry of emotive.cases) {
      pending.push({ id: `case-${entry.caseNo}`, label: tf("realScenario.emotive.result.case", { caseNo: entry.caseNo, kind: t(EMOTIVE_CASE_KIND_LABEL_KEYS[entry.kind]) }) });
    }
    if (emotive.handoff) {
      pending.push({ id: "handoff", label: t("realScenario.emotive.result.handoff") });
    }
  }

  for (const event of state.events) {
    if (event.status === "failed") {
      failed.push({ id: event.eventId, label: t(EMOTIVE_STEP_LABEL_KEYS[event.stepId] ?? "shop.flow.step.unknown") });
    }
  }
  return { confirmed, pending, failed };
}

/** `outboxMapper`: Demo-Bestätigung, nicht versendet. */
export function emotiveOutboxMapper(state: RealScenarioSessionState): OutboxCardData | null {
  const entries = asEmotiveData(state.scenarioData).emotive?.outbox ?? [];
  if (entries.length === 0) return null;
  return {
    subject: t("realScenario.emotive.outbox.subject"),
    recipient: state.role?.contact ?? "demo@example.com",
    body: entries.map((entry) => entry.detail).join("\n"),
  };
}
