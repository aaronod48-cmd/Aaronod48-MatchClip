-- =====================================================================
-- AI suggestions, Step 1: the safety lock (adults-only testing)
--
-- AI may analyse a match ONLY when all three are true, checked here:
--   1. an admin has switched AI on (app_settings.ai_enabled, off by default)
--   2. the player is on the admin's AI testing list (ai_testing_players)
--   3. the player is definitely 18 or over (never a child or teen)
--
--   start_ai_analysis   the ONLY way the server gets what it needs to send a
--                       video to the AI service. It refuses unless the lock
--                       passes, and logs every run (ai_runs).
--   save_ai_suggestions the server stores what came back (only for a run the
--                       lock allowed).
--   ai_suggestions      coach-only. Players and parents never see them.
--
-- Opening AI to under-18s later needs a deliberate change to
-- private.ai_allowed, after legal sign-off and new consent wording.
-- =====================================================================

alter table public.app_settings add column ai_enabled boolean not null default false;
grant update (ai_enabled) on public.app_settings to authenticated; -- the admin-only rule still applies

create table public.ai_testing_players (
  player_id uuid primary key references public.players (id) on delete cascade,
  added_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  added_at  timestamptz not null default now()
);

create table public.ai_runs (
  id           uuid primary key default gen_random_uuid(),
  match_id     uuid not null references public.matches (id) on delete cascade,
  video_id     uuid references public.match_videos (id) on delete set null,
  provider     text not null default 'mux',
  provider_job text,
  status       text not null default 'started' check (status in ('started', 'done', 'failed')),
  error        text check (char_length(error) <= 500),
  requested_at timestamptz not null default now(),
  finished_at  timestamptz
);
create index ai_runs_match_idx on public.ai_runs (match_id, requested_at desc);

create table public.ai_suggestions (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid not null references public.ai_runs (id) on delete cascade,
  match_id      uuid not null references public.matches (id) on delete cascade,
  video_id      uuid references public.match_videos (id) on delete cascade,
  start_seconds numeric(7, 2) not null check (start_seconds >= 0),
  end_seconds   numeric(7, 2) not null,
  tag_id        uuid references public.tags (id) on delete set null,
  note          text check (char_length(note) <= 300),
  status        text not null default 'pending' check (status in ('pending', 'used', 'dismissed')),
  clip_id       uuid references public.clips (id) on delete set null,
  created_at    timestamptz not null default now(),
  check (end_seconds > start_seconds)
);
create index ai_suggestions_match_idx on public.ai_suggestions (match_id, start_seconds);

-- ---------- The lock ----------

create function private.ai_allowed(p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select ai_enabled from public.app_settings where id), false)
     and exists (select 1 from public.ai_testing_players where player_id = p_player)
     and not private.is_minor(p_player) -- definitely 18+ (youngest possible age)
$$;

-- Admins can see whether a player could use AI (for the admin screen).
create function public.ai_allowed_for(p_player uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'Only an admin can check this.' using errcode = '42501';
  end if;
  return private.ai_allowed(p_player);
end;
$$;

-- Server only. Returns the video to analyse, or refuses. Logs the run.
create function public.start_ai_analysis(p_match uuid, p_half text)
returns table (run_id uuid, video_id uuid, provider_asset_id text, duration_seconds numeric)
language plpgsql security definer set search_path = '' as $$
declare
  player uuid := private.match_player(p_match);
  v public.match_videos;
  new_run uuid;
begin
  if player is null or not private.ai_allowed(player) then
    raise exception 'AI is not allowed for this player.' using errcode = '42501';
  end if;
  select * into v from public.match_videos where match_id = p_match and half = p_half and status = 'ready';
  if v.id is null or v.provider_asset_id is null then
    raise exception 'That half is not ready.' using errcode = '22023';
  end if;
  insert into public.ai_runs (match_id, video_id, provider) values (p_match, v.id, v.provider) returning id into new_run;
  return query select new_run, v.id, v.provider_asset_id, v.duration_seconds;
end;
$$;

-- Server only. Stores suggestions for a run the lock allowed; checks again.
create function public.save_ai_suggestions(p_run uuid, p_items jsonb, p_error text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r public.ai_runs;
  saved int := 0;
  item jsonb;
begin
  select * into r from public.ai_runs where id = p_run;
  if r.id is null or r.status <> 'started' then
    raise exception 'Unknown or finished AI run.' using errcode = '22023';
  end if;
  if not private.ai_allowed(private.match_player(r.match_id)) then
    update public.ai_runs set status = 'failed', error = 'AI no longer allowed for this player', finished_at = now() where id = p_run;
    raise exception 'AI is not allowed for this player.' using errcode = '42501';
  end if;
  if p_error is not null then
    update public.ai_runs set status = 'failed', error = left(p_error, 500), finished_at = now() where id = p_run;
    return 0;
  end if;
  for item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    insert into public.ai_suggestions (run_id, match_id, video_id, start_seconds, end_seconds, tag_id, note)
    values (
      r.id, r.match_id, r.video_id,
      greatest(0, (item ->> 'start')::numeric),
      (item ->> 'end')::numeric,
      (select id from public.tags where id::text = item ->> 'tag_id' and is_active),
      left(item ->> 'note', 300)
    );
    saved := saved + 1;
  end loop;
  update public.ai_runs set status = 'done', finished_at = now() where id = p_run;
  return saved;
end;
$$;

-- ---------- Permissions ----------

revoke all on public.ai_testing_players, public.ai_runs, public.ai_suggestions from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.ai_testing_players, public.ai_runs, public.ai_suggestions from authenticated;
grant insert (player_id), delete on public.ai_testing_players to authenticated; -- admin-only by the rules below
grant update (status, clip_id) on public.ai_suggestions to authenticated;          -- coach-only by the rules below

revoke execute on function public.start_ai_analysis(uuid, text) from public, anon, authenticated;
revoke execute on function public.save_ai_suggestions(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.start_ai_analysis(uuid, text) to service_role;
grant execute on function public.save_ai_suggestions(uuid, jsonb, text) to service_role;
revoke execute on function public.ai_allowed_for(uuid) from public, anon;
grant execute on function public.ai_allowed_for(uuid) to authenticated;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

alter table public.ai_testing_players enable row level security;
alter table public.ai_runs            enable row level security;
alter table public.ai_suggestions     enable row level security;

create policy "ai_testing_players: admin manages" on public.ai_testing_players
  for all to authenticated using (private.is_admin()) with check (private.is_admin());

create policy "ai_runs: admin and the player's coach can see" on public.ai_runs
  for select to authenticated using (private.is_admin() or private.is_assigned_coach(private.match_player(match_id)));

create policy "ai_suggestions: only the player's coach can see" on public.ai_suggestions
  for select to authenticated using (private.is_assigned_coach(private.match_player(match_id)));
create policy "ai_suggestions: only the player's coach can use or dismiss" on public.ai_suggestions
  for update to authenticated
  using (private.is_assigned_coach(private.match_player(match_id)))
  with check (private.is_assigned_coach(private.match_player(match_id)));
