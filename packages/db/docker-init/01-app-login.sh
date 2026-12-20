#!/bin/sh
# Runs once, when the Docker volume is first created. Creates the login the API uses.
# The password comes from the environment; it is never written into a migration.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
create role navigator_app login password '${APP_DB_PASSWORD}';
SQL
