-- =====================================================================
-- AI suggestions, Step 3: the coach uses a suggestion
--
-- "Use it" fills the coach's clip form with the AI's times and tag. The
-- coach writes the notes and saves the clip as usual (the AI's text is
-- never copied into a clip). Then use_ai_suggestion:
--   * marks the suggestion "used" and links it to the new clip
--   * if the coach KEPT the AI's tag, records that the AI suggested it
--     (source 'ai'). It stays coach-confirmed, so it is still trusted.
-- Only the player's coach can do this.
-- =====================================================================

create function public.use_ai_suggestion(p_suggestion uuid, p_clip uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.ai_suggestions;
  clip_match uuid;
begin
  select * into s from public.ai_suggestions where id = p_suggestion;
  if s.id is null or not private.is_assigned_coach(private.match_player(s.match_id)) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select match_id into clip_match from public.clips where id = p_clip;
  if clip_match is distinct from s.match_id then
    raise exception 'That clip is not from this match.' using errcode = '22023';
  end if;
  update public.ai_suggestions set status = 'used', clip_id = p_clip where id = p_suggestion;
  update public.clip_tags set source = 'ai'
    where clip_id = p_clip and tag_id = s.tag_id and confirmed_by is not null;
end;
$$;

revoke execute on function public.use_ai_suggestion(uuid, uuid) from public, anon;
grant execute on function public.use_ai_suggestion(uuid, uuid) to authenticated;
