import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { elevenlabsCallReports, sessions } from "../db/schema.js";
import { errorBody } from "../lib/errors.js";
import { verifyElevenLabsSignature } from "../lib/hmac.js";
import { computeDeleteAfter, storeConsentedCallData } from "../lib/retention.js";
import { findSessionIdForDiscardedConversation } from "../lib/session-reconnect.js";
import { hasAgentOutput, reconcileElevenLabsDuration } from "../lib/tickets.js";
import type { RouteDeps } from "./session.js";

/**
 * Auftrag E12-04b §3: ElevenLabs schickt den Post-Call-Webhook arbeitsbereichsweit an nur EINE
 * URL (vermutlich test.simeas.org - weder die Prod-Datenbank, der die Tabelle fehlt, noch ein
 * seit Monaten unveränderter Platzhalter-Webroot sprechen für reale Prod-Konversationen, siehe
 * Bericht). Kennt die hier empfangende Instanz die `conversation_id` nicht, wird die
 * UNVERÄNDERTE Anfrage (Rohkörper + Signatur-Header) per Loopback an die jeweils andere Instanz
 * weitergereicht - test (3110) und prod (3100) sind die einzigen beiden Gegenstellen, `dev` hat
 * keine feste Gegenstelle und leitet deshalb nie weiter.
 */
function siblingWebhookUrl(config: Config): string | null {
  if (config.SIMEAS_ENV === "test") {
    return "http://127.0.0.1:3100/api/webhooks/elevenlabs";
  }
  if (config.SIMEAS_ENV === "prod") {
    return "http://127.0.0.1:3110/api/webhooks/elevenlabs";
  }
  return null;
}

/**
 * Reicht Rohkörper und Signatur-Header unverändert weiter - die Signaturprüfung selbst läuft in
 * der Zielinstanz ganz normal erneut (`verifyElevenLabsSignature`, gleiches, arbeitsbereichsweit
 * geteiltes `ELEVENLABS_WEBHOOK_SECRET`). `x-simeas-relayed: 1` ist der Schleifenschutz - die
 * Zielinstanz liest ihn weiter unten und leitet selbst nie ein zweites Mal weiter. Netzwerk-/
 * Zeitfehler werden verschluckt (bestmögliche Zustellung, ElevenLabs bekommt trotzdem ihre 200er
 * Antwort von dieser Instanz, kein Retry-Sturm).
 */
