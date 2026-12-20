#!/bin/bash
# Verifies supabase/schema.sql against a throwaway local PostgreSQL cluster with a
# Supabase-style auth stub (auth.users + auth.uid() reading request.jwt.claim.sub).
#
# Usage: bash supabase/rls_test.sh
# Needs initdb / pg_ctl / psql (PostgreSQL 14+). Set PGBIN=/path/to/postgres/bin if not on PATH.
# Nothing outside a temp directory is touched; the cluster is removed on exit.
set -u
if [ -z "${PGBIN:-}" ]; then
  if command -v initdb >/dev/null 2>&1; then PGBIN="$(dirname "$(command -v initdb)")"
  elif [ -d /opt/homebrew/opt/postgresql@16/bin ]; then PGBIN=/opt/homebrew/opt/postgresql@16/bin
  elif [ -d /usr/lib/postgresql/16/bin ]; then PGBIN=/usr/lib/postgresql/16/bin
  else echo "PostgreSQL binaries not found; set PGBIN=..."; exit 2; fi
fi
export LC_ALL=C LANG=C
PORT="${PGPORT:-55432}"
TMP="$(mktemp -d /tmp/fitbeast-pg.XXXXXX)" || exit 1
SCHEMA="$(cd "$(dirname "$0")" && pwd)/schema.sql"
cleanup() { "$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1; rm -rf "$TMP"; }
trap cleanup EXIT

"$PGBIN/initdb" -D "$TMP/data" -U postgres --auth=trust -E UTF8 --locale=C >/dev/null 2>&1 || { echo "initdb failed"; exit 1; }
"$PGBIN/pg_ctl" -D "$TMP/data" -l "$TMP/pg.log" -o "-p $PORT -k $TMP -c listen_addresses=''" start >/dev/null || { cat "$TMP/pg.log"; exit 1; }

PSQL="$PGBIN/psql -h $TMP -p $PORT -U postgres -tA -q -v ON_ERROR_STOP=1"
PASS=0; FAIL=0
check() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "PASS  $1"; else FAIL=$((FAIL+1)); echo "FAIL  $1  expected=[$2] actual=[$3]"; fi; }
as_user() { $PSQL -c "begin; set local role authenticated; set local \"request.jwt.claim.sub\" = '$1'; $2 commit;"; }

# --- Supabase-like environment stub ---
$PSQL <<'SQL'
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
SQL

# --- apply schema twice (idempotency) ---
$PSQL -f "$SCHEMA" > /dev/null 2>&1; check "schema applies (run 1)" "0" "$?"
$PSQL -f "$SCHEMA" > /dev/null 2>&1; check "schema re-runs without error (idempotent)" "0" "$?"

