-- Run after mock_supabase_auth.sql + schema.sql. Any failed assertion raises.
\set ON_ERROR_STOP on
insert into public.allowlist(email, role) values ('pi@lab.org','admin'), ('stu@lab.org','member');
insert into auth.users(id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','PI@lab.org','{"full_name":"The PI"}'),
 ('00000000-0000-0000-0000-00000000000b','stu@lab.org','{"name":"Student"}'),
 ('00000000-0000-0000-0000-00000000000c','random@gmail.com','{}');

do $$ begin
  assert (select role from profiles where email='pi@lab.org')='admin', 'pi admin';
  assert (select role from profiles where email='random@gmail.com')='pending', 'stranger pending';
end $$;

-- ---- outsider (pending) sees nothing, cannot write
set role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}',false);
do $$ begin
  assert (select count(*) from profiles)=1, 'pending sees only own profile';
  begin insert into papers(title) values ('x'); assert false, 'pending insert should fail';
  exception when insufficient_privilege then null; end;
  begin update profiles set role='admin' where id=auth.uid(); assert false, 'self-escalation should fail';
  exception when raise_exception then null; end;
end $$;

-- ---- member
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',false);
insert into papers(title, doi, tags) values ('Paper A','10.1/abc','{tp53,crispr}');
insert into projects(title, hypothesis) values ('Idea 1','H0');
update projects set hypothesis='H1', last_change_note='refined' where title='Idea 1';
update projects set last_change_note='noop' where title='Idea 1';   -- no content change
insert into project_papers(project_id,paper_id,relation)
  select p.id, x.id, 'supports' from projects p, papers x;
insert into paper_notes(paper_id, body, rating) select id,'nice',4 from papers;
insert into project_updates(project_id, body) select id,'pilot worked' from projects;
do $$ begin
  assert (select version from projects where title='Idea 1')=2, 'version bumped once';
  assert (select count(*) from project_versions)=2, 'two snapshots';
  update project_papers set direct = true;
  assert (select bool_and(direct) from project_papers), 'direct flag settable by member';
  assert (select change_note from project_versions where version=2)='refined', 'note kept';
  assert (select snapshot->>'hypothesis' from project_versions where version=1)='H0', 'v1 snapshot';
  assert (select count(*) from profiles)=3, 'member sees all profiles';
  assert (select count(*) from allowlist)=0, 'member cannot read allowlist';
  begin insert into project_versions(project_id,version,snapshot) select id,99,'{}' from projects;
    assert false, 'direct version insert blocked';
  exception when insufficient_privilege then null; end;
  assert (select n_papers from tag_counts where tag='tp53')=1, 'tag counts';
  insert into papers(title) values ('Paper B');
  insert into paper_links(source_id,target_id,kind,score)
    select a.id, b.id, 'cites', 1 from papers a, papers b where a.title='Paper A' and b.title='Paper B';
  assert (select count(*) from paper_links)=1, 'member can add paper link';
  insert into products(name, aliases) values ('Visium HD', '{"Visium High Definition"}');
  insert into product_events(product_id, kind, title, external_id) select id, 'paper', 'A paper', 'epmc:MED:1' from products;
  begin insert into product_events(product_id, kind, title, external_id) select id, 'paper', 'Dup', 'epmc:MED:1' from products;
    assert false, 'duplicate event blocked';
  exception when unique_violation then null; end;
  insert into product_projects(product_id, project_id) select pr.id, pj.id from products pr, projects pj;
  assert (select count(*) from product_projects)=1, 'product linked to project';
  insert into fields(name, keywords) values ('Telomere maintenance', 'telomere, "alternative lengthening"');
  insert into field_items(field_id, kind, text) select id, 'question', 'How is ALT initiated?' from fields;
  update field_items set status = 'partly_answered';
  assert (select status from field_items)='partly_answered', 'members curate field items';
  insert into glossary(field_id, term, definition, source) select id, 'ecDNA', 'Extrachromosomal DNA', 'abbreviation' from fields;
  insert into glossary(term, definition) values ('ecDNA', 'lab-wide entry may repeat a field term');
  begin insert into glossary(field_id, term) select id, 'ECDNA' from fields; assert false, 'duplicate term in a field (any case) blocked';
  exception when unique_violation then null; end;
  begin insert into digests(window_start, window_end, title) values ('2026-12-10','2026-12-16','x');
    assert false, 'members cannot write the digest';
  exception when insufficient_privilege then null; end;
  begin insert into paper_links(source_id,target_id,kind) select id,id,'manual' from papers limit 1;
    assert false, 'self link blocked';
  exception when check_violation then null; end;
