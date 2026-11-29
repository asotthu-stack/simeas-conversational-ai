#!/usr/bin/env bash
# Läuft nur beim allerersten Start des Containers (leeres Datenverzeichnis).
# Legt die drei SIMEAS-Datenbanken und ihre minimal berechtigten Rollen an.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<-EOSQL
  CREATE ROLE simeas_app LOGIN PASSWORD '${APP_DB_PASSWORD}';
  CREATE ROLE simeas_app_test LOGIN PASSWORD '${APP_TEST_DB_PASSWORD}';
  CREATE ROLE simeas_n8n LOGIN PASSWORD '${N8N_DB_PASSWORD}';

  CREATE DATABASE simeas OWNER simeas_app;
  CREATE DATABASE simeas_test OWNER simeas_app_test;
  CREATE DATABASE simeas_n8n OWNER simeas_n8n;

  REVOKE ALL ON DATABASE simeas FROM PUBLIC;
  REVOKE ALL ON DATABASE simeas_test FROM PUBLIC;
  REVOKE ALL ON DATABASE simeas_n8n FROM PUBLIC;
EOSQL
