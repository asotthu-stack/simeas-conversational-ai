import { and, eq, sql } from "drizzle-orm";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { type AdminRole, type ConfigVersionKind, configVersions } from "../../db/schema.js";
import { fetchAgentFullConfig, updateAgentFullConfig } from "../elevenlabs.js";
import { getWorkflow, updateWorkflow } from "../n8n.js";

/**
 * Positivliste für `kind="agent_prompt"` (Auftrag E7-07 §1, Befund E7-06 §4): `GET
 * /v1/convai/agents/:id` liefert den vollständigen ElevenLabs-Workspace-Antwortkörper inkl.
 * `access_info`/`access_permissions` (u. a. die private E-Mail-Adresse des
 * Workspace-Erstellers), `phone_numbers`/`whatsapp_accounts` - Konto-/Workspace-Metadaten ohne
 * Bezug zur eigentlichen Prompt-/Werkzeugkonfiguration. Übernommen werden nur `name` (macht die
 * Version in der Dashboard-Ansicht einem Agenten zuordenbar), `conversation_config` und
 * `platform_settings` (beide von `updateAgentFullConfig` beim Zurückschreiben verwendet). Wer
 * diese Liste erweitert, muss den Personenbezug des neuen Feldes neu bewerten (Konzept §8,
 * `Docs/Entscheidungen/2026-09-19-Etappe1-Architekturentscheidungen.md` ADR-010-Zusatz).
 */
const AGENT_PROMPT_ALLOWED_FIELDS = ["name", "conversation_config", "platform_settings"] as const;

/**
 * Positivliste für `kind="workflow"` (Auftrag E7-07 §1): `GET /api/v1/workflows/:id` liefert
 * u. a. `shared` - n8n's Freigabeliste; bei persönlichen Projekten enthält `shared[].project.name`
 * die E-Mail-Adresse des Workflow-Besitzers (live gegen `simeas_test` bestätigt, siehe Bericht
 * E7-07) - sowie `id`/`versionId`/`meta`/`tags`/... ohne Bezug zur eigentlichen
 * Workflow-Definition. Übernommen werden nur `name`, `nodes`, `connections`, `settings` - exakt
 * die Felder, die `updateWorkflow` beim Zurückschreiben verwendet. Wer diese Liste erweitert,
 * muss den Personenbezug des neuen Feldes neu bewerten (Konzept §8, ADR-010-Zusatz).
 */
const WORKFLOW_ALLOWED_FIELDS = ["name", "nodes", "connections", "settings"] as const;

/** Übernimmt aus `payload` ausschließlich vorhandene Felder aus `fields` (Positivliste, kein Ausschlussfilter). */
function pickAllowedFields(payload: unknown, fields: readonly string[]): Record<string, unknown> {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in record) {
      out[field] = record[field];
    }
  }
  return out;
}

async function fetchExternalPayload(config: Config, kind: ConfigVersionKind, externalId: string): Promise<unknown> {
  if (kind === "agent_prompt") {
    return pickAllowedFields(await fetchAgentFullConfig(config, externalId), AGENT_PROMPT_ALLOWED_FIELDS);
  }
  return pickAllowedFields(await getWorkflow(config, externalId), WORKFLOW_ALLOWED_FIELDS);
}

async function writeExternalPayload(config: Config, kind: ConfigVersionKind, externalId: string, payload: unknown): Promise<void> {
  if (kind === "agent_prompt") {
    await updateAgentFullConfig(config, externalId, payload);
  } else {
    await updateWorkflow(config, externalId, payload);
  }
}

/**
 * Fortlaufendes Versionsetikett je (`kind`,`externalId`) - `v1`, `v2`, ... (Auftrag E7-04 §5:
 * weder ElevenLabs noch n8n liefern im Antwortkörper eine für diesen Zweck geeignete stabile
 * Versionsnummer, siehe `Docs/Etappen/E7-04-Qualitaetsbereich.md`).
 */
async function nextVersionLabel(db: Db, kind: ConfigVersionKind, externalId: string): Promise<string> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(configVersions)
    .where(and(eq(configVersions.kind, kind), eq(configVersions.externalId, externalId)));
  return `v${Number(row?.count ?? 0) + 1}`;
}

export interface CaptureConfigVersionInput {
  kind: ConfigVersionKind;
  externalId: string;
  note?: string;
  actor: { adminUserId: string; role: AdminRole };
}

