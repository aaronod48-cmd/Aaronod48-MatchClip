-- =====================================================================
-- Type your own formation (e.g. 4-2-3-1, or 2-3-1 for 7-a-side)
--
--   private.valid_team_shape  numbers 1-5 with dashes, 2 to 5 lines,
--                             6 to 10 outfield players (keeper not counted)
--   private.valid_position    "GK", or "line.spot" counted from the back
--                             and from the left (e.g. '2.1'). Matches added
--                             before this change keep their 4-4-2 / 4-3-3
--                             codes, which stay valid.
-- Same rules as src/config/formations.ts (a test keeps them in sync).
-- =====================================================================

create function private.valid_team_shape(p_shape text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_shape ~ '^[1-5](-[1-5]){1,4}$'
    and (select sum(n::int) from unnest(string_to_array(p_shape, '-')) as n) between 6 and 10,
    false)
$$;
grant execute on function private.valid_team_shape(text) to authenticated, service_role;

create or replace function private.valid_position(p_shape text, p_position text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    -- Matches added before 3 Dec 2026
    when p_shape = '4-4-2' and p_position = any (array['GK','RB','RCB','LCB','LB','RM','RCM','LCM','LM','RST','LST']) then true
    when p_shape = '4-3-3' and p_position = any (array['GK','RB','RCB','LCB','LB','RCM','CM','LCM','RW','ST','LW']) then true
    when not private.valid_team_shape(p_shape) then false
    when p_position = 'GK' then true
    when coalesce(p_position ~ '^[1-5]\.[1-5]$', false) then
      split_part(p_position, '.', 1)::int <= cardinality(string_to_array(p_shape, '-'))
      and split_part(p_position, '.', 2)::int
          <= (string_to_array(p_shape, '-'))[split_part(p_position, '.', 1)::int]::int
    else false
  end
$$;

alter table public.matches drop constraint matches_team_shape_check;
alter table public.matches add constraint matches_team_shape_check check (private.valid_team_shape(team_shape));

-- Start a new match: same as before, with the typed formation checked.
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
  if not private.valid_team_shape(p_team_shape) then
    raise exception 'Please check your formation, e.g. 4-4-2 (6 to 10 outfield players, keeper not counted).' using errcode = '22023';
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
