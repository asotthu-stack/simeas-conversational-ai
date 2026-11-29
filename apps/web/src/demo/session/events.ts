import type { WorkflowEvent } from "@simeas/shared";

export interface SessionEventHandlers {
  /** Ein per SSE nachgeladenes oder live gepushtes WorkflowEvent. */
  onEvent: (event: WorkflowEvent) => void;
  /** `session.time_up`: Restzeit 0, SDK-`endSession()` soll ausgelöst werden. */
  onTimeUp: () => void;
  /**
   * Auftrag E7-01 §3: der Betreiber hat einen Notstopp ausgelöst - die Backend-Sitzung ist
   * bereits beendet, die SPA soll die ElevenLabs-Verbindung beenden und den Endzustand mit
   * entsprechendem Hinweis zeigen (einzige erlaubte SPA-Änderung dieses Auftrags).
   */
  onTerminated?: (reason: "emergency_stop") => void;
  /** Verbindung steht (erstmals oder nach Reconnect). */
  onOpen?: () => void;
  /** Verbindung abgebrochen, der Browser versucht automatisch erneut (Last-Event-ID). */
  onReconnecting?: () => void;
  /** Verbindung endgültig geschlossen (z. B. 401 beim Verbindungsaufbau). */
  onFatalError?: () => void;
}

export interface SessionEventSubscription {
  close: () => void;
}

/**
 * `events$` aus Auftrag E4-02 §1: `EventSource` auf
 * `/api/session/:id/events?token=…`. Reconnect mit Last-Event-ID ist ein
 * natives Browserverhalten derselben `EventSource`-Instanz (kein eigener
 * Code nötig); `lastEventId` als Parameter deckt den Fall ab, in dem keine
 * Vorgeschichte existiert (frisch erstellte Instanz nach Seiten-Neuladen,
 * siehe §4, oder die Diagnoseansicht für den Selbsttest).
 */
export function subscribeToSessionEvents(
  sessionId: string,
  sessionToken: string,
  handlers: SessionEventHandlers,
  options: { lastEventId?: number } = {},
): SessionEventSubscription {
  const params = new URLSearchParams({ token: sessionToken });
  if (options.lastEventId !== undefined) {
    params.set("lastEventId", String(options.lastEventId));
  }
  const source = new EventSource(`/api/session/${sessionId}/events?${params.toString()}`);

  source.addEventListener("workflow", (event) => {
    try {
      const data = JSON.parse((event as MessageEvent<string>).data) as WorkflowEvent;
      handlers.onEvent(data);
    } catch {
      // Ungültiger Rahmen wird ignoriert, die Verbindung bleibt bestehen.
    }
  });
  source.addEventListener("session.time_up", () => handlers.onTimeUp());
  source.addEventListener("session.terminated", (event) => {
    try {
      const data = JSON.parse((event as MessageEvent<string>).data) as { reason: "emergency_stop" };
      handlers.onTerminated?.(data.reason);
    } catch {
      // Ungültiger Rahmen wird ignoriert, die Verbindung bleibt bestehen.
    }
  });
  source.onopen = () => handlers.onOpen?.();
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) {
      handlers.onFatalError?.();
    } else {
      handlers.onReconnecting?.();
    }
  };

  return { close: () => source.close() };
}