end $$;

-- ---- admin: notes of others are read-only; allowlist manageable
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}',false);
update paper_notes set body='hacked';
do $$ begin
  assert (select body from paper_notes limit 1)='nice', 'cannot edit others notes';
end $$;
insert into allowlist(email,role) values ('random@gmail.com','member');
do $$ begin
  assert (select role from profiles where email='random@gmail.com')='member', 'allowlist promotes existing user';
end $$;
delete from allowlist where email='random@gmail.com';
do $$ begin
  assert (select role from profiles where email='random@gmail.com')='pending', 'removal demotes';
end $$;

-- ---- tag decisions: members read, only admins write
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}',false);
set role authenticated;
insert into tag_decisions(kind, value) values ('keep', 'pregnancy'), ('separate', 'cart | car-t');
reset role;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',false);
set role authenticated;
do $$ begin
  assert (select count(*) from tag_decisions) = 2, 'member reads tag decisions';
  begin insert into tag_decisions(kind, value) values ('keep', 'x'); assert false, 'member must not write tag decisions';
  exception when insufficient_privilege then null; end;
  delete from tag_decisions;
  assert (select count(*) from tag_decisions) = 2, 'member must not delete tag decisions';
end $$;
reset role;

-- ---- saved OpenAlex answers and background trend jobs
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}',false);
set role authenticated;
insert into oa_cache(key, url, body, expires_at) values ('k1', 'https://api.openalex.org/works?x', '{"meta":{"count":1}}', now() + interval '7 days');
update oa_cache set body = '{"meta":{"count":2}}' where key = 'k1';
insert into trend_jobs(q, year_from, year_to) values ('ecDNA', 2012, 2026);
do $$ begin
  assert (select count(*) from oa_cache) = 1, 'member reads saved answers';
  assert (select requested_by from trend_jobs where q = 'ecDNA') = '00000000-0000-0000-0000-00000000000b', 'job requested as self';
  begin insert into trend_jobs(q, year_from, year_to, status) values ('x', 2000, 2001, 'done'); assert false, 'member must not insert a finished job';
  exception when insufficient_privilege then null; end;
  begin insert into trend_jobs(q, year_from, year_to, requested_by) values ('x', 2000, 2001, '00000000-0000-0000-0000-00000000000a'); assert false, 'member must not queue as someone else';
  exception when insufficient_privilege then null; end;
  update trend_jobs set status = 'done';
  assert (select status from trend_jobs where q = 'ecDNA') = 'queued', 'member must not change job status';
  delete from oa_cache;
  assert (select count(*) from oa_cache) = 1, 'member must not clear saved answers';
end $$;
reset role;
set role service_role;
update trend_jobs set status = 'running', started_at = now() where q = 'ecDNA';
insert into oa_cache(key, url, body, expires_at) values ('k2', 'https://api.openalex.org/works?y', '{}', now()) on conflict (key) do update set body = excluded.body;
reset role;
set role anon;
do $$ begin
  begin perform 1 from oa_cache; assert false, 'anon oa_cache read should fail';
  exception when insufficient_privilege then null; end;
  begin perform 1 from trend_jobs; assert false, 'anon trend_jobs read should fail';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ---- anon sees nothing
reset role; set role anon;
do $$ begin
  begin perform 1 from digest_items; assert false, 'anon digest read should fail';
  exception when insufficient_privilege then null; end;
  begin perform 1 from fields; assert false, 'anon fields read should fail';
  exception when insufficient_privilege then null; end;
  begin perform 1 from products; assert false, 'anon products read should fail';
  exception when insufficient_privilege then null; end;
  begin perform 1 from paper_links; assert false, 'anon links read should fail';
  exception when insufficient_privilege then null; end;
  begin perform 1 from papers; assert false, 'anon read should fail';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- the jobs' secret key (service_role) can write the digest and products
set role service_role;
insert into digests(window_start, window_end, title) values ('2026-12-10','2026-12-16','job write');
insert into digest_items(digest_id, rank, external_id, title) select id, 1, 'x', 't' from digests where title = 'job write';
update products set page_hash = 'h';
reset role;
\echo ALL RLS TESTS PASSED
