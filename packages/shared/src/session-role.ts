import { z } from "zod";
import { ScenarioIdSchema } from "./scenario.js";

/**
 * Generische Rollenwahl je Szenario (Auftrag E8-01 §2, Briefing §0.3/§1.4/§2.4/§3.4):
 * ersetzt den bisherigen Shop-Sonderweg (`POST /api/session/:id/shop/customer`, bleibt
 * unverändert bestehen) durch eine gemeinsame Route für alle Szenarien. `roleId` ist die
 * sichtbare Kennung aus dem Seed (z. B. `SV-C101`, `TS-C201`, `HT-G301`).
 */
export const SessionRoleSelectRequestSchema = z.object({
  roleId: z.string().min(1),
  /**
   * Nur Szenario `emotive` (Auftrag E15-01 §1.5, Erkennungstest): `true` = der Spielhinweis der
   * Startkarte wird dem Agenten nicht ausgeliefert. Vorgabe `false`; für andere Szenarien ohne Wirkung.
   */
  hideHintFromAgent: z.boolean().optional(),
});
export type SessionRoleSelectRequest = z.infer<typeof SessionRoleSelectRequestSchema>;

export const SessionRoleSchema = z.object({
  id: z.string(),
  scenario: ScenarioIdSchema,
  displayName: z.string(),
  /** Kurzanliegen für die Startkarte (Briefing §1.4/§2.4/§3.4). */
  summary: z.string(),
  /** `example.com`-Kontakt aus dem Seed, nie die echte Ticket-E-Mail (Briefing §0.3). */
  contact: z.string(),
});
export type SessionRole = z.infer<typeof SessionRoleSchema>;

export const SessionRoleResponseSchema = z.object({
  ok: z.literal(true),
  role: SessionRoleSchema,
});
export type SessionRoleResponse = z.infer<typeof SessionRoleResponseSchema>;

export const SessionRoleGetResponseSchema = z.object({
  role: SessionRoleSchema.nullable(),
  /** Auftrag E8-01 §2: nach der ersten Schreibaktion der Sitzung gesperrt (409 `role_locked` bei einem Wahlversuch). */
  locked: z.boolean(),
});
export type SessionRoleGetResponse = z.infer<typeof SessionRoleGetResponseSchema>;

/**
 * Startkarten-Ansicht einer Rolle vor Sitzungsbeginn (Auftrag E8-02 §2, Briefing §0.3/§1.4/
 * §2.4/§3.4: "Jede Startkarte zeigt die passende Rolle und die nötigen Kennungen"). Bewusst
 * kleiner als `SessionRoleSchema`: kein `contact` (gehört erst nach Sitzungsstart zum
 * gewählten Rollenkontext, nie vorab öffentlich einsehbar), kein `scenario` (bereits durch
 * den Query-Parameter festgelegt). `visibleIds` sind die für den Besucher vorzulesenden
 * Testkennungen aus `demo_roles.seed.visibleIds` (z. B. eine Auftrags-/Geräte-/Buchungs-Nummer
 * wie `SV-O101`) - Konvention für E8-03/05/07, nicht der restliche Seed-Inhalt.
 */
export const RoleListItemSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  summary: z.string(),
  visibleIds: z.array(z.string()),
});
export type RoleListItem = z.infer<typeof RoleListItemSchema>;

/**
 * Demo-Identität des Szenarios `emotive` (Auftrag E15-04a): damit die Oberfläche vor Sitzungsbeginn
 * zeigt, WESSEN Fall gespielt wird, ohne Namen/Kennung im Frontend festzuschreiben. Fiktiv, kein
 * Gesundheitsbezug; nur beim Szenario `emotive` gesetzt.
 */
export const RoleListDemoIdentitySchema = z.object({
  patientName: z.string(),
  patientId: z.string(),
  /** Art des abgesagten Termins, z. B. „Kontrolltermin“. */
  cancelledAppointmentLabel: z.string(),
});
export type RoleListDemoIdentity = z.infer<typeof RoleListDemoIdentitySchema>;

export const RoleListResponseSchema = z.object({
  roles: z.array(RoleListItemSchema),
  demoIdentity: RoleListDemoIdentitySchema.optional(),
});
export type RoleListResponse = z.infer<typeof RoleListResponseSchema>;
