-- Minimal stand-in for Supabase's auth schema + roles, for local testing only.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login password 'authpw' noinherit; end if;
end $$;
grant anon, authenticated to authenticator;
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text, raw_user_meta_data jsonb default '{}'::jsonb);
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- Supabase auth tables read by the admin access-log functions.
create table if not exists auth.audit_log_entries (
  instance_id uuid, id uuid primary key default gen_random_uuid(),
  payload json, created_at timestamptz default now(), ip_address varchar(64) not null default '');
create table if not exists auth.sessions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  refreshed_at timestamp, user_agent text, ip inet);
