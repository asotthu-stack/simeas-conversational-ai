import { describe, expect, it } from "vitest";
import {
  EmotiveBookAppointmentRequestSchema,
  EmotiveCreateCaseRequestSchema,
  EmotiveFeedbackRequestSchema,
  EmotiveFindAppointmentsRequestSchema,
  EmotiveGetContextResultSchema,
  EmotiveRejectionSchema,
  RoleListResponseSchema,
  ScenarioIdSchema,
  SessionRoleSelectRequestSchema,
} from "../src/index.js";

const TOKEN = "t".repeat(40);

describe("Emotive-Verträge (Auftrag E15-01)", () => {
  it("ScenarioIdSchema kennt emotive als fünftes Szenario", () => {
    expect(ScenarioIdSchema.options).toEqual(["support", "hotel", "techsupport", "shop", "emotive"]);
  });

  it("die Fehlercodes sind exakt die vorgegebenen Zeichenketten", () => {
    expect(EmotiveRejectionSchema.options).toEqual(
      expect.arrayContaining(["offer_expired", "slot_taken", "stale_version", "already_booked", "invalid_kind", "summary_too_long", "not_found"]),
    );
  });

  it("Werkzeugeingaben sind snake_case, optionale Felder bleiben optional", () => {
    expect(EmotiveFindAppointmentsRequestSchema.parse({ session_token: TOKEN })).toEqual({ session_token: TOKEN });
    expect(EmotiveFindAppointmentsRequestSchema.parse({ session_token: TOKEN, from_date: "2026-11-02", time_of_day: "afternoon" })).toMatchObject({ time_of_day: "afternoon" });
    expect(() => EmotiveFindAppointmentsRequestSchema.parse({ session_token: TOKEN, from_date: "02.11.2026" })).toThrow();
    expect(() => EmotiveFindAppointmentsRequestSchema.parse({ session_token: TOKEN, time_of_day: "night" })).toThrow();
    expect(() => EmotiveBookAppointmentRequestSchema.parse({ session_token: TOKEN, offer_id: "o", slot_id: "s" })).toThrow();
    expect(EmotiveBookAppointmentRequestSchema.parse({ session_token: TOKEN, offer_id: "o", slot_id: "s", expected_version: 1 })).toMatchObject({ expected_version: 1 });
  });

  it("kind/summary werden vom Schema nicht eng begrenzt - invalid_kind/summary_too_long entscheidet die Fachlogik", () => {
    expect(EmotiveCreateCaseRequestSchema.parse({ session_token: TOKEN, kind: "irgendwas", summary: "x".repeat(250) })).toMatchObject({ kind: "irgendwas" });
  });

  it("Feedback: drei Pflichtwerte, Kommentar höchstens 300 Zeichen", () => {
    expect(EmotiveFeedbackRequestSchema.parse({ takenSeriously: "partly", pace: "too_slow", nextStepClear: "no" })).toBeTruthy();
    expect(() => EmotiveFeedbackRequestSchema.parse({ takenSeriously: "partly", pace: "too_slow" })).toThrow();
    expect(() => EmotiveFeedbackRequestSchema.parse({ takenSeriously: "yes", pace: "ok", nextStepClear: "yes", comment: "x".repeat(301) })).toThrow();
    expect(EmotiveFeedbackRequestSchema.parse({ takenSeriously: "yes", pace: "ok", nextStepClear: "yes", comment: "x".repeat(300) }).comment).toHaveLength(300);
  });

  it("der Kontext trägt rolePlayHint nur optional", () => {
    const base = {
      found: true as const,
      patient: { demoId: "EMO-DEMO-001", displayName: "Erika Beispiel", version: 1 },
      cancelledAppointment: { label: "Kontrolltermin", startsAt: "2026-11-02T09:00:00.000Z", startsAtLabel: "Montag, 2. November, 10:00 Uhr" },
      bookedAppointment: null,
      openCases: [],
      handoff: null,
      message: "m",
    };
    expect("rolePlayHint" in EmotiveGetContextResultSchema.parse(base)).toBe(false);
    expect(EmotiveGetContextResultSchema.parse({ ...base, rolePlayHint: "h" })).toMatchObject({ rolePlayHint: "h" });
  });

  it("die Rollenwahl nimmt hideHintFromAgent optional an", () => {
    expect(SessionRoleSelectRequestSchema.parse({ roleId: "EM-R01" })).toEqual({ roleId: "EM-R01" });
    expect(SessionRoleSelectRequestSchema.parse({ roleId: "EM-R01", hideHintFromAgent: true })).toEqual({ roleId: "EM-R01", hideHintFromAgent: true });
  });

  it("die öffentliche Rollenliste trägt die Demo-Identität optional (Auftrag E15-04a)", () => {
    expect(RoleListResponseSchema.parse({ roles: [] })).toEqual({ roles: [] });
    const identity = { patientName: "A", patientId: "B", cancelledAppointmentLabel: "C" };
    expect(RoleListResponseSchema.parse({ roles: [], demoIdentity: identity }).demoIdentity).toEqual(identity);
  });
});
