import { z } from "zod";
import { AdminRoleSchema } from "./admin.js";

/**
 * Vertragstypen für die Versionierung von Agent-Prompt und n8n-Workflows (Auftrag E7-04 §5,
 * Etappenplan §9 "Eine Änderung kann geprüft und auf die vorherige Konfiguration zurückgeführt
 * werden"). `payload` (der vollständige, ausschließlich lesend erfasste Rohstand) ist bewusst
 * NICHT Teil der Listen-/Vergleichsantwort (kann groß sein, enthält u. a. den Systemprompt) -
 * nur `GET /api/admin/versions/:id` liefert ihn vollständig, siehe `routes/admin/versions.ts`.
 */

export const CONFIG_VERSION_KINDS = ["agent_prompt", "workflow"] as const;
export type ConfigVersionKind = (typeof CONFIG_VERSION_KINDS)[number];
export const ConfigVersionKindSchema = z.enum(CONFIG_VERSION_KINDS);

export const ConfigVersionCaptureRequestSchema = z.object({
  kind: ConfigVersionKindSchema,
  externalId: z.string().trim().min(1),
  note: z.string().trim().max(500).optional(),
});
export type ConfigVersionCaptureRequest = z.infer<typeof ConfigVersionCaptureRequestSchema>;

export const ConfigVersionCaptureResponseSchema = z.object({ ok: z.literal(true), id: z.string(), versionLabel: z.string() });
export type ConfigVersionCaptureResponse = z.infer<typeof ConfigVersionCaptureResponseSchema>;

export const ConfigVersionSchema = z.object({
  id: z.string(),
  kind: ConfigVersionKindSchema,
  externalId: z.string(),
  versionLabel: z.string(),
  capturedAt: z.string(),
  note: z.string().nullable(),
  capturedByRole: AdminRoleSchema.nullable(),
});
export type ConfigVersion = z.infer<typeof ConfigVersionSchema>;

export const ConfigVersionDetailSchema = ConfigVersionSchema.extend({ payload: z.unknown() });
export type ConfigVersionDetail = z.infer<typeof ConfigVersionDetailSchema>;

export const ConfigVersionListResponseSchema = z.object({ items: z.array(ConfigVersionSchema) });
export type ConfigVersionListResponse = z.infer<typeof ConfigVersionListResponseSchema>;

export const ConfigVersionDiffEntrySchema = z.object({ path: z.string(), before: z.unknown(), after: z.unknown() });
export type ConfigVersionDiffEntry = z.infer<typeof ConfigVersionDiffEntrySchema>;

export const ConfigVersionDiffResponseSchema = z.object({
  from: ConfigVersionSchema,
  to: ConfigVersionSchema,
  diff: z.array(ConfigVersionDiffEntrySchema),
});
export type ConfigVersionDiffResponse = z.infer<typeof ConfigVersionDiffResponseSchema>;

export const ConfigVersionRestoreRequestSchema = z.object({ reason: z.string().trim().min(5) });
export type ConfigVersionRestoreRequest = z.infer<typeof ConfigVersionRestoreRequestSchema>;

export const ConfigVersionRestoreResponseSchema = z.object({
  ok: z.literal(true),
  preRestoreVersionId: z.string(),
  restoredFromVersionId: z.string(),
});
export type ConfigVersionRestoreResponse = z.infer<typeof ConfigVersionRestoreResponseSchema>;