async function relayToSiblingInstance(config: Config, rawBody: string, signatureHeader: string): Promise<boolean> {
  const url = siblingWebhookUrl(config);
  if (!url) {
    return false;
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "elevenlabs-signature": signatureHeader, "x-simeas-relayed": "1" },
      body: rawBody,
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Nur die Felder, die der Dauerabgleich braucht (Auftrag E6-03 §1/§2) -
 * bewusst `.passthrough()`, damit zusätzliche/künftige Felder der
 * ElevenLabs-Nutzlast (Transkript, Analyse, ...) die Signaturprüfung/Annahme
 * nicht gefährden.
 */
const WebhookEnvelopeSchema = z
  .object({
    type: z.string(),
    data: z.object({ conversation_id: z.string().min(1), agent_id: z.string().min(1) }).passthrough(),
  })
  .passthrough();

/**
 * Auftrag E7-03 §2: `transcript` wird bewusst als `z.unknown()`-Array übernommen -
 * Transkriptinhalte sind NICHT vertrauenswürdige Daten (Konzept §8, CLAUDE.md Regel 6),
 * werden hier nicht inhaltlich validiert/interpretiert, nur strukturell durchgereicht.
 * Gespeichert wird es NUR, wenn die zugehörige Sitzung eingewilligt hat (`lib/retention.ts`
 * `storeConsentedCallData`); ohne Einwilligung bleibt es wie bisher unbeachtet.
 */
const TranscriptionDataSchema = z.object({
  conversation_id: z.string().min(1),
  agent_id: z.string().min(1),
  status: z.string().optional(),
  metadata: z
    .object({
      call_duration_secs: z.number().int().nonnegative(),
      cost: z.number().nullish(),
      termination_reason: z.string().nullish(),
    })
    .passthrough(),
  transcript: z.array(z.unknown()).nullish(),
});

export function registerWebhookRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  // Auftrag E6-03 §1: öffentlich über die bestehende nginx-Location /api/ erreichbar
  // (kein Loopback-Zwang, keine Basic-Auth) - Authentifizierung läuft ausschließlich
  // über die ElevenLabs-HMAC-Signatur, nicht über Netzwerkherkunft.
  app.post("/api/webhooks/elevenlabs", async (request, reply) => {
    if (!config.ELEVENLABS_WEBHOOK_SECRET) {
      reply.status(503).send(errorBody("not_configured", "Webhook nicht konfiguriert."));
      return;
    }

    const rawBody = request.rawBody ?? "";
    const signatureHeader = request.headers["elevenlabs-signature"];
    const verification = verifyElevenLabsSignature(rawBody, config.ELEVENLABS_WEBHOOK_SECRET, typeof signatureHeader === "string" ? signatureHeader : undefined);
    if (!verification.ok) {
      request.log.warn({ reason: verification.reason }, "ElevenLabs-Webhook: Signatur ungültig");
      reply.status(401).send(errorBody("unauthorized", "Signatur ungültig."));
      return;
    }

    const envelope = WebhookEnvelopeSchema.safeParse(request.body);
    if (!envelope.success) {
      // Gültig signiert, aber unerwartete Form - schnell quittieren statt ElevenLabs-Retries
      // auf ein Ereignis auszulösen, das wir ohnehin nicht verarbeiten können.
      request.log.warn("ElevenLabs-Webhook: Nutzlast entspricht nicht dem erwarteten Umschlag");
      reply.status(200).send({ ok: true, processed: false });
      return;
    }

    if (envelope.data.type === "post_call_audio") {
      // Konzept: keine Audioaufzeichnung - dieses Ereignis wird nicht verarbeitet und soll in
      // ElevenLabs gar nicht erst aktiviert werden (siehe Bericht, Einrichtungsanleitung).
      reply.status(200).send({ ok: true, processed: false, reason: "audio_discarded" });
      return;
    }

    if (envelope.data.type !== "post_call_transcription") {
      reply.status(200).send({ ok: true, processed: false, reason: "unhandled_event_type" });
      return;
    }

    const transcription = TranscriptionDataSchema.safeParse(envelope.data.data);
    if (!transcription.success) {
      request.log.warn({ conversationId: envelope.data.data.conversation_id }, "ElevenLabs-Webhook: Transcription-Nutzlast unvollständig");
      reply.status(200).send({ ok: true, processed: false, reason: "invalid_payload" });
      return;
    }

    const { conversation_id: conversationId, agent_id: agentId, status, metadata } = transcription.data;
    const payloadHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
    // Auftrag E8-14 §3: "leeres Transkript bzw. keine Agentennachricht" wird nicht berechnet -
    // unabhängig von der Einwilligung (die entscheidet nur über die Speicherung, nicht die Prüfung
    // hier; das Transkript selbst kommt ohnehin mit jedem Webhook, gespeichert wird es nur unten).
    const hasOutput = hasAgentOutput(transcription.data.transcript);

    // Auftrag E7-06 §2: Gesprächsende ist zum Zeitpunkt dieses Post-Call-Webhooks "jetzt"
    // (die zugehörige Sitzung ist hier unten erst noch zu ermitteln, ihr `endedAt` ggf. noch
    // nicht gesetzt) - dieselbe Referenz, die `storeConsentedCallData` als Fallback nutzt.
    const [inserted] = await db
      .insert(elevenlabsCallReports)
      .values({
        conversationId,
        agentId,
        callDurationSecs: metadata.call_duration_secs,
        costCredits: metadata.cost ?? null,
        status: status ?? "unknown",
        terminationReason: metadata.termination_reason ?? null,
        billed: hasOutput,
        payloadHash,
        deleteAfter: computeDeleteAfter(config, new Date()),
      })
      .onConflictDoNothing({ target: elevenlabsCallReports.conversationId })
      .returning({ conversationId: elevenlabsCallReports.conversationId });

    if (!inserted) {
      // Idempotenz (Auftrag E6-03 §1): dieselbe conversation_id wurde bereits verbucht
      // (Retry oder echtes Doppelereignis) - keine zweite Abrechnung.
      reply.status(200).send({ ok: true, processed: false, reason: "duplicate" });
      return;
    }

    const [session] = await db.select().from(sessions).where(eq(sessions.elevenlabsConversationId, conversationId)).limit(1);
    if (!session) {
      // Auftrag E8-14 §2/§3: eine durch `POST /api/session/:id/reconnect` verworfene Konversation
      // (hängende Verbindung, kein Neuaufbau-Werkzeug hier - nur zur Erklärung/Beobachtbarkeit)
      // trägt nie wieder die aktuelle `elevenlabs_conversation_id` einer Sitzung - ihr Webhook
      // darf die inzwischen weiterlaufende (oder bereits regulär beendete) Sitzung deshalb NIE
      // beenden/abrechnen. `reconnectedAwayFrom` macht das im Log nachvollziehbar statt eines
      // nicht unterscheidbaren "keine Sitzung gefunden".
      const discardedForSessionId = await findSessionIdForDiscardedConversation(db, conversationId);
      // Auftrag E12-04b §3: nur EINMAL weiterleiten - `x-simeas-relayed` kommt ausschließlich von
      // `relayToSiblingInstance` oben, nie von ElevenLabs selbst; eine bereits weitergeleitete
      // Anfrage, die auch die Zielinstanz nicht kennt, bleibt unbekannt, statt beliebig oft
      // zwischen test und prod hin- und herzuspringen.
      const alreadyRelayed = request.headers["x-simeas-relayed"] === "1";
      const relayed = alreadyRelayed ? false : await relayToSiblingInstance(config, rawBody, typeof signatureHeader === "string" ? signatureHeader : "");
      request.log.warn({ conversationId, reconnectedAwayFrom: discardedForSessionId, alreadyRelayed, relayed }, "ElevenLabs-Webhook: keine Sitzung zu conversation_id gefunden");
      reply.status(200).send({ ok: true, processed: true, sessionMatched: false, relayed, reconnectedAwayFrom: discardedForSessionId ?? undefined });
      return;
    }

    await db.update(elevenlabsCallReports).set({ sessionId: session.id }).where(eq(elevenlabsCallReports.conversationId, conversationId));
    const result = await reconcileElevenLabsDuration(db, session, metadata.call_duration_secs, metadata.cost ?? null, hasOutput);

    // Auftrag E7-03 §2: Speicherung nur mit Einwilligung, genau einmal (die Insert-Idempotenz
    // oben über elevenlabsCallReports.conversationId stellt sicher, dass dieser Zweig bei
    // einem Webhook-Retry nie erneut erreicht wird). endedAt neu laden, da
    // reconcileElevenLabsDuration es soeben gesetzt haben kann (noch aktive Sitzung).
    if (session.analysisConsent) {
      const [updatedSession] = await db.select({ endedAt: sessions.endedAt }).from(sessions).where(eq(sessions.id, session.id)).limit(1);
      await storeConsentedCallData(db, config, { id: session.id, endedAt: updatedSession?.endedAt ?? null }, { transcript: transcription.data.transcript, metadata });
    }

    reply.status(200).send({ ok: true, processed: true, sessionMatched: true, sessionId: session.id, ...result });
  });
}
