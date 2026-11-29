import type { ClientEvent, ClientEventType } from "@simeas/shared";

const DETAIL_MAX_LENGTH = 200;

export interface ClientEventReporter {
  /** Fire-and-forget: Fehler werden still verworfen (Auftrag E8-14 §1), blockiert das Gespräch nie. */
  report(type: ClientEventType, detail?: string): void;
  /** Wie `report`, aber über `navigator.sendBeacon` (Seitenverlassen - kein `Authorization`-Header möglich, Token geht im Body mit). */
  reportViaBeacon(type: ClientEventType, detail?: string): void;
}

function buildEvent(type: ClientEventType, tokenReceivedAt: number, detail?: string): ClientEvent {
  const msSinceTokenReceived = Math.max(0, Math.round(performance.now() - tokenReceivedAt));
  return detail ? { type, clientTimestamp: new Date().toISOString(), msSinceTokenReceived, detail: detail.slice(0, DETAIL_MAX_LENGTH) } : { type, clientTimestamp: new Date().toISOString(), msSinceTokenReceived };
}

/**
 * Auftrag E8-14 §1: Lebenszyklus-Marken des Verbindungsaufbaus an
 * `POST /api/session/:id/client-events` melden - nie blockierend, nie ein Fehler sichtbar für
 * den Besucher. `tokenReceivedAt` ist ein `performance.now()`-Referenzpunkt (monoton, kein
 * Uhrzeit-Sprung), gesetzt beim Empfang des Gesprächstokens (`token_received`, ms=0).
 */
export function createClientEventReporter(session: { sessionId: string; sessionToken: string }, tokenReceivedAt: number): ClientEventReporter {
  const url = `/api/session/${session.sessionId}/client-events`;

  function send(type: ClientEventType, detail: string | undefined, useBeacon: boolean): void {
    try {
      const event = buildEvent(type, tokenReceivedAt, detail);
      if (useBeacon && typeof navigator !== "undefined" && navigator.sendBeacon) {
        const blob = new Blob([JSON.stringify({ events: [event], sessionToken: session.sessionToken })], { type: "application/json" });
        navigator.sendBeacon(url, blob);
        return;
      }
      void fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${session.sessionToken}` },
        body: JSON.stringify({ events: [event] }),
        keepalive: true,
      }).catch(() => {
        // Fire-and-forget (Auftrag E8-14 §1) - kein erneuter Versuch.
      });
    } catch {
      // z. B. Blob/fetch in einer ungewöhnlichen Umgebung nicht verfügbar - nie das Gespräch stören.
    }
  }

  return {
    report: (type, detail) => send(type, detail, false),
    reportViaBeacon: (type, detail) => send(type, detail, true),
  };
}
