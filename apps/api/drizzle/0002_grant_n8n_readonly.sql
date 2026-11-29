-- Leserecht für n8n (Rolle simeas_n8n, siehe deploy/docker/postgres-init/01-databases.sh)
-- auf den Demo-Bestand dieser Datenbank (Auftrag E4-01 §6). Diese Migration läuft
-- identisch gegen simeas_test und simeas (dasselbe Postgres-Cluster, cluster-weite
-- Rolle). GRANT CONNECT zielt bewusst auf current_database() statt eines fest
-- codierten Namens: die Migration läuft jeweils als Eigentümer der aktuellen
-- Datenbank (simeas_app_test bzw. simeas_app) und bräuchte für einen hart codierten
-- Fremdnamen (z. B. "simeas_test" von einer prod-Verbindung aus) Rechte, die dieser
-- Rolle dort fehlen - das würde den Dienststart in der jeweils anderen Umgebung
-- mit "insufficient_privilege" abbrechen.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO simeas_n8n', current_database());
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO simeas_n8n;
--> statement-breakpoint
GRANT SELECT ON TABLE demo_products, demo_stock TO simeas_n8n;
