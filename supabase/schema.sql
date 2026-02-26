-- ============================================================
-- Annotator Tool — Supabase Schema
-- Run this in your Supabase SQL editor (one time setup).
-- The schema is already applied to the test-site project;
-- this file is kept for reference / re-use with new projects.
-- ============================================================

-- ─── comments ───────────────────────────────────────────────
create table if not exists comments (
  id                uuid        primary key default gen_random_uuid(),
  project_id        text        not null,
  page_path         text        not null,
  commenter_name    text        not null,
  is_admin          boolean     not null default false,
  text              text        not null default '',
  status            text        not null default 'live'
                    check (status in ('live', 'resolved', 'archived')),
  selector_path     text,
  element_offset_x  float       default 0.5,
  element_offset_y  float       default 0.5,
  region_selectors  text[],
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Auto-update updated_at on row change
create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists comments_updated_at on comments;
create trigger comments_updated_at
  before update on comments
  for each row execute procedure set_updated_at();

-- ─── replies ────────────────────────────────────────────────
create table if not exists replies (
  id              uuid        primary key default gen_random_uuid(),
  comment_id      uuid        not null references comments(id) on delete cascade,
  project_id      text        not null,
  commenter_name  text        not null,
  is_admin        boolean     not null default false,
  text            text        not null default '',
  created_at      timestamptz not null default now()
);

-- ─── Row Level Security ──────────────────────────────────────
alter table comments enable row level security;
alter table replies  enable row level security;

-- comments: anon can SELECT and INSERT
create policy "anon select comments"
  on comments for select using (true);

create policy "anon insert comments"
  on comments for insert with check (true);

-- comments: anon can UPDATE (admin enforcement is in JS)
create policy "anon update comments"
  on comments for update using (true);

-- replies: anon can SELECT and INSERT
create policy "anon select replies"
  on replies for select using (true);

create policy "anon insert replies"
  on replies for insert with check (true);

-- No DELETE policies — deletion is intentionally disabled.

-- ─── Indexes ────────────────────────────────────────────────
create index if not exists comments_project_page
  on comments (project_id, page_path);

create index if not exists replies_comment_id
  on replies (comment_id);

-- ─── Real-time ───────────────────────────────────────────────
-- Enable real-time for both tables in the Supabase dashboard:
--   Database → Replication → supabase_realtime publication
-- Or run:
-- alter publication supabase_realtime add table comments;
-- alter publication supabase_realtime add table replies;
