#!/usr/bin/env bash
# Run RLS role tests (local or test database).
# The test runs in one transaction and ends with rollback - the database stays clean.
#
# Usage:
#   export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"  # supabase start (local)
#   bash scripts/rls_test.sh
set -euo pipefail
cd "$(dirname "$0")/.."

: "${DATABASE_URL:?DATABASE_URL is required (local Supabase: 127.0.0.1:54322)}"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
echo "RLS tests passed."
