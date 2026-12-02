-- =====================================================================
-- One "Full match" upload (up to 2 hours) instead of two halves.
--
--   * A video slot can now be 'full' (new matches) as well as 'first' /
--     'second' (matches uploaded before this change keep working).
--   * New matches get ONE slot: the full match.
--   * Maximum length: 2 hours (private.max_video_seconds, kept in sync
--     with maxVideoMinutes in src/config/formations.ts by a test).
-- All access rules are unchanged: they never depended on the half.
-- =====================================================================

create function private.max_video_seconds() returns int
language sql immutable set search_path = '' as $$ select 120 * 60 $$;
grant execute on function private.max_video_seconds() to authenticated, service_role;

alter table public.match_videos drop constraint match_videos_half_check;
alter table public.match_videos add constraint match_videos_half_check check (half in ('full', 'first', 'second'));
alter table public.match_videos drop constraint match_videos_duration_seconds_check;
alter table public.match_videos add constraint match_videos_duration_seconds_check
  check (duration_seconds between 0 and private.max_video_seconds());
alter table public.matches drop constraint matches_tap_half_check;
alter table public.matches add constraint matches_tap_half_check check (tap_half in ('full', 'first', 'second'));
drop function private.max_half_seconds();

-- Start a new match: saves the details and makes the one full-match video slot.
create or replace function public.create_match(
  p_player uuid, p_match_date date, p_opponent text, p_team_shape text,
  p_kit_colour text, p_shirt_number int, p_position text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if not private.can_upload_for(p_player) then
    raise exception 'You can only add matches for yourself or your own child (with consent).' using errcode = '42501';
  end if;
  if p_match_date is null or p_match_date > current_date + 1 or p_match_date < current_date - 365 then
    raise exception 'Please check the match date (within the last year).' using errcode = '22023';
  end if;
  if p_team_shape is null or p_team_shape not in ('4-4-2', '4-3-3') then
    raise exception 'Please choose your team''s shape.' using errcode = '22023';
  end if;
  if not private.valid_position(p_team_shape, p_position) then
    raise exception 'Please choose your position.' using errcode = '22023';
  end if;
  if p_shirt_number is null or p_shirt_number not between 1 and 99 then
    raise exception 'Please enter a shirt number from 1 to 99.' using errcode = '22023';
  end if;
  if p_kit_colour is null or char_length(trim(p_kit_colour)) not between 1 and 40 then
    raise exception 'Please describe your kit colour.' using errcode = '22023';
  end if;

  insert into public.matches (player_id, uploaded_by, match_date, opponent, team_shape, kit_colour, shirt_number, position)
  values (p_player, (select auth.uid()), p_match_date, nullif(left(trim(coalesce(p_opponent, '')), 80), ''),
          p_team_shape, trim(p_kit_colour), p_shirt_number, p_position)
  returning id into new_id;

  insert into public.match_videos (match_id, half) values (new_id, 'full');
  return new_id;
end;
$$;

-- "Tap yourself": the tap must be on one of THIS match's videos.
create or replace function public.set_match_tap(p_match uuid, p_half text, p_seconds numeric, p_x numeric, p_y numeric)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_upload_for(private.match_player(p_match)) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if (select status from public.matches where id = p_match) not in ('uploading', 'waiting_for_coach') then
    raise exception 'This match is already with the coach.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.match_videos where match_id = p_match and half = p_half)
     or p_seconds is null or p_seconds < 0
     or p_x is null or p_y is null or p_x not between 0 and 1 or p_y not between 0 and 1 then
    raise exception 'Please tap on the picture to show where you are.' using errcode = '22023';
  end if;
  update public.matches
  set tap_half = p_half, tap_seconds = p_seconds, tap_x = p_x, tap_y = p_y
  where id = p_match;
end;
$$;

-- Send to the coach: needs the tap and the uploaded video.
create or replace function public.submit_match(p_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.matches;
begin
  select * into m from public.matches where id = p_match;
  if m.id is null or not private.can_upload_for(m.player_id) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if m.status <> 'uploading' then
    raise exception 'This match has already been sent to the coach.' using errcode = '22023';
  end if;
  if m.tap_x is null then
    raise exception 'Please tap yourself first.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.match_videos where match_id = p_match and status in ('processing', 'ready')) then
    raise exception 'Please upload the match video first.' using errcode = '22023';
  end if;
  update public.matches set status = 'waiting_for_coach', submitted_at = now() where id = p_match;
end;
$$;

-- Upload checks: same rules, wording for one video.
create or replace function public.prepare_video_upload(p_match uuid, p_half text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.match_videos;
begin
  if not private.can_upload_for(private.match_player(p_match)) then
    raise exception 'You can only upload for yourself or your own child (with consent).' using errcode = '42501';
  end if;
  if (select status from public.matches where id = p_match) <> 'uploading' then
    raise exception 'This match has already been sent to the coach.' using errcode = '22023';
  end if;
  select * into v from public.match_videos where match_id = p_match and half = p_half;
  if v.id is null then
    raise exception 'Unknown video.' using errcode = '22023';
  end if;
  if v.status in ('processing', 'ready') then
    raise exception 'This video is already uploaded.' using errcode = '22023';
  end if;

  if v.provider_upload_id is not null or v.provider_asset_id is not null then
    insert into private.provider_deletions (provider, asset_id, upload_id, kind)
    values (v.provider, v.provider_asset_id, v.provider_upload_id, 'match_video');
    update public.match_videos
    set provider_upload_id = null, provider_asset_id = null, provider_playback_id = null,
        status = 'waiting_upload', duration_seconds = null
    where id = v.id;
  end if;
  return v.id;
end;
$$;
