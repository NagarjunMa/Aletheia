#!/usr/bin/env bash
# Copies the production database structure into the development Supabase
# project. Structure only: tables, functions, policies, triggers, storage
# buckets and the migration history. No user rows are read or copied.
#
# Usage:
#   PROD_DB_URL=... DEV_DB_URL=... scripts/copy-schema-to-dev.sh
#
# Both are Postgres connection strings from the Supabase dashboard
# (Connect → Session pooler). Keep them in an untracked file such as
# .env.dev-setup; never commit them. See docs/operations/development-environment.md.
set -euo pipefail

PROD_REF="gzmkloodyhngejchomqj"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"

: "${PROD_DB_URL:?Set PROD_DB_URL to the production connection string}"
: "${DEV_DB_URL:?Set DEV_DB_URL to the development connection string}"

# The development target must never be production.
if [[ "$DEV_DB_URL" == *"$PROD_REF"* ]]; then
  echo "DEV_DB_URL points at the production project. Stopping." >&2
  exit 1
fi
if [[ "$PROD_DB_URL" != *"$PROD_REF"* ]]; then
  echo "PROD_DB_URL is not the production project ($PROD_REF). Stopping." >&2
  exit 1
fi
for tool in pg_dump psql; do
  if [[ ! -x "$PG_BIN/$tool" ]]; then
    echo "$PG_BIN/$tool not found. Install PostgreSQL 17 or set PG_BIN." >&2
    exit 1
  fi
done

prod() { "$PG_BIN/psql" "$PROD_DB_URL" -v ON_ERROR_STOP=1 -X -q -At "$@"; }
dev() { "$PG_BIN/psql" "$DEV_DB_URL" -v ON_ERROR_STOP=1 -X -q "$@"; }

# Refuse to write over a development database that already has tables.
existing=$(dev -At -c "select count(*) from pg_tables where schemaname = 'public'")
if [[ "$existing" != "0" && "${1:-}" != "--force" ]]; then
  echo "The development database already has $existing public tables." >&2
  echo "Reset it in the dashboard first, or pass --force to apply anyway." >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

echo "Reading the production structure (no rows)..."
# Structure of the app's own schema, with grants and row-level security.
"$PG_BIN/pg_dump" "$PROD_DB_URL" --schema-only --schema=public --no-owner \
  --no-publications --no-subscriptions |
  # Default privileges of Supabase's own admin role cannot be set by the project
  # owner, and a new project already has them.
  grep -v -E '^(CREATE SCHEMA public;|COMMENT ON SCHEMA public |ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin )' \
    >"$work/public.sql"

# Policies and triggers the app adds to Supabase's own storage and auth tables.
prod -c "
  select format(
    'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;',
    policyname, schemaname, tablename, permissive, cmd,
    array_to_string(roles, ', '),
    case when qual is not null then ' USING (' || qual || ')' else '' end,
    case when with_check is not null
      then ' WITH CHECK (' || with_check || ')' else '' end)
  from pg_policies where schemaname = 'storage' order by policyname" \
  >"$work/storage.sql"
prod -c "
  select pg_get_triggerdef(t.oid) || ';'
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_proc p on p.oid = t.tgfoid
  join pg_namespace pn on pn.oid = p.pronamespace
  where not t.tgisinternal and n.nspname in ('auth', 'storage')
    and pn.nspname = 'public'
  order by t.tgname" >"$work/triggers.sql"

# Bucket settings are configuration, not user files.
prod -c "
  select format(
    'INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES (%L, %L, %L, %L, %L) ON CONFLICT (id) DO NOTHING;',
    id, name, public, file_size_limit, allowed_mime_types)
  from storage.buckets order by id" >"$work/buckets.sql"

# The applied-migration list, so later migrations line up with production.
"$PG_BIN/pg_dump" "$PROD_DB_URL" --schema=supabase_migrations --no-owner \
  --inserts >"$work/migrations.sql"

echo "Applying to the development database..."
{
  echo "BEGIN;"
  echo "CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;"
  cat "$work/public.sql"
  # pg_dump clears the search path; the policy and trigger text read above
  # names public objects without their schema.
  echo "SET search_path TO public, extensions;"
  cat "$work/buckets.sql" "$work/storage.sql" "$work/triggers.sql"
  echo "COMMIT;"
} | dev -f -
# Separate, because a fresh project may already hold this schema.
dev -c "DROP SCHEMA IF EXISTS supabase_migrations CASCADE" >/dev/null
dev -f "$work/migrations.sql" >/dev/null

report() {
  "$PG_BIN/psql" "$1" -X -q -At -c "
    select 'tables=' || (select count(*) from pg_tables where schemaname = 'public')
      || ' functions=' || (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public')
      || ' policies=' || (select count(*) from pg_policies where schemaname in ('public', 'storage'))
      || ' buckets=' || (select count(*) from storage.buckets)
      || ' migrations=' || (select count(*) from supabase_migrations.schema_migrations)"
}
prod_counts=$(report "$PROD_DB_URL")
dev_counts=$(report "$DEV_DB_URL")
echo "production:  $prod_counts"
echo "development: $dev_counts"
if [[ "$prod_counts" != "$dev_counts" ]]; then
  echo "The counts differ. Review before using the development database." >&2
  exit 1
fi
echo "Done. The development structure matches production."