/**
 * Erfasst den aktuellen Stand (Auftrag E7-04 §5 "aktuellen Stand erfassen ... jeweils nur
 * lesend") - für `kind="workflow"` über die n8n-API mit dem vorhandenen `N8N_API_KEY`
 * (Auftrag E7-03b), für `kind="agent_prompt"` über die ElevenLabs-API mit
 * `ELEVENLABS_API_KEY` (bereits für Token-/Löschaufrufe im Einsatz, Auftrag E1-02/E7-03).
 */
export async function captureConfigVersion(db: Db, config: Config, input: CaptureConfigVersionInput): Promise<{ id: string; versionLabel: string }> {
  const payload = await fetchExternalPayload(config, input.kind, input.externalId);
  const versionLabel = await nextVersionLabel(db, input.kind, input.externalId);
  const [row] = await db
    .insert(configVersions)
    .values({
      kind: input.kind,
      externalId: input.externalId,
      versionLabel,
      payload,
      note: input.note ?? null,
      capturedByAdminUserId: input.actor.adminUserId,
      capturedByRole: input.actor.role,
    })
    .returning({ id: configVersions.id, versionLabel: configVersions.versionLabel });
  return row;
}

export type RestoreConfigVersionResult = { ok: true; preRestoreVersionId: string; restoredFromVersionId: string } | { ok: false; error: "not_found" };

/**
 * Rückführung (Auftrag E7-04 §5 "Vor dem Zurückschreiben: aktuellen Stand automatisch als neue
 * Version sichern"): sichert zuerst den dann aktuellen Live-Stand (derselbe Weg wie eine
 * manuelle Erfassung, damit auch dieser automatische Zwischenstand später verglichen/wieder
 * hergestellt werden kann) und schreibt DANACH den Ziel-Stand zurück. Kein automatisches
 * Veröffentlichen aufgrund einer Analyse (Konzept §8) - diese Funktion läuft ausschließlich
 * auf einen expliziten `POST /api/admin/versions/:id/restore`-Aufruf aus dem Dashboard hin,
 * nie automatisch nach Abschluss eines Analyseauftrags.
 */
export async function restoreConfigVersion(db: Db, config: Config, versionId: string, actor: { adminUserId: string; role: AdminRole }): Promise<RestoreConfigVersionResult> {
  const [target] = await db.select().from(configVersions).where(eq(configVersions.id, versionId)).limit(1);
  if (!target) {
    return { ok: false, error: "not_found" };
  }
  const kind = target.kind as ConfigVersionKind;
  const preRestore = await captureConfigVersion(db, config, {
    kind,
    externalId: target.externalId,
    note: `Automatische Sicherung vor Rückführung auf ${target.versionLabel}.`,
    actor,
  });
  await writeExternalPayload(config, kind, target.externalId, target.payload);
  return { ok: true, preRestoreVersionId: preRestore.id, restoredFromVersionId: target.id };
}

function flatten(value: unknown, prefix: string, out: Record<string, unknown>): void {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 0) {
      out[prefix || "."] = value;
      return;
    }
    for (const key of keys) {
      flatten(record[key], prefix ? `${prefix}.${key}` : key, out);
    }
    return;
  }
  out[prefix || "."] = value;
}

export interface ConfigVersionDiffEntry {
  path: string;
  before: unknown;
  after: unknown;
}

/**
 * Serverseitig berechneter Unterschied (Auftrag E7-04 §5 "Vergleich zweier Versionen").
 * Flacht beide `payload`-Objekte auf Punktpfade ab (`conversation_config.agent.prompt.prompt`,
 * `nodes`, ...) und vergleicht Blattwerte; Arrays (z. B. `nodes`/`connections`) gelten als ein
 * einziges Blatt (Wertvergleich per JSON, kein Element-für-Element-Array-Diff) - einfacher und
 * robuster als ein allgemeiner Array-Diff, zeigt aber "`nodes` hat sich geändert" statt genau
 * welcher Node, siehe Restpunkte im Bericht.
 */
export function diffConfigVersions(before: unknown, after: unknown): ConfigVersionDiffEntry[] {
  const beforeFlat: Record<string, unknown> = {};
  const afterFlat: Record<string, unknown> = {};
  flatten(before, "", beforeFlat);
  flatten(after, "", afterFlat);
  const paths = new Set([...Object.keys(beforeFlat), ...Object.keys(afterFlat)]);
  const diff: ConfigVersionDiffEntry[] = [];
  for (const path of paths) {
    const b = beforeFlat[path];
    const a = afterFlat[path];
    if (JSON.stringify(b) !== JSON.stringify(a)) {
      diff.push({ path, before: b ?? null, after: a ?? null });
    }
  }
  return diff.sort((x, y) => x.path.localeCompare(y.path));
}
