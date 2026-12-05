-- =====================================================================
-- Lab Paper Portal — Supabase schema
-- Run once in Supabase Dashboard → SQL Editor (safe to re-run).
-- All tables are protected by Row Level Security: only users whose
-- email is on the allowlist (role 'member' or 'admin') can read/write.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- People & access control
-- ---------------------------------------------------------------------
create table if not exists public.allowlist (
  email       text primary key check (email = lower(email)),
  role        text not null default 'member' check (role in ('admin','member')),
  added_by    uuid,
  created_at  timestamptz not null default now()
);

create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  full_name   text,
  avatar_url  text,
  role        text not null default 'pending' check (role in ('admin','member','pending')),
  created_at  timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and role in ('admin','member'));
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and role = 'admin');
$$;

-- New sign-up → profile; role taken from allowlist, otherwise 'pending'.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, role)
  values (
    new.id,
    coalesce(lower(new.email), ''),
    coalesce(new.raw_user_meta_data->>'full_name',
             new.raw_user_meta_data->>'name',
             new.raw_user_meta_data->>'user_name'),
    new.raw_user_meta_data->>'avatar_url',
    coalesce((select a.role from public.allowlist a where a.email = lower(new.email)), 'pending')
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Allowlist changes propagate to existing profiles.
create or replace function public.sync_allowlist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update public.profiles set role = 'pending' where email = old.email;
    return old;
  end if;
  update public.profiles set role = new.role where email = new.email;
  return new;
end $$;

drop trigger if exists allowlist_sync on public.allowlist;
create trigger allowlist_sync
  after insert or update or delete on public.allowlist
  for each row execute function public.sync_allowlist();

-- Users may edit their own name/avatar but never their own role.
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null           -- SQL editor / triggers run with no JWT
     and not public.is_admin()
     and pg_trigger_depth() = 1 then      -- allow changes cascaded from allowlist trigger
    raise exception 'Only admins can change roles';
  end if;
  if new.email is distinct from old.email and auth.uid() is not null then
    raise exception 'Email cannot be changed here';
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard
  before update on public.profiles
  for each row execute function public.guard_profile_role();

-- ---------------------------------------------------------------------
-- Papers
-- ---------------------------------------------------------------------
create table if not exists public.papers (
  id          uuid primary key default gen_random_uuid(),
  doi         text unique check (doi is null or doi = lower(doi)),
  pmid        text unique,
  arxiv_id    text unique,
  title       text not null,
  authors     text,                     -- "Family, Given; Family, Given"
  journal     text,
  year        int,
  abstract    text,
  url         text,
  pdf_url     text,
  bibtex_key  text,
  entry_type  text not null default 'article',
  tags        text[] not null default '{}',
  added_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  search      tsvector generated always as (
                to_tsvector('english',
                  coalesce(title,'') || ' ' || coalesce(authors,'') || ' ' ||
                  coalesce(journal,'') || ' ' || coalesce(abstract,''))
              ) stored
);
create index if not exists papers_search_idx on public.papers using gin (search);
create index if not exists papers_tags_idx   on public.papers using gin (tags);
create index if not exists papers_created_idx on public.papers (created_at desc);

-- One note per member per paper; visible to the whole lab.
create table if not exists public.paper_notes (
  id             uuid primary key default gen_random_uuid(),
  paper_id       uuid not null references public.papers(id) on delete cascade,
  user_id        uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  body           text not null default '',
  rating         smallint check (rating between 1 and 5),
  reading_status text not null default 'to_read' check (reading_status in ('to_read','reading','read')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (paper_id, user_id)
);
create index if not exists paper_notes_paper_idx on public.paper_notes (paper_id);

-- ---------------------------------------------------------------------
-- Projects (evolving ideas) with automatic version history
-- ---------------------------------------------------------------------
create table if not exists public.projects (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  status           text not null default 'idea'
                   check (status in ('idea','exploring','pilot','active','paused','completed','archived')),
  summary          text not null default '',
  hypothesis       text not null default '',
  rationale        text not null default '',
  aims             text not null default '',
  open_questions   text not null default '',
  next_steps       text not null default '',
  tags             text[] not null default '{}',
  owner_id         uuid references public.profiles(id) on delete set null default auth.uid(),
  collaborators    uuid[] not null default '{}',
  version          int not null default 1,
  last_change_note text,
  last_edited_by   uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists projects_tags_idx on public.projects using gin (tags);

create table if not exists public.project_versions (
  id          bigserial primary key,
  project_id  uuid not null references public.projects(id) on delete cascade,
  version     int not null,
  snapshot    jsonb not null,
  change_note text,
  edited_by   uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (project_id, version)
);

create table if not exists public.project_papers (
  project_id  uuid not null references public.projects(id) on delete cascade,
  paper_id    uuid not null references public.papers(id) on delete cascade,
  relation    text not null default 'background'
              check (relation in ('background','supports','contradicts','method','dataset','inspiration')),
  note        text,
  added_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  primary key (project_id, paper_id)
);
create index if not exists project_papers_paper_idx on public.project_papers (paper_id);
-- 'Papers of direct relevance': a curated shortlist per project, shown on its Overview
alter table public.project_papers add column if not exists direct boolean not null default false;

-- Dated log entries (results, discussions, decisions) on a project.
create table if not exists public.project_updates (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  author_id   uuid references public.profiles(id) on delete set null default auth.uid(),
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists project_updates_project_idx on public.project_updates (project_id, created_at desc);

-- ---------------------------------------------------------------------
-- Paper ↔ paper links (citations, bibliographic coupling, text similarity)
-- ---------------------------------------------------------------------
alter table public.papers add column if not exists openalex_id     text;
alter table public.papers add column if not exists refs            text[];   -- OpenAlex IDs of cited works
alter table public.papers add column if not exists cited_by_count  int;
alter table public.papers add column if not exists oa_topics       text[];
alter table public.papers add column if not exists enriched_at     timestamptz;
alter table public.papers add column if not exists oa_meta         jsonb;    -- {year, topics[], authors[], related[]} from OpenAlex
create index if not exists papers_openalex_idx on public.papers (openalex_id);

create table if not exists public.paper_links (
  source_id   uuid not null references public.papers(id) on delete cascade,
  target_id   uuid not null references public.papers(id) on delete cascade,
  kind        text not null check (kind in ('cites','coupled','similar','manual')),
  score       real,          -- cites: 1; coupled: shared refs / sqrt(nA*nB); similar: TF-IDF cosine
  shared      int,           -- coupled: number of shared references
  note        text,
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  primary key (source_id, target_id, kind),
  check (source_id <> target_id)
);
create index if not exists paper_links_target_idx on public.paper_links (target_id);

-- Version bookkeeping ---------------------------------------------------
create or replace function public.project_before_update() returns trigger
language plpgsql as $$
begin
  if (new.title, new.status, new.summary, new.hypothesis, new.rationale, new.aims,
      new.open_questions, new.next_steps, new.tags, new.collaborators, new.owner_id)
     is distinct from
     (old.title, old.status, old.summary, old.hypothesis, old.rationale, old.aims,
      old.open_questions, old.next_steps, old.tags, old.collaborators, old.owner_id) then
    new.version    := old.version + 1;
    new.updated_at := now();
    new.last_edited_by := coalesce(auth.uid(), new.last_edited_by);
  else
    new.version := old.version;   -- clients cannot bump version without a content change
  end if;
  return new;
end $$;

create or replace function public.project_snapshot() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.version <> old.version then
    insert into public.project_versions (project_id, version, snapshot, change_note, edited_by)
    values (new.id, new.version,
            to_jsonb(new) - 'last_change_note' - 'version' - 'created_at' - 'updated_at' - 'last_edited_by',
            coalesce(new.last_change_note, case when tg_op = 'INSERT' then 'Created' end),
            coalesce(auth.uid(), new.last_edited_by));
  end if;
  return new;
end $$;

drop trigger if exists projects_before_update on public.projects;
create trigger projects_before_update before update on public.projects
  for each row execute function public.project_before_update();

drop trigger if exists projects_snapshot on public.projects;
create trigger projects_snapshot after insert or update on public.projects
  for each row execute function public.project_snapshot();

-- updated_at for papers / notes -------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

drop trigger if exists papers_touch on public.papers;
create trigger papers_touch before update on public.papers
  for each row execute function public.touch_updated_at();
-- ---------------------------------------------------------------------
-- Commercial products / technologies and their update feed
-- ---------------------------------------------------------------------
create table if not exists public.products (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  vendor          text,
  category        text,
  url             text,                 -- product page (watched for changes by the daily job)
  feed_url        text,                 -- vendor news / RSS / Atom feed (optional; auto-detected)
  aliases         text[] not null default '{}',   -- other names used in papers
  search_query    text,                 -- optional Europe PMC query overriding name + aliases
  notes           text not null default '',
  tags            text[] not null default '{}',
  created_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  last_checked_at timestamptz,          -- page/feed check (daily job)
  last_lit_check  timestamptz,          -- literature check
  page_title      text,
  page_hash       text,
  page_text       text,
  check_error     text
);

create table if not exists public.product_projects (
  product_id  uuid not null references public.products(id) on delete cascade,
  project_id  uuid not null references public.projects(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (product_id, project_id)
);

create table if not exists public.product_events (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid not null references public.products(id) on delete cascade,
  kind         text not null check (kind in ('paper','page_change','news','note')),
  title        text not null,
  url          text,
  event_date   date,
  external_id  text not null,          -- de-duplication key, e.g. epmc:MED:123, feed:<guid>, page:<hash>
  payload      jsonb not null default '{}',
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (product_id, external_id)
);
create index if not exists product_events_recent_idx on public.product_events (created_at desc);
create index if not exists product_events_product_idx on public.product_events (product_id, event_date desc);

drop trigger if exists products_touch on public.products;
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();

drop trigger if exists notes_touch on public.paper_notes;
create trigger notes_touch before update on public.paper_notes
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- Conferences: meetings the lab follows, members' plans, automatic discovery
-- ---------------------------------------------------------------------
create table if not exists public.conferences (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  series          text,                 -- recurring series without the year, e.g. "RNA Society Annual Meeting"
  organiser       text,
  start_date      date,
  end_date        date,
  date_text       text,                 -- free text when exact dates are unknown, e.g. "late Jan 2028"
  date_status     text not null default 'confirmed' check (date_status in ('confirmed','expected')),
  city            text,
  country         text,
  venue           text,
  region          text check (region is null or region in ('UK','Europe','North America','Asia','Oceania','Other','Online')),
  format          text check (format is null or format in ('in-person','hybrid','online')),
  topics          text[] not null default '{}',
  focus           text,
  url             text,                 -- meeting page (watched for changes by the daily job)
  recurrence      text check (recurrence is null or recurrence in ('annual','biennial','triennial','irregular','one-off','unknown')),
  recurrence_note text,
  abstract_deadline           date,
  abstract_note               text,
  poster_deadline             date,
  early_registration_deadline date,
  registration_deadline       date,
  scholarship_deadline        date,
  registration_note           text,
  notes           text not null default '',
  sources         text[] not null default '{}',
  origin          text not null default 'manual' check (origin in ('manual','seed','discovered','projected')),
  review          text not null default 'accepted' check (review in ('accepted','suggested','dismissed')),
  relevance       real,                 -- keyword score of an automatically found meeting
  discovered_from text,
  external_id     text unique,          -- de-duplication key: seed:…, found:<url>, projected:<series>:<year>
  created_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  last_checked_at timestamptz,          -- meeting page check (daily job)
  page_hash       text,
  page_text       text,
  check_error     text,
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index if not exists conferences_start_idx on public.conferences (start_date);

-- each member's plan for a meeting
create table if not exists public.conference_plans (
  conference_id uuid not null references public.conferences(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  status        text not null check (status in ('interested','submitting','attending','not_going')),
  note          text not null default '',
  updated_at    timestamptz not null default now(),
  primary key (conference_id, user_id)
);

-- changes found by the daily job (page changes, deadlines, announcements) and lab notes
create table if not exists public.conference_updates (
  id            uuid primary key default gen_random_uuid(),
  conference_id uuid not null references public.conferences(id) on delete cascade,
  kind          text not null check (kind in ('page_change','deadline','announcement','note')),
  title         text not null,
  url           text,
  payload       jsonb not null default '{}',
  external_id   text not null,
  resolved      boolean not null default false,   -- applied or dismissed by a member
  created_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (conference_id, external_id)
);
create index if not exists conference_updates_recent_idx on public.conference_updates (created_at desc);

-- organiser pages the daily job reads to find new meetings
create table if not exists public.conference_sources (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  url             text not null unique,
  kind            text not null default 'listing' check (kind in ('listing','ical')),
  region          text,                 -- default region for meetings found here (e.g. EMBL → Europe)
  enabled         boolean not null default true,
  created_by      uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  last_checked_at timestamptz,
  last_found      int,                  -- relevant meetings seen on the last check
  last_added      int,                  -- of which new suggestions
  check_error     text
);

-- small shared settings, e.g. the keywords that make a meeting relevant
create table if not exists public.portal_settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);

insert into public.conference_sources (name, url, region) values
  ('EMBL events', 'https://www.embl.org/events/', 'Europe'),
  ('EMBO Workshops', 'https://meetings.embo.org/', 'Europe'),
  ('Keystone Symposia', 'https://www.keystonesymposia.org/conferences', null),
  ('Cold Spring Harbor meetings', 'https://meetings.cshl.edu/meetings.aspx', 'North America'),
  ('Gordon Research Conferences', 'https://www.grc.org/conferences.aspx', null),
  ('Wellcome Connecting Science', 'https://coursesandconferences.wellcomeconnectingscience.org/our-events/', 'UK'),
  ('Biochemical Society events', 'https://www.biochemistry.org/events/', 'UK'),
  ('Royal Microscopical Society events', 'https://www.rms.org.uk/discover-engage/event-calendar.html', 'UK'),
  ('RNA Society: other RNA meetings', 'https://www.rnasociety.org/other-rna-related-meetings', null),
  ('EACR conferences', 'https://www.eacr.org/conferences', 'Europe')
on conflict (url) do nothing;

drop trigger if exists conferences_touch on public.conferences;
create trigger conferences_touch before update on public.conferences
  for each row execute function public.touch_updated_at();
drop trigger if exists conference_plans_touch on public.conference_plans;
create trigger conference_plans_touch before update on public.conference_plans
  for each row execute function public.touch_updated_at();

-- Tag usage counts (papers + projects)
create or replace view public.tag_counts with (security_invoker = true) as
  select tag, sum(n_papers)::int as n_papers, sum(n_projects)::int as n_projects
  from (
    select unnest(tags) as tag, 1 as n_papers, 0 as n_projects from public.papers
    union all
    select unnest(tags), 0, 1 from public.projects
  ) t
  group by tag;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.allowlist        enable row level security;
alter table public.profiles         enable row level security;
alter table public.papers           enable row level security;
alter table public.paper_notes      enable row level security;
alter table public.projects         enable row level security;
alter table public.project_versions enable row level security;
alter table public.project_papers   enable row level security;
alter table public.project_updates  enable row level security;
alter table public.paper_links      enable row level security;
alter table public.products         enable row level security;
alter table public.product_projects enable row level security;
alter table public.product_events   enable row level security;
alter table public.conferences        enable row level security;
alter table public.conference_plans   enable row level security;
alter table public.conference_updates enable row level security;
alter table public.conference_sources enable row level security;
alter table public.portal_settings    enable row level security;

-- Nothing is readable by anonymous visitors.
revoke all on all tables in schema public from anon;

do $$
declare p record;
begin
  -- drop this portal's existing policies so this file can be re-run (other tables untouched)
  for p in select policyname, tablename from pg_policies
           where schemaname = 'public'
             and tablename in ('allowlist','profiles','papers','paper_notes','projects',
                               'project_versions','project_papers','project_updates','paper_links',
                               'products','product_projects','product_events',
                               'conferences','conference_plans','conference_updates','conference_sources','portal_settings') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- allowlist: admins only
create policy allowlist_admin on public.allowlist for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- profiles
create policy profiles_read on public.profiles for select to authenticated
  using (public.is_member() or id = auth.uid());
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

-- papers
create policy papers_read   on public.papers for select to authenticated using (public.is_member());
create policy papers_insert on public.papers for insert to authenticated with check (public.is_member());
create policy papers_update on public.papers for update to authenticated
  using (public.is_member()) with check (public.is_member());
create policy papers_delete on public.papers for delete to authenticated
  using (public.is_admin() or (public.is_member() and added_by = auth.uid()));

-- notes: all members read; each member writes only their own
create policy notes_read  on public.paper_notes for select to authenticated using (public.is_member());
create policy notes_write on public.paper_notes for all to authenticated
  using (public.is_member() and user_id = auth.uid())
  with check (public.is_member() and user_id = auth.uid());

-- projects: whole lab can read & edit (history is kept); delete by owner/admin
create policy projects_read   on public.projects for select to authenticated using (public.is_member());
create policy projects_insert on public.projects for insert to authenticated with check (public.is_member());
create policy projects_update on public.projects for update to authenticated
  using (public.is_member()) with check (public.is_member());
create policy projects_delete on public.projects for delete to authenticated
  using (public.is_admin() or (public.is_member() and owner_id = auth.uid()));

create policy versions_read on public.project_versions for select to authenticated using (public.is_member());

create policy pp_read   on public.project_papers for select to authenticated using (public.is_member());
create policy pp_write  on public.project_papers for all to authenticated
  using (public.is_member()) with check (public.is_member());

create policy plinks_read  on public.paper_links for select to authenticated using (public.is_member());
create policy plinks_write on public.paper_links for all to authenticated
  using (public.is_member()) with check (public.is_member());

create policy products_read   on public.products for select to authenticated using (public.is_member());
create policy products_insert on public.products for insert to authenticated with check (public.is_member());
create policy products_update on public.products for update to authenticated using (public.is_member()) with check (public.is_member());
create policy products_delete on public.products for delete to authenticated
  using (public.is_admin() or (public.is_member() and created_by = auth.uid()));
create policy prodproj_all on public.product_projects for all to authenticated
  using (public.is_member()) with check (public.is_member());
create policy prodev_read   on public.product_events for select to authenticated using (public.is_member());
create policy prodev_insert on public.product_events for insert to authenticated with check (public.is_member());
create policy prodev_delete on public.product_events for delete to authenticated
  using (public.is_admin() or (public.is_member() and created_by = auth.uid()));

create policy updates_read   on public.project_updates for select to authenticated using (public.is_member());
create policy updates_insert on public.project_updates for insert to authenticated
  with check (public.is_member() and author_id = auth.uid());
create policy updates_modify on public.project_updates for update to authenticated
  using (public.is_member() and author_id = auth.uid()) with check (author_id = auth.uid());
create policy updates_delete on public.project_updates for delete to authenticated
  using (public.is_admin() or (public.is_member() and author_id = auth.uid()));

-- conferences: whole lab reads and edits; delete by admin, creator, or automatic entries
create policy conf_read   on public.conferences for select to authenticated using (public.is_member());
create policy conf_insert on public.conferences for insert to authenticated with check (public.is_member());
create policy conf_update on public.conferences for update to authenticated using (public.is_member()) with check (public.is_member());
create policy conf_delete on public.conferences for delete to authenticated
  using (public.is_admin() or (public.is_member() and (created_by = auth.uid() or origin in ('discovered','projected'))));
-- plans: everyone sees who is going; each member sets only their own
create policy confplan_read  on public.conference_plans for select to authenticated using (public.is_member());
create policy confplan_write on public.conference_plans for all to authenticated
  using (public.is_member() and user_id = auth.uid()) with check (public.is_member() and user_id = auth.uid());
create policy confupd_read   on public.conference_updates for select to authenticated using (public.is_member());
create policy confupd_insert on public.conference_updates for insert to authenticated with check (public.is_member());
create policy confupd_update on public.conference_updates for update to authenticated using (public.is_member()) with check (public.is_member());
create policy confupd_delete on public.conference_updates for delete to authenticated
  using (public.is_admin() or (public.is_member() and created_by = auth.uid()));
create policy confsrc_read   on public.conference_sources for select to authenticated using (public.is_member());
create policy confsrc_insert on public.conference_sources for insert to authenticated with check (public.is_member());
create policy confsrc_update on public.conference_sources for update to authenticated using (public.is_member()) with check (public.is_member());
create policy confsrc_delete on public.conference_sources for delete to authenticated
  using (public.is_admin() or (public.is_member() and created_by = auth.uid()));
create policy settings_read  on public.portal_settings for select to authenticated using (public.is_member());
create policy settings_write on public.portal_settings for insert to authenticated with check (public.is_member());
create policy settings_edit  on public.portal_settings for update to authenticated using (public.is_member()) with check (public.is_member());

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke insert, update, delete on public.project_versions from authenticated;

-- ---------------------------------------------------------------------
-- Access log (admin-only): sign-ins, visits and sign-outs on the portal and
-- the to-do site. IP address, country and browser are taken by the database
-- from the request headers, so a client cannot fake them. Kept 12 months.
-- ---------------------------------------------------------------------
create table if not exists public.access_log (
  id          bigint generated always as identity primary key,
  user_id     uuid references public.profiles(id) on delete set null default auth.uid(),
  email       text,                  -- kept if the account is later deleted
  role        text,                  -- role at the time: admin / member / pending (= no access)
  site        text not null default 'portal' check (site in ('portal','todo')),
  event       text not null check (event in ('sign_in','visit','sign_out')),
  ip          text,
  country     text,                  -- from the cf-ipcountry header, if the platform sends it
  user_agent  text,
  geo         jsonb,                 -- approximate location, looked up on request by an admin
  created_at  timestamptz not null default now()
);
create index if not exists access_log_created_idx on public.access_log (created_at desc);
create index if not exists access_log_user_idx on public.access_log (user_id, created_at desc);

-- First address in a comma-separated header such as x-forwarded-for.
create or replace function public.request_ip() returns text
language sql stable as $$
  select nullif(btrim(split_part(coalesce(
           h->>'cf-connecting-ip', h->>'x-real-ip', h->>'x-forwarded-for', ''), ',', 1)), '')
  from (select nullif(current_setting('request.headers', true), '')::json as h) x;
$$;

create or replace function public.access_log_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare h json := nullif(current_setting('request.headers', true), '')::json;
begin
  new.user_id    := auth.uid();
  new.created_at := now();
  new.geo        := null;
  select p.email, p.role into new.email, new.role from public.profiles p where p.id = auth.uid();
  new.ip         := public.request_ip();
  new.country    := nullif(upper(left(h->>'cf-ipcountry', 2)), 'XX');
  new.user_agent := left(h->>'user-agent', 400);
  return new;
end $$;

drop trigger if exists access_log_stamp on public.access_log;
create trigger access_log_stamp before insert on public.access_log
  for each row execute function public.access_log_stamp();

-- Retention: entries older than 12 months are removed whenever a new one is written.
create or replace function public.access_log_prune() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.access_log where created_at < now() - interval '12 months';
  return null;
end $$;

drop trigger if exists access_log_prune on public.access_log;
create trigger access_log_prune after insert on public.access_log
  for each statement execute function public.access_log_prune();

alter table public.access_log enable row level security;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'access_log' loop
    execute format('drop policy %I on public.access_log', p.policyname);
  end loop;
end $$;
-- Anyone signed in (including people not yet on the allowlist) writes their own entries.
create policy access_log_insert on public.access_log for insert to authenticated
  with check (auth.uid() is not null);
create policy access_log_admin_read on public.access_log for select to authenticated
  using (public.is_admin());
create policy access_log_admin_geo on public.access_log for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
-- Entries cannot be edited (except the looked-up location) or deleted through the API.
revoke all on public.access_log from anon, authenticated;
grant select, insert on public.access_log to authenticated;
grant update (geo) on public.access_log to authenticated;

-- Supabase's own sign-in records (auth schema), for admins. Empty if unavailable.
create or replace function public.admin_auth_audit(since timestamptz default now() - interval '30 days')
returns table (created_at timestamptz, email text, action text, provider text, ip text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if to_regclass('auth.audit_log_entries') is null then return; end if;
  return query execute $q$
    select a.created_at,
           coalesce(a.payload->>'actor_username', u.email)::text,
           (a.payload->>'action')::text,
           coalesce(a.payload->'traits'->>'provider', a.payload->>'actor_via_sso')::text,
           nullif(a.ip_address, '')::text
    from auth.audit_log_entries a
    left join auth.users u on u.id::text = a.payload->>'actor_id'
    where a.created_at >= $1
    order by a.created_at desc limit 3000 $q$ using since;
end $$;

create or replace function public.admin_auth_sessions()
returns table (email text, created_at timestamptz, refreshed_at timestamptz, ip text, user_agent text)
language plpgsql stable security definer set search_path = public as $$
declare has_ip boolean;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if to_regclass('auth.sessions') is null then return; end if;
  select count(*) = 2 into has_ip from information_schema.columns
    where table_schema = 'auth' and table_name = 'sessions' and column_name in ('ip','user_agent');
  return query execute format($q$
    select u.email::text, s.created_at, %s, %s, %s
    from auth.sessions s join auth.users u on u.id = s.user_id
    order by coalesce(%s, s.created_at) desc limit 500 $q$,
    case when exists (select 1 from information_schema.columns where table_schema='auth' and table_name='sessions' and column_name='refreshed_at')
         then 's.refreshed_at::timestamptz' else 'null::timestamptz' end,
    case when has_ip then 'host(s.ip)::text' else 'null::text' end,
    case when has_ip then 's.user_agent::text' else 'null::text' end,
    case when exists (select 1 from information_schema.columns where table_schema='auth' and table_name='sessions' and column_name='refreshed_at')
         then 's.refreshed_at::timestamptz' else 'null::timestamptz' end);
end $$;

revoke all on function public.admin_auth_audit(timestamptz) from public, anon;
revoke all on function public.admin_auth_sessions() from public, anon;
grant execute on function public.admin_auth_audit(timestamptz) to authenticated;
grant execute on function public.admin_auth_sessions() to authenticated;

-- ---------------------------------------------------------------------
-- First admin — EDIT this email, then run. Others can be added in the
-- portal's Admin page afterwards.
-- ---------------------------------------------------------------------
-- insert into public.allowlist (email, role) values ('pi@example.ac.uk', 'admin')
--   on conflict (email) do update set role = 'admin';

-- Tell the API layer to pick up new tables/columns immediately
notify pgrst, 'reload schema';