# --- RLS enabled on every table ---
RLS=$($PSQL -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('profiles','health_imports','daily_metrics','reports') and c.relrowsecurity")
check "RLS enabled on all 4 tables" "4" "$RLS"
POL=$($PSQL -c "select count(*) from pg_policies where schemaname='public' and tablename in ('profiles','health_imports','daily_metrics','reports')")
check "RLS policies created (6)" "6" "$POL"
GRANTS=$($PSQL -c "select count(*) from information_schema.role_table_grants where table_schema='public' and grantee='anon' and table_name in ('profiles','health_imports','daily_metrics','reports')")
check "anon has no table grants" "0" "$GRANTS"

# --- users + signup trigger ---
A=11111111-1111-1111-1111-111111111111
B=22222222-2222-2222-2222-222222222222
$PSQL -c "insert into auth.users (id,email) values ('$A','a@test.dev'),('$B','b@test.dev');"
check "trigger created a profile per user" "2" "$($PSQL -c "select count(*) from public.profiles")"

# --- seed as superuser (bypasses RLS) ---
$PSQL -c "insert into public.daily_metrics (user_id, day, metrics) values ('$A','2026-01-01','{\"steps\":9000}'), ('$B','2026-01-01','{\"steps\":3000}')"
$PSQL -c "insert into public.health_imports (user_id, source_file, record_count) values ('$A','a.xml',10), ('$B','b.xml',20)"
$PSQL -c "insert into public.reports (user_id, score, payload) values ('$A', 80, '{}'), ('$B', 40, '{}')"

# --- owner reads ---
check "user A sees only own daily_metrics row" "1" "$(as_user "$A" "select count(*) from public.daily_metrics;")"
check "user A cannot select user B rows" "0" "$(as_user "$A" "select count(*) from public.daily_metrics where user_id='$B';")"
check "user A sees only own imports" "1" "$(as_user "$A" "select count(*) from public.health_imports;")"
check "user A sees only own reports" "1" "$(as_user "$A" "select count(*) from public.reports;")"
check "user B sees own report score" "40" "$(as_user "$B" "select score from public.reports;")"

# --- own writes ---
check "user A can insert own day" "2026-01-02" "$(as_user "$A" "insert into public.daily_metrics (user_id, day, metrics) values ('$A','2026-01-02','{\"steps\":10000}') returning day;")"
check "user A upsert replaces same day" "11000" "$(as_user "$A" "insert into public.daily_metrics (user_id, day, metrics) values ('$A','2026-01-02','{\"steps\":11000}') on conflict (user_id, day) do update set metrics = excluded.metrics returning metrics->>'steps';")"
check "user A cannot update user B rows" "" "$(as_user "$A" "update public.daily_metrics set metrics='{}' where user_id='$B' returning 1;")"
check "user A cannot delete user B rows" "" "$(as_user "$A" "delete from public.daily_metrics where user_id='$B' returning 1;")"
check "user A can delete own row" "1" "$(as_user "$A" "delete from public.daily_metrics where day='2026-01-02' returning 1;")"
check "user A can upsert own profile" "178" "$(as_user "$A" "insert into public.profiles (id) values ('$A') on conflict (id) do update set height_cm=178 returning height_cm;")"
check "user A can update own profile" "170" "$(as_user "$A" "update public.profiles set height_cm=170 where id='$A' returning height_cm;")"

# --- cross-user inserts refused by RLS ---
OUT=$(as_user "$A" "insert into public.daily_metrics (user_id, day, metrics) values ('$B','2026-02-01','{}');" 2>&1); rc=$?
check "cross-user insert rejected" "1" "$([ $rc -ne 0 ] && echo 1 || echo 0)"
echo "$OUT" | grep -q "row-level security" && check "cross-user insert error mentions RLS" "1" "1" || check "cross-user insert error mentions RLS" "1" "0"
as_user "$A" "insert into public.health_imports (user_id, source_file) values ('$B','x.xml');" >/dev/null 2>&1
check "cross-user import insert rejected" "1" "$([ $? -ne 0 ] && echo 1 || echo 0)"
as_user "$A" "insert into public.reports (user_id, score, payload) values ('$B', 99, '{}');" >/dev/null 2>&1
check "cross-user report insert rejected" "1" "$([ $? -ne 0 ] && echo 1 || echo 0)"
check "user A cannot update user B profile" "" "$(as_user "$A" "update public.profiles set height_cm=1 where id='$B' returning 1;" 2>/dev/null)"

# --- no / anonymous identity ---
check "authenticated without JWT subject sees 0 rows" "0" "$($PSQL -c "begin; set local role authenticated; select count(*) from public.daily_metrics; commit;")"
$PSQL -c "begin; set local role anon; select count(*) from public.daily_metrics; commit;" >/dev/null 2>&1
check "anon select denied" "1" "$([ $? -ne 0 ] && echo 1 || echo 0)"
$PSQL -c "begin; set local role anon; insert into public.daily_metrics (user_id, day, metrics) values ('$A','2026-03-01','{}'); commit;" >/dev/null 2>&1
check "anon insert denied" "1" "$([ $? -ne 0 ] && echo 1 || echo 0)"

# --- trigger still works after policies are live ---
$PSQL -c "insert into auth.users (id,email) values ('33333333-3333-3333-3333-333333333333','c@test.dev');"
check "trigger creates profile for new signup" "1" "$($PSQL -c "select count(*) from public.profiles where id='33333333-3333-3333-3333-333333333333'")"
check "user B row intact after all attempts" "1" "$($PSQL -c "select count(*) from public.daily_metrics where user_id='$B'")"

# --- self-service account deletion (RPC) ---
as_user "$A" "select public.delete_my_account();" >/dev/null 2>&1
check "user A deleted own account (auth user gone)" "0" "$($PSQL -c "select count(*) from auth.users where id='$A'")"
check "user A profile cascaded away" "0" "$($PSQL -c "select count(*) from public.profiles where id='$A'")"
check "user A daily data cascaded" "0" "$($PSQL -c "select count(*) from public.daily_metrics where user_id='$A'")"
check "user B still exists after A deleted account" "1" "$($PSQL -c "select count(*) from auth.users where id='$B'")"
$PSQL -c "begin; set local role anon; select public.delete_my_account(); commit;" >/dev/null 2>&1
check "anon cannot call delete_my_account" "1" "$([ $? -ne 0 ] && echo 1 || echo 0)"

echo
echo "RESULT: $PASS passed, $FAIL failed"
[ $FAIL -eq 0 ]
