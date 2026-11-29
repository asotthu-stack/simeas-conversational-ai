import type { ReleasedWebLanguage, ScenarioId } from "@simeas/shared";
import { CONSENT_TEXT_VERSION_BY_LOCALE, TICKET_TERMS_VERSION_BY_LOCALE } from "@simeas/shared";
import {
  SessionAdapterError,
  type CustomerSelectionResult,
  type EmotiveFeedbackInput,
  type EmotiveSessionState,
  type HotelSessionState,
  type OrderCancelResult,
  type OrderModifyResult,
  type PayResult,
  type ReconnectResult,
  type RoleGetResult,
  type RoleListResult,
  type RoleSelectResult,
  type ServiceSessionState,
  type SessionAdapterErrorCode,
  type SessionModeInfo,
  type SessionSnapshot,
  type ShopStateResponse,
  type StartedSession,
  type TechRelocateResult,
  type TechSessionState,
  type TicketRedeemResult,
  type TicketRequestResult,
  type TicketStatusResult,
} from "./types";

async function errorInfoFrom(response: Response): Promise<{ code: SessionAdapterErrorCode; expiresAt?: string }> {
  try {
    const body: unknown = await response.json();
    const error = (body as { error?: { code?: unknown; expiresAt?: unknown } } | null)?.error;
    const code = typeof error?.code === "string" ? (error.code as SessionAdapterErrorCode) : "unknown";
    const expiresAt = typeof error?.expiresAt === "string" ? error.expiresAt : undefined;
    return { code, expiresAt };
  } catch {
    // Antwort ohne (gültigen) JSON-Body - Fallback unten.
  }
  return { code: "unknown" };
}

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch {
    throw new SessionAdapterError("network_error");
  }
  if (!response.ok) {
    const { code, expiresAt } = await errorInfoFrom(response);
    throw new SessionAdapterError(code, response.status, expiresAt);
  }
  return response.json() as Promise<T>;
}

/** Wie `requestJson`, ergänzt den Bearer-Header der Sitzungs-SPA-Routen (Auftrag E5-01 §3). */
function requestJsonAuthed<T>(input: string, sessionToken: string, init?: RequestInit): Promise<T> {
  return requestJson<T>(input, {
    ...init,
    headers: { ...(init?.headers ?? {}), authorization: `Bearer ${sessionToken}` },
  });
}

/** `GET /api/session/mode` (Auftrag E4-02 §1): Feature-Flag für Testcode-Zugang vs. Ticketing. */
export function fetchSessionMode(): Promise<SessionModeInfo> {
  return requestJson<SessionModeInfo>("/api/session/mode");
}

/**
 * `POST /api/session/start`. Genau einer von `testCode` (Testcode-Weg, nur
 * `test`/`dev`) oder `ticketToken` (öffentlicher Ticketweg, Auftrag E6-01 §5)
 * - nie beides, wie im Backend-Vertrag (`StartBodySchema.refine`). Wirft
 * `SessionAdapterError` mit dem Backend-Code bei 400/401/409/410/503/502.
 * `analysisConsent` (Auftrag E7-03 §1): freiwillig, standardmäßig `false`.
 * `locale` (Auftrag E10-01c Teil C2): bestimmt `consentTextVersion` (nur gesetzt, wenn eine
 * Einwilligung gegeben wird) - die angezeigte Sprachfassung des Einwilligungstexts. Auftrag
 * E10-02a (PM-Entscheidung): `locale` ist zugleich die Gesprächssprache (`language` im
 * Start-Body) - die Websprache der Seite, auf der das Gespräch gestartet wird, keine eigene Wahl.
 */
export function startSession(
  scenario: ScenarioId,
  auth: { testCode: string } | { ticketToken: string },
  analysisConsent?: boolean,
  locale: ReleasedWebLanguage = "de",
): Promise<StartedSession> {
  return requestJson<StartedSession>("/api/session/start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scenario,
      ...auth,
      analysisConsent,
      consentTextVersion: analysisConsent ? CONSENT_TEXT_VERSION_BY_LOCALE[locale] : undefined,
      language: locale,
    }),
  });
}

