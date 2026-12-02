-- AI Step 3 checks: using and dismissing suggestions; the admin's AI controls.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

create schema tests;
create function tests.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

update public.app_settings set ai_enabled = false, default_coach_id = null;

insert into auth.users (id, email, raw_user_meta_data) values
  ('ad300000-0000-0000-0000-00000000000e', 'adult12@test.local', '{"account_type":"player"}'),
  ('c3000000-0000-0000-0000-00000000000c', 'c12@test.local', '{}'),
  ('c3000000-0000-0000-0000-00000000000d', 'd12@test.local', '{}'),
  ('f3000000-0000-0000-0000-00000000000f', 'x12@test.local', '{}');
update public.profiles set role = 'coach' where id::text like 'c3000000%';
update public.profiles set role = 'admin' where id = 'f3000000-0000-0000-0000-00000000000f';

insert into public.players (id, first_name, birth_year, user_id) values
  ('11300000-0000-0000-0000-000000000001', 'Adult', extract(year from now())::int - 30, 'ad300000-0000-0000-0000-00000000000e');
insert into public.coach_assignments (coach_id, player_id) values
  ('c3000000-0000-0000-0000-00000000000c', '11300000-0000-0000-0000-000000000001');
insert into public.matches (id, player_id, match_date, team_shape, kit_colour, shirt_number, position, status) values
  ('1a300000-0000-0000-0000-000000000001', '11300000-0000-0000-0000-000000000001', current_date, '4-4-2', 'Red', 9, 'RST', 'in_review'),
  ('1a300000-0000-0000-0000-000000000002', '11300000-0000-0000-0000-000000000001', current_date, '4-4-2', 'Red', 9, 'RST', 'in_review');
insert into public.match_videos (id, match_id, half, provider_asset_id, provider_playback_id, status, duration_seconds) values
  ('1b300000-0000-0000-0000-000000000001', '1a300000-0000-0000-0000-000000000001', 'first', 'a1', 'p1', 'ready', 600),
  ('1b300000-0000-0000-0000-000000000002', '1a300000-0000-0000-0000-000000000002', 'first', 'a2', 'p2', 'ready', 600);
insert into public.ai_runs (id, match_id, video_id, status) values
  ('1c300000-0000-0000-0000-000000000001', '1a300000-0000-0000-0000-000000000001', '1b300000-0000-0000-0000-000000000001', 'done');
insert into public.ai_suggestions (id, run_id, match_id, video_id, start_seconds, end_seconds, tag_id, note) values
  ('1d300000-0000-0000-0000-000000000001', '1c300000-0000-0000-0000-000000000001', '1a300000-0000-0000-0000-000000000001',
   '1b300000-0000-0000-0000-000000000001', 12, 19, (select id from public.tags where name = 'Shooting'), 'Shot'),
  ('1d300000-0000-0000-0000-000000000002', '1c300000-0000-0000-0000-000000000001', '1a300000-0000-0000-0000-000000000001',
   '1b300000-0000-0000-0000-000000000001', 40, 46, (select id from public.tags where name = 'Passing'), 'Pass');
-- The coach's clips: one from this match (kept the AI's Shooting tag), one from another match.
insert into public.clips (id, match_id, video_id, start_seconds, end_seconds, strength_note) values
  ('1e300000-0000-0000-0000-000000000001', '1a300000-0000-0000-0000-000000000001', '1b300000-0000-0000-0000-000000000001', 12, 19, 'Coach''s own words'),
  ('1e300000-0000-0000-0000-000000000002', '1a300000-0000-0000-0000-000000000002', '1b300000-0000-0000-0000-000000000002', 5, 10, 'Other match');
insert into public.clip_tags (clip_id, tag_id, confirmed_by, confirmed_at) values
  ('1e300000-0000-0000-0000-000000000001', (select id from public.tags where name = 'Shooting'), 'c3000000-0000-0000-0000-00000000000c', now()),
  ('1e300000-0000-0000-0000-000000000001', (select id from public.tags where name = 'Duels'), 'c3000000-0000-0000-0000-00000000000c', now());

-- ===================== Using a suggestion =====================
select tests.login('c3000000-0000-0000-0000-00000000000d');
select throws_ok($$select public.use_ai_suggestion('1d300000-0000-0000-0000-000000000001', '1e300000-0000-0000-0000-000000000001')$$,
  '42501', null, 'another coach cannot use the suggestion');
select tests.login('ad300000-0000-0000-0000-00000000000e');
select throws_ok($$select public.use_ai_suggestion('1d300000-0000-0000-0000-000000000001', '1e300000-0000-0000-0000-000000000001')$$,
  '42501', null, 'the player cannot use it');

select tests.login('c3000000-0000-0000-0000-00000000000c');
select throws_ok($$select public.use_ai_suggestion('1d300000-0000-0000-0000-000000000001', '1e300000-0000-0000-0000-000000000002')$$,
  '22023', null, 'it cannot be linked to a clip from another match');
select lives_ok($$select public.use_ai_suggestion('1d300000-0000-0000-0000-000000000001', '1e300000-0000-0000-0000-000000000001')$$,
  'the player''s coach uses the suggestion for their clip');
select is((select status || ':' || clip_id::text from public.ai_suggestions where id = '1d300000-0000-0000-0000-000000000001'),
  'used:1e300000-0000-0000-0000-000000000001', 'the suggestion is marked used and linked to the clip');
select is((select source::text from public.clip_tags join public.tags t on t.id = tag_id where clip_id = '1e300000-0000-0000-0000-000000000001' and t.name = 'Shooting'),
  'ai', 'the kept AI tag is recorded as AI-suggested');
select ok((select confirmed_by is not null from public.clip_tags join public.tags t on t.id = tag_id where clip_id = '1e300000-0000-0000-0000-000000000001' and t.name = 'Shooting'),
  'and it stays coach-confirmed (trusted)');
select is((select source::text from public.clip_tags join public.tags t on t.id = tag_id where clip_id = '1e300000-0000-0000-0000-000000000001' and t.name = 'Duels'),
  'coach', 'the coach''s own tag stays a coach tag');
select is((select strength_note from public.clips where id = '1e300000-0000-0000-0000-000000000001'),
  'Coach''s own words', 'the AI''s text is never copied into the clip');

select lives_ok($$update public.ai_suggestions set status = 'dismissed' where id = '1d300000-0000-0000-0000-000000000002'$$,
  'the coach dismisses the other suggestion');
select throws_ok($$update public.ai_suggestions set note = 'changed' where id = '1d300000-0000-0000-0000-000000000002'$$,
  '42501', null, 'the AI''s note itself cannot be edited');

-- ===================== The admin's AI controls =====================
select tests.login('f3000000-0000-0000-0000-00000000000f');
update public.app_settings set ai_enabled = true;
select is((select ai_enabled from public.app_settings), true, 'the admin can switch AI on');
update public.app_settings set ai_enabled = false;
select is((select ai_enabled from public.app_settings), false, 'and off again');
select is((select count(*)::int from public.ai_runs where match_id = '1a300000-0000-0000-0000-000000000001'), 1,
  'the admin can see AI runs (to check the trial)');

select * from finish();
rollback;
