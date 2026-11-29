-- Leserecht für n8n (Rolle simeas_n8n) auf die neuen Demo-Kundentabellen
-- (Auftrag E5-01, Workflow shop-customer-context). Gleiche Begründung wie
-- Migration 0002: GRANT CONNECT zielt auf current_database(), nicht auf einen
-- fest kodierten Namen, damit die Migration in simeas_test und simeas gleich
-- funktioniert.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO simeas_n8n', current_database());
END $$;
--> statement-breakpoint
GRANT SELECT ON TABLE demo_customers, demo_customer_orders TO simeas_n8n;
