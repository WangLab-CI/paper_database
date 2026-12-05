-- Run after mock_supabase_auth.sql + schema.sql + test_rls.sql (which creates the users). Any failed assertion raises.
\set ON_ERROR_STOP on
set role authenticated;
-- ---- member (stu)
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',false);
insert into conferences(name, start_date, end_date, topics, external_id) values ('RNA 2027', '2027-06-08', '2027-06-13', '{rna}', 'seed:rna:2027');
insert into conferences(name, origin, review, external_id) values ('Found meeting', 'discovered', 'suggested', 'found:x.org/m');
do $$ begin
  begin insert into conferences(name, external_id) values ('Again', 'seed:rna:2027'); assert false, 'duplicate external_id blocked';
  exception when unique_violation then null; end;
  begin insert into conferences(name, start_date, end_date) values ('Bad', '2027-06-08', '2027-06-01'); assert false, 'end before start blocked';
  exception when check_violation then null; end;
  begin insert into conferences(name, region) values ('Bad', 'Mars'); assert false, 'unknown region blocked';
  exception when check_violation then null; end;
  insert into conference_plans(conference_id, status) select id, 'attending' from conferences where name = 'RNA 2027';
  assert (select user_id from conference_plans) = '00000000-0000-0000-0000-00000000000b', 'plan defaults to me';
  begin insert into conference_plans(conference_id, user_id, status) select id, '00000000-0000-0000-0000-00000000000a', 'attending' from conferences where name = 'RNA 2027';
    assert false, 'cannot set someone else''s plan';
  exception when insufficient_privilege then null; end;
  insert into conference_updates(conference_id, kind, title, external_id) select id, 'note', 'Note', 'note:1' from conferences where name = 'RNA 2027';
  insert into conference_sources(name, url) values ('My source', 'https://example.org/events');
  assert (select count(*) from conference_sources) >= 11, 'default sources + mine';
  insert into portal_settings(key, value) values ('conference_keywords', '{"rna":["rna"]}');
  update portal_settings set value = '{"rna":["rna","splicing"]}' where key = 'conference_keywords';
end $$;

-- ---- admin
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}',false);
insert into conferences(name, external_id) values ('Admin meeting', 'manual:admin');
update conference_plans set status = 'not_going';   -- RLS: not the admin's plan → no rows touched
do $$ begin
  assert (select status from conference_plans) = 'attending', 'others'' plans are read-only';
  assert (select count(*) from conference_plans) = 1, 'plans visible to all members';
end $$;

-- ---- member again: deletes
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',false);
delete from conferences where name = 'Admin meeting';
delete from conferences where name = 'Found meeting';
delete from conference_sources where url = 'https://www.embl.org/events/';
do $$ begin
  assert (select count(*) from conferences where name = 'Admin meeting') = 1, 'member cannot delete another member''s manual entry';
  assert (select count(*) from conferences where name = 'Found meeting') = 0, 'automatic entries can be deleted by any member';
  assert (select count(*) from conference_sources where url = 'https://www.embl.org/events/') = 1, 'default sources only removed by admins';
end $$;

-- ---- outsider (pending) sees nothing
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',false);
do $$ begin
  assert (select count(*) from conferences) = 0, 'pending cannot read conferences';
  assert (select count(*) from conference_sources) = 0, 'pending cannot read sources';
  begin insert into conferences(name) values ('x'); assert false, 'pending insert should fail';
  exception when insufficient_privilege then null; end;
end $$;
reset role; set role anon;
do $$ begin
  begin perform 1 from conferences; assert false, 'anon read should fail';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
\echo ALL CONFERENCE TESTS PASSED