/**
 * `POST /api/ticket/request` (Auftrag E6-01 §2, E6-02 §1): immer `202`, außer 400 (Syntax/fehlende
 * Pflicht-Bestätigung) oder 503 (Wartung/Kapazität/nicht konfiguriert). `acceptTerms` (Auftrag
 * E9-01 Teil B, B4.3): Pflicht-Bestätigung, von der UI erst nach angehaktem Kästchen aufgerufen.
 * `locale` (Auftrag E10-01c Teil C2): bestimmt `termsVersion`, die Version der angezeigten
 * Sprachfassung der Nutzungsbedingungen. Auftrag E10-02a (PM-Entscheidung): `locale` wird
 * zusätzlich als `language` mitgesendet - steuert `tickets.language`/die Mailsprache.
 */
export function requestTicket(email: string, acceptTerms: boolean, locale: ReleasedWebLanguage = "de"): Promise<TicketRequestResult> {
  return requestJson<TicketRequestResult>("/api/ticket/request", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, scenario: "shop", acceptTerms, termsVersion: TICKET_TERMS_VERSION_BY_LOCALE[locale], language: locale }),
  });
}

/**
 * `POST /api/ticket/redeem` (Auftrag E6-01 §4, E6-02 §1, erweitert in E8-10d §2: `email` fehlt
 * im Payload, wenn leer - Testtickets kennen keine E-Mail-Adresse).
 */
export function redeemTicket(email: string, code: string): Promise<TicketRedeemResult> {
  return requestJson<TicketRedeemResult>("/api/ticket/redeem", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(email ? { email, code } : { code }),
  });
}

/** `GET /api/ticket/status` (Bearer ticketToken, Auftrag E6-02 §3: kleine Backend-Ergänzung für das Restbudget nach Sitzungsende). */
export function fetchTicketStatus(ticketToken: string): Promise<TicketStatusResult> {
  return requestJsonAuthed<TicketStatusResult>("/api/ticket/status", ticketToken);
}

/**
 * `POST /api/ticket/consent/revoke` (Bearer ticketToken, Auftrag E7-03 §3/E9-01 Teil B B4.6):
 * Widerruf NACH Gesprächsende - wirkt auf alle Sitzungen dieses Tickets.
 */
export function revokeTicketConsent(ticketToken: string): Promise<{ ok: true; sessionsAffected: number }> {
  return requestJsonAuthed<{ ok: true; sessionsAffected: number }>("/api/ticket/consent/revoke", ticketToken, { method: "POST" });
}

/** `GET /api/session/:id` - Restzeit-Abgleich (alle 15s, Auftrag E4-02 §1) und Sitzungswiederherstellung (§4). */
export function getSession(sessionId: string): Promise<SessionSnapshot> {
  return requestJson<SessionSnapshot>(`/api/session/${sessionId}`);
}

/**
 * `GET /api/session/roles?scenario=…` (Auftrag E8-02 §2): öffentlich, ohne Sitzung - liefert die
 * Startkarten für die Rollenwahl der drei neuen Szenarien. Leeres Array bei `shop` (behält seine
 * eigene Kundenwahl) oder solange für ein Szenario noch keine Rollen geseedet sind. `locale`
 * (Auftrag E10-02b2 §2.3): Websprache der Seite, liefert die Rollenbeschreibung (`summary`) in
 * dieser Sprache - wie `locale` bei `startSession`, keine eigene Wahl.
 */
export function fetchScenarioRoles(scenario: ScenarioId, locale: ReleasedWebLanguage = "de"): Promise<RoleListResult> {
  return requestJson<RoleListResult>(`/api/session/roles?scenario=${encodeURIComponent(scenario)}&language=${encodeURIComponent(locale)}`);
}

/** `POST /api/session/:id/role` (Auftrag E8-01 §2): Rollenwahl vor Gesprächsstart. */
export function selectRole(sessionId: string, sessionToken: string, roleId: string, options?: { hideHintFromAgent?: boolean }): Promise<RoleSelectResult> {
  return requestJsonAuthed<RoleSelectResult>(`/api/session/${sessionId}/role`, sessionToken, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // `hideHintFromAgent` (Auftrag E15-04a): nur Szenario `emotive`, sonst ohne Feld.
    body: JSON.stringify(options?.hideHintFromAgent === undefined ? { roleId } : { roleId, hideHintFromAgent: options.hideHintFromAgent }),
  });
}

