import { describe, expect, it } from "vitest";
import { createDbClient } from "../src/db/client.js";
import { signBody } from "../src/lib/hmac.js";
import { buildServer } from "../src/server.js";
import { insertEmotiveSession } from "./emotive-helpers.js";
import { testConfig } from "./helpers.js";

const realDatabaseUrl = process.env.DATABASE_URL;
if (!realDatabaseUrl) {
  console.log("DATABASE_URL nicht gesetzt - Emotive-Zeitangaben-Vertragstest (Auftrag E15-07a §3) wird übersprungen.");
}

const SECRET = "n8n-secret-emotive-spoken";
interface Spoken {
  startsAt: string;
  startsAtLabel?: string;
}
interface ToolResponse {
  ok?: boolean;
  offerId: string;
  expiresInMinutes: number;
  patient: { version: number };
  cancelledAppointment: Spoken;
  bookedAppointment: Spoken;
  appointment: Spoken;
  slots: Array<Spoken & { slotId: string }>;
}
const ISO_LIKE = /\d{4}-\d{2}-\d{2}|\dT\d|\dZ\b/;

describe.skipIf(!realDatabaseUrl)("Emotive-Werkzeugantworten: gesprochene Zeitangaben (Auftrag E15-07a §3)", () => {
  it("jede Antwort mit Zeitpunkt führt das Beschriftungsfeld; kein Label enthält Z, ISO-T oder ISO-Datum", async () => {
    const { db, close } = createDbClient(realDatabaseUrl!);
    const app = await buildServer(testConfig({ SIMEAS_ENV: "test", DATABASE_URL: realDatabaseUrl, N8N_WEBHOOK_SECRET: SECRET }));
    try {
      const session = await insertEmotiveSession(db);
      const post = async (path: string, payload: Record<string, unknown>) => {
        const raw = JSON.stringify({ sessionId: session.id, ...payload });
        const response = await app.inject({ method: "POST", url: `/api/internal/emotive/${path}`, payload: raw, headers: { "content-type": "application/json", "x-simeas-signature": signBody(raw, SECRET) } });
        expect(response.statusCode).toBe(200);
        return response.json() as ToolResponse;
      };
      /** Prüft ein Objekt mit `startsAt`: Label vorhanden, in lokaler Zeit (nicht UTC), ohne ISO-Zeichen. */
      const expectSpoken = (view: Spoken) => {
        expect(typeof view.startsAtLabel).toBe("string");
        expect(view.startsAtLabel).not.toMatch(ISO_LIKE);
        const utcHour = new Date(view.startsAt).getUTCHours();
        const localHour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/Budapest" }).format(new Date(view.startsAt)));
        expect(view.startsAtLabel).toMatch(new RegExp(`, ${localHour}:\\d{2} Uhr$`));
        if (utcHour !== localHour) expect(view.startsAtLabel).not.toMatch(new RegExp(`, ${utcHour}:\\d{2} Uhr$`));
      };

      const context = await post("context", {});
      expectSpoken(context.cancelledAppointment);

      const find = await post("find-appointments", { timeOfDay: "any" });
      expect(Number.isInteger(find.expiresInMinutes)).toBe(true);
      expect(find.expiresInMinutes).toBeGreaterThanOrEqual(0);
      expect(find.expiresInMinutes).toBeLessThanOrEqual(5);
      expect(find.slots.length).toBeGreaterThan(0);
      for (const slot of find.slots) expectSpoken(slot);

      const book = await post("book-appointment", { operationId: `spoken-${session.id}`, offerId: find.offerId, slotId: find.slots[0].slotId, expectedVersion: context.patient.version });
      expect(book.ok).toBe(true);
      expectSpoken(book.appointment);

      const after = await post("context", {});
      expectSpoken(after.bookedAppointment);
    } finally {
      await app.close();
      await close();
    }
  });
});
