import type { ServerResponse } from "node:http";
import type { WorkflowEvent } from "@simeas/shared";

const subscribers = new Map<string, Set<ServerResponse>>();

export function addSubscriber(sessionId: string, res: ServerResponse): void {
  let set = subscribers.get(sessionId);
  if (!set) {
    set = new Set();
    subscribers.set(sessionId, set);
  }
  set.add(res);
}

export function removeSubscriber(sessionId: string, res: ServerResponse): void {
  const set = subscribers.get(sessionId);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) {
    subscribers.delete(sessionId);
  }
}

function writeFrame(res: ServerResponse, frame: { id?: number; event: string; data: unknown }): void {
  let text = "";
  if (frame.id !== undefined) {
    text += `id: ${frame.id}\n`;
  }
  text += `event: ${frame.event}\n`;
  text += `data: ${JSON.stringify(frame.data)}\n\n`;
  res.write(text);
}

/** Schreibt ein WorkflowEvent an genau einen Client (z. B. Nachladen ab Last-Event-ID). */
export function writeWorkflowEventFrame(res: ServerResponse, event: WorkflowEvent): void {
  writeFrame(res, { id: event.sequence, event: "workflow", data: event });
}

/** Pusht ein persistiertes WorkflowEvent an alle verbundenen SSE-Clients der Sitzung. */
export function publishWorkflowEvent(sessionId: string, event: WorkflowEvent): void {
  const set = subscribers.get(sessionId);
  if (!set) return;
  for (const res of set) {
    writeWorkflowEventFrame(res, event);
  }
}

/** Restzeit 0: Zustand `expired`, Live-Signal ohne Wiederholung bei Reconnect. */
export function publishTimeUp(sessionId: string): void {
  const set = subscribers.get(sessionId);
  if (!set) return;
  for (const res of set) {
    writeFrame(res, { event: "session.time_up", data: {} });
  }
}

/**
 * Auftrag E7-01 §3: Notstopp beendet laufende Sitzungen serverseitig und
 * benachrichtigt jeden offenen SSE-Stream, damit die SPA die ElevenLabs-Verbindung
 * beendet und einen erklärenden Endzustand zeigt (einzige erlaubte SPA-Änderung
 * dieses Auftrags, siehe `apps/web/src/demo/session/events.ts`).
 */
export function publishTerminated(sessionId: string, reason: "emergency_stop"): void {
  const set = subscribers.get(sessionId);
  if (!set) return;
  for (const res of set) {
    writeFrame(res, { event: "session.terminated", data: { reason } });
  }
}

export function writeHeartbeat(res: ServerResponse): void {
  res.write(": heartbeat\n\n");
}