/** `GET /api/session/:id/role` (Auftrag E8-01 §2): gewählte Rolle + Sperrstatus. */
export function getRole(sessionId: string, sessionToken: string): Promise<RoleGetResult> {
  return requestJsonAuthed<RoleGetResult>(`/api/session/${sessionId}/role`, sessionToken);
}

/**
 * `POST /api/session/:id/end`. Bestes Bemühen: Netzwerkfehler werden
 * verschluckt, da der Client-Zustand ohnehin lokal beendet wird (Konzept §5)
 * und ein SDK-`endSession()` bereits die Sprachverbindung getrennt hat.
 * `startFailed` (Auftrag E12-01 §3): die Verbindung brach ab, bevor je eine Agentenausgabe
 * eintraf - das Backend prüft serverseitig gedeckelt (siehe `lib/tickets.ts`
 * `START_FAILED_ZERO_BILLING_WINDOW_MS`) und bucht in diesem Fall 0 Ticketminuten.
 */
export async function endSession(sessionId: string, sessionToken: string, options?: { startFailed?: boolean }): Promise<void> {
  try {
    await fetch(`/api/session/${sessionId}/end`, {
      method: "POST",
      headers: { authorization: `Bearer ${sessionToken}`, ...(options?.startFailed ? { "content-type": "application/json" } : {}) },
      body: options?.startFailed ? JSON.stringify({ startFailed: true }) : undefined,
    });
  } catch {
    // Kein erneuter Versuch - siehe Kommentar oben.
  }
}

/** `POST /api/session/:id/shop/customer` (Auftrag E5-02 §2): Kundenrolle vor Gesprächsstart wählen. */
export function selectCustomer(sessionId: string, sessionToken: string, customerId: string): Promise<CustomerSelectionResult> {
  return requestJsonAuthed<CustomerSelectionResult>(`/api/session/${sessionId}/shop/customer`, sessionToken, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ customerId }),
  });
}

/**
 * `GET /api/session/:id/shop/state` (Auftrag E5-02: maßgebliche Quelle für Katalog/Warenkorb/Auftrag,
 * nicht die Toolantworten). Bearer-Header statt Query-Token, wie die übrigen Sitzungsrouten.
 */
export function getShopState(sessionId: string, sessionToken: string): Promise<ShopStateResponse> {
  return requestJsonAuthed<ShopStateResponse>(`/api/session/${sessionId}/shop/state`, sessionToken);
}

/**
 * `GET /api/session/:id/support/state` (Auftrag E8-03 §8): maßgebliche Quelle für die
 * "Vorgänge"/"Termine"-Ansichten der Service-Hotline (Auftrag E8-04 §2/§3), analog `getShopState`.
 * Im Nachgespräch weiterhin lesbar (Bearer-Token bleibt bis Sitzungsende gültig).
 */
export function getServiceState(sessionId: string, sessionToken: string): Promise<ServiceSessionState> {
  return requestJsonAuthed<ServiceSessionState>(`/api/session/${sessionId}/support/state`, sessionToken);
}

/**
 * `GET /api/session/:id/techsupport/state` (Auftrag E8-05 §9.2): maßgebliche Quelle für die
 * "System"/"Diagnose"-Ansichten des technischen Supports (Auftrag E8-06 §1), analog `getServiceState`.
 * Bewusst ohne `state==="active"`-Einschränkung im Backend - im Nachgespräch weiterhin lesbar.
 */
export function getTechState(sessionId: string, sessionToken: string): Promise<TechSessionState> {
  return requestJsonAuthed<TechSessionState>(`/api/session/${sessionId}/techsupport/state`, sessionToken);
}

/**
 * `GET /api/session/:id/hotel/state` (Auftrag E8-07 §9.1): maßgebliche Quelle für die
 * "Zimmer"/"Aufenthalt"-Ansichten der Hotelrezeption (Auftrag E8-08 §1), analog `getServiceState`/
 * `getTechState`. Bewusst ohne `state==="active"`-Einschränkung im Backend - im Nachgespräch
 * weiterhin lesbar.
 */
