import { z } from "zod";

/**
 * Ereignisvertrag gemäß SIMEAS-Konzept §16.2: Schrittstart, bestätigtes
 * Ergebnis und Fehler einer n8n-Workflow-Ausführung, zugeordnet zu Sitzung
 * und Werkzeugaufruf.
 */
export const WorkflowEventStatusSchema = z.enum([
  "requested",
  "running",
  "succeeded",
  "failed",
  "skipped",
]);

export type WorkflowEventStatus = z.infer<typeof WorkflowEventStatusSchema>;

export const WorkflowEventSchema = z.object({
  eventId: z.string(),
  sessionId: z.string(),
  toolCallId: z.string(),
  executionId: z.string(),
  workflowVersion: z.string(),
  stepId: z.string(),
  attempt: z.number().int().nonnegative(),
  sequence: z.number().int().nonnegative(),
  timestamp: z.string(),
  status: WorkflowEventStatusSchema,
  // Auftrag E14-01 (Befund PM 11.10.2026): `display` ist ein reines Anzeigeobjekt für die
  // Prozessansicht. n8n baut optionale Felder auf dem Erfolgspfad regelmäßig als `wert || null`
  // (z. B. `grund: r.error || null`) - ein striktes Schema ohne `null` ließ deshalb die GANZE
  // Ereignismeldung (alle Zustände eines Schritts) mit 400 durchfallen, sobald ein einziges
  // Anzeigefeld `null` war. Diese Toleranz ist bewusst und darf nicht als Versehen zurückgebaut
  // werden - die API verwirft `null`-Werte beim Verarbeiten (`recordEvent`), bevor sie in
  // `session_events` landen oder per SSE ausgeliefert werden; dort bedeutet ein fehlender
  // Schlüssel weiterhin "kein Wert".
  display: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});

export type WorkflowEvent = z.infer<typeof WorkflowEventSchema>;

/**
 * Auftrag E5-03 §2 (Latenz): `POST /api/internal/events` bleibt für ein
 * einzelnes Ereignis abwärtskompatibel, akzeptiert zusätzlich ein Array, damit
 * n8n die requested/running/succeeded-Zustände eines Schritts in einem
 * Aufruf statt drei einzelnen überträgt.
 */
export const WorkflowEventBatchSchema = z.union([WorkflowEventSchema, z.array(WorkflowEventSchema).min(1)]);
export type WorkflowEventBatch = z.infer<typeof WorkflowEventBatchSchema>;
