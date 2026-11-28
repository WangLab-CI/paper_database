-- Access log: run after mock_supabase_auth.sql + schema.sql (+ test_rls.sql or on its own).
\set ON_ERROR_STOP on
reset role;
insert into public.allowlist(email, role) values ('pi@lab.org','admin'), ('stu@lab.org','member')
  on conflict (email) do update set role = excluded.role;
insert into auth.users(id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','PI@lab.org','{"full_name":"The PI"}'),
 ('00000000-0000-0000-0000-00000000000b','stu@lab.org','{"name":"Student"}'),
 ('00000000-0000-0000-0000-00000000000c','random@gmail.com','{}')
  on conflict (id) do nothing;
update public.profiles set role = 'pending' where email = 'random@gmail.com';
insert into auth.audit_log_entries(payload, ip_address, created_at) values
  ('{"actor_id":"00000000-0000-0000-0000-00000000000b","actor_username":"stu@lab.org","action":"login","traits":{"provider":"email"}}', '198.51.100.7', now() - interval '1 hour'),
  ('{"actor_id":"00000000-0000-0000-0000-00000000000b","action":"logout"}', '198.51.100.7', now() - interval '40 days');
insert into auth.sessions(user_id, refreshed_at, user_agent, ip) values
  ('00000000-0000-0000-0000-00000000000b', now(), 'Mozilla/5.0 (Macintosh)', '198.51.100.7');
-- an entry older than the 12-month retention period
insert into public.access_log(event) values ('visit');
update public.access_log set created_at = now() - interval '13 months';

set role authenticated;

-- ---- student signs in from behind a proxy; tries to fake fields
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',false);
select set_config('request.headers','{"x-forwarded-for":"203.0.113.5, 10.0.0.1","cf-ipcountry":"gb","user-agent":"Mozilla/5.0 (Windows NT 10.0) Chrome/130"}',false);
insert into access_log(event, site, ip, country, user_id, email, role, created_at, geo)
  values ('sign_in', 'portal', '1.2.3.4', 'FR', '00000000-0000-0000-0000-00000000000a', 'pi@lab.org', 'admin', '2000-01-01', '{"city":"Paris"}');
insert into access_log(event, site) values ('visit', 'todo');
do $$ begin
  assert (select count(*) from access_log) = 0, 'member cannot read the log';
  begin perform * from public.admin_auth_audit(); assert false, 'member cannot read auth audit';
  exception when insufficient_privilege then null; end;
  begin perform * from public.admin_auth_sessions(); assert false, 'member cannot read sessions';
  exception when insufficient_privilege then null; end;
  begin insert into access_log(event) values ('hack'); assert false, 'unknown event rejected';
  exception when check_violation then null; end;
end $$;

-- ---- a stranger (not on the allowlist) is logged too
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',false);
select set_config('request.headers','{"x-real-ip":"192.0.2.99"}',false);
insert into access_log(event) values ('sign_in');

-- ---- admin reads everything; can add a location but not alter or delete entries
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}',false);
do $$ declare r record; begin
  assert (select count(*) from access_log) = 3, 'admin sees 3 entries (13-month-old one pruned)';
  select * into r from access_log where event = 'sign_in' and email = 'stu@lab.org';
  assert r.user_id = '00000000-0000-0000-0000-00000000000b', 'user_id from the session, not the client';
  assert r.role = 'member', 'role stamped';
  assert r.ip = '203.0.113.5', 'first x-forwarded-for address';
  assert r.country = 'GB', 'country from header, upper-cased';
  assert r.user_agent like '%Chrome/130', 'user agent from header';
  assert r.created_at > now() - interval '1 minute', 'time set by the server';
  assert r.geo is null, 'client cannot set location';
  assert (select role from access_log where email = 'random@gmail.com') = 'pending', 'stranger logged as pending';
  assert (select ip from access_log where email = 'random@gmail.com') = '192.0.2.99', 'x-real-ip used';
  assert (select count(*) from public.admin_auth_audit()) = 1, 'audit: 30-day window';
  assert (select action from public.admin_auth_audit()) = 'login', 'audit action';
  assert (select provider from public.admin_auth_audit()) = 'email', 'audit provider';
  assert (select count(*) from public.admin_auth_audit(now() - interval '60 days')) = 2, 'audit: longer window';
  assert (select ip from public.admin_auth_sessions()) = '198.51.100.7', 'session ip';
  update access_log set geo = '{"city":"Cambridge"}' where email = 'stu@lab.org';
  assert (select count(*) from access_log where geo->>'city' = 'Cambridge') = 2, 'admin can store location';
  begin update access_log set ip = '0.0.0.0'; assert false, 'ip cannot be edited';
  exception when insufficient_privilege then null; end;
  begin delete from access_log; assert false, 'entries cannot be deleted';
  exception when insufficient_privilege then null; end;
end $$;

-- ---- anon cannot write or read
reset role; set role anon;
do $$ begin
  begin insert into public.access_log(event) values ('visit'); assert false, 'anon insert should fail';
  exception when insufficient_privilege then null; end;
  begin perform * from public.admin_auth_audit(); assert false, 'anon audit should fail';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.headers', '', false);
\echo ALL ACCESS-LOG TESTS PASSED