export function getHotelState(sessionId: string, sessionToken: string): Promise<HotelSessionState> {
  return requestJsonAuthed<HotelSessionState>(`/api/session/${sessionId}/hotel/state`, sessionToken);
}

/**
 * `POST /api/session/:id/techsupport/relocate-node` (Auftrag E8-05 §9.1, E8-06 §2): Besucheraktion,
 * kein Werkzeugaufruf. Anders als `requestJsonAuthed` wirft dies bei einem `409 not_applicable`
 * keinen generischen Fehler, sondern liefert die vom Backend mitgelieferte, bereits verständliche
 * `message` zurück (Auftrag E8-06 §2: "die `message` anzeigen") - kein Rohfehlercode in der Oberfläche.
 */
export async function relocateTechNode(sessionId: string, sessionToken: string): Promise<TechRelocateResult> {
  let response: Response;
  try {
    response = await fetch(`/api/session/${sessionId}/techsupport/relocate-node`, {
      method: "POST",
      headers: { authorization: `Bearer ${sessionToken}` },
    });
  } catch {
    return { ok: false, message: "Netzwerkfehler - bitte erneut versuchen." };
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
    return { ok: false, message: typeof message === "string" ? message : "Standortwechsel derzeit nicht möglich." };
  }
  return body as TechRelocateResult;
}

/**
 * `POST /api/session/:id/reconnect` (Auftrag E8-14 §2): neues Gesprächstoken für dieselbe
 * Sitzung nach einer hängenden Verbindung (Watchdog). Wirft `SessionAdapterError` mit
 * `not_active`/`reconnect_limit`/`scenario_unavailable`/`elevenlabs_*` bei 409/503/502.
 */
export function reconnectSession(sessionId: string, sessionToken: string): Promise<ReconnectResult> {
  return requestJsonAuthed<ReconnectResult>(`/api/session/${sessionId}/reconnect`, sessionToken, { method: "POST" });
}

/** `POST /api/session/:id/shop/pay` - Demo-Zahlung simulieren (Auftrag E5-02 §4). */
export function payOrder(
  sessionId: string,
  sessionToken: string,
  body: { orderId?: string; version?: number },
): Promise<PayResult> {
  return requestJsonAuthed<PayResult>(`/api/session/${sessionId}/shop/pay`, sessionToken, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** `POST /api/session/:id/shop/order/modify` - Warenkorb eines `payment_pending`-Auftrags wieder öffnen. */
export function modifyOrder(sessionId: string, sessionToken: string): Promise<OrderModifyResult> {
  return requestJsonAuthed<OrderModifyResult>(`/api/session/${sessionId}/shop/order/modify`, sessionToken, { method: "POST" });
}

/** `POST /api/session/:id/shop/order/cancel` - `payment_pending`-Auftrag stornieren. */
export function cancelOrder(sessionId: string, sessionToken: string): Promise<OrderCancelResult> {
  return requestJsonAuthed<OrderCancelResult>(`/api/session/${sessionId}/shop/order/cancel`, sessionToken, { method: "POST" });
}

/**
 * `GET /api/session/:id/emotive/state` (Auftrag E15-01 §3, E15-04b §1): maßgebliche Quelle für die
 * Reiter "Termine"/"Anliegen" des Patientenservice, analog `getHotelState`. Im Nachgespräch lesbar.
 */
export function getEmotiveState(sessionId: string, sessionToken: string): Promise<EmotiveSessionState> {
  return requestJsonAuthed<EmotiveSessionState>(`/api/session/${sessionId}/emotive/state`, sessionToken);
}

/**
 * `POST /api/session/:id/emotive/feedback` (Auftrag E15-04b §3): die drei freiwilligen Nachfragen.
 * Wirft bei jedem Fehler - der Aufrufer zeigt nur eine ruhige Hinweiszeile (nie ein blockierender Fehler).
 */
export function postEmotiveFeedback(sessionId: string, sessionToken: string, input: EmotiveFeedbackInput): Promise<{ ok: true }> {
  return requestJsonAuthed<{ ok: true }>(`/api/session/${sessionId}/emotive/feedback`, sessionToken, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}
