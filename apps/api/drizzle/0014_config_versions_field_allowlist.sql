-- Auftrag E7-07 §2 (Befund E7-06 §4): config_versions.payload enthielt für kind="agent_prompt"
-- den vollständigen ElevenLabs-Antwortkörper inkl. Konto-/Workspace-Metadaten (access_info -
-- u. a. die private E-Mail-Adresse des Workspace-Erstellers -, access_permissions,
-- phone_numbers, whatsapp_accounts) und für kind="workflow" u. a. n8n's "shared"-Feld (bei
-- persönlichen Projekten enthält project.name die E-Mail-Adresse des Workflow-Besitzers, live
-- gegen simeas_test bestätigt). Diese Migration schneidet ausschließlich bereits gespeicherte
-- Zeilen auf dieselbe Positivliste zurück wie die neue Erfassung (apps/api/src/lib/admin/
-- versions.ts, AGENT_PROMPT_ALLOWED_FIELDS/WORKFLOW_ALLOWED_FIELDS) - Zeilen bleiben erhalten,
-- nur payload wird verkleinert. jsonb_each + jsonb_object_agg statt jsonb_build_object, damit
-- ein in einer Zeile fehlendes erlaubtes Feld nicht als "null" ins Ergebnis eingefügt wird
-- (Positivliste: nur tatsächlich vorhandene erlaubte Felder werden übernommen). COALESCE auf
-- '{}'::jsonb deckt den (in der Praxis nicht erwarteten) Fall ab, dass keines der erlaubten
-- Felder vorhanden ist - payload ist NOT NULL, ein leeres Objekt statt NULL verletzt die
-- Spalte nicht.
UPDATE "config_versions"
SET "payload" = COALESCE(
  (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each("payload") AS e WHERE e.key = ANY (ARRAY['name', 'conversation_config', 'platform_settings'])),
  '{}'::jsonb
)
WHERE "kind" = 'agent_prompt';
--> statement-breakpoint
UPDATE "config_versions"
SET "payload" = COALESCE(
  (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each("payload") AS e WHERE e.key = ANY (ARRAY['name', 'nodes', 'connections', 'settings'])),
  '{}'::jsonb
)
WHERE "kind" = 'workflow';
