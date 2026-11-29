import {
  EmotiveInternalBookRequestSchema,
  EmotiveInternalCaseRequestSchema,
  EmotiveInternalContextRequestSchema,
  EmotiveInternalFindRequestSchema,
  EmotiveInternalHandoffRequestSchema,
} from "@simeas/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest, HookHandlerDoneFunction } from "fastify";
import type { RouteDeps } from "./session.js";
import { bookEmotiveAppointment, createEmotiveCase, findEmotiveAppointments, getEmotiveContext, requestEmotiveHandoff } from "../lib/emotive.js";
import { errorBody } from "../lib/errors.js";
import { verifySignature } from "../lib/hmac.js";
import { getSessionLanguage } from "../lib/i18n/session-language.js";
import { EMOTIVE_HANDOFF_MESSAGE, EMOTIVE_REASON_MESSAGES, emotiveBookMessage, emotiveContextMessage, emotiveFindMessage } from "../lib/i18n/texts.js";
import { isLoopbackAddress } from "../lib/loopback.js";

function requireLoopback(request: FastifyRequest, reply: FastifyReply, done: HookHandlerDoneFunction): void {
  if (!isLoopbackAddress(request.socket.remoteAddress)) {
    reply.status(403).send(errorBody("forbidden", "Nur intern erreichbar."));
    return;
  }
  done();
}

/**
 * Interne Rückrufe der Emotive-Workflows (Auftrag E15-01 §3, Muster `/api/internal/hotel/*`):
 * nur von loopback, HMAC über den Rohkörper (`N8N_WEBHOOK_SECRET`). Keine Fachlogik hier -
 * `lib/emotive.ts` ist die Autorität, die Route übersetzt nur in die Werkzeugantworten.
 */
export function registerEmotiveInternalRoutes(app: FastifyInstance, { config, db }: RouteDeps): void {
  function requireHmac(request: FastifyRequest, reply: FastifyReply): boolean {
    const signature = request.headers["x-simeas-signature"];
    const secret = config.N8N_WEBHOOK_SECRET;
    const signatureHeader = typeof signature === "string" ? signature : undefined;
    if (!secret || !verifySignature(request.rawBody ?? "", secret, signatureHeader)) {
      reply.status(401).send(errorBody("unauthorized", "Signatur ungültig."));
      return false;
    }
    return true;
  }

  app.post("/api/internal/emotive/context", { preHandler: requireLoopback }, async (request, reply) => {
    if (!requireHmac(request, reply)) return;
    const parsed = EmotiveInternalContextRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const lang = await getSessionLanguage(db, parsed.data.sessionId);
    const result = await getEmotiveContext(db, parsed.data.sessionId, lang);
    if (!result.found) {
      reply.send({ found: false, error: result.error, message: EMOTIVE_REASON_MESSAGES[lang][result.error] });
      return;
    }
    reply.send({ ...result, message: emotiveContextMessage(result.bookedAppointment !== null, result.openCases.length, lang) });
  });

  app.post("/api/internal/emotive/find-appointments", { preHandler: requireLoopback }, async (request, reply) => {
    if (!requireHmac(request, reply)) return;
    const parsed = EmotiveInternalFindRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const lang = await getSessionLanguage(db, parsed.data.sessionId);
    const result = await findEmotiveAppointments(db, parsed.data, lang);
    if (!result.found) {
      reply.send({ found: false, error: result.error, message: EMOTIVE_REASON_MESSAGES[lang][result.error] });
      return;
    }
    reply.send({ ...result, message: emotiveFindMessage(result.slots.length, lang) });
  });

  app.post("/api/internal/emotive/book-appointment", { preHandler: requireLoopback }, async (request, reply) => {
    if (!requireHmac(request, reply)) return;
    const parsed = EmotiveInternalBookRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const lang = await getSessionLanguage(db, parsed.data.sessionId);
    const result = await bookEmotiveAppointment(db, parsed.data, lang);
    if (!result.ok) {
      reply.send({ ok: false, error: result.error, message: EMOTIVE_REASON_MESSAGES[lang][result.error] });
      return;
    }
    reply.send({ ...result, message: emotiveBookMessage(result.alreadyBooked, lang) });
  });

  app.post("/api/internal/emotive/create-case", { preHandler: requireLoopback }, async (request, reply) => {
    if (!requireHmac(request, reply)) return;
    const parsed = EmotiveInternalCaseRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const lang = await getSessionLanguage(db, parsed.data.sessionId);
    const result = await createEmotiveCase(db, parsed.data, lang);
    if (!result.ok) {
      reply.send({ ok: false, error: result.error, message: EMOTIVE_REASON_MESSAGES[lang][result.error] });
      return;
    }
    reply.send({ ok: true, caseNo: result.caseNo, kind: result.kind, nextSteps: result.nextSteps, message: result.nextSteps });
  });

  app.post("/api/internal/emotive/request-handoff", { preHandler: requireLoopback }, async (request, reply) => {
    if (!requireHmac(request, reply)) return;
    const parsed = EmotiveInternalHandoffRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400).send(errorBody("bad_request", "Ungültige Anfrage."));
      return;
    }
    const lang = await getSessionLanguage(db, parsed.data.sessionId);
    const result = await requestEmotiveHandoff(db, parsed.data, lang);
    if (!result.ok) {
      reply.send({ ok: false, error: result.error, message: EMOTIVE_REASON_MESSAGES[lang][result.error] });
      return;
    }
    reply.send({ ok: true, state: result.state, message: EMOTIVE_HANDOFF_MESSAGE[lang] });
  });
}
