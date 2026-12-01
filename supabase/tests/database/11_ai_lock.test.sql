-- AI Step 1 checks: the adults-only lock. Children's footage can never be
-- sent to AI, and suggestions are for the coach's eyes only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

create schema tests;
create function tests.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function tests.as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'service_role', true);
end $$;
grant usage on schema tests to authenticated, service_role;
grant execute on all functions in schema tests to authenticated, service_role;
create table tests.vals (k text primary key, v text);
grant select, insert, update on tests.vals to authenticated, service_role;

update public.app_settings set ai_enabled = false, default_coach_id = null;

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2000000-0000-0000-0000-00000000000a', 'p11@test.local', '{}'),
  ('ad200000-0000-0000-0000-00000000000e', 'adult11@test.local', '{"account_type":"player"}'),
  ('c2000000-0000-0000-0000-00000000000c', 'c11@test.local', '{}'),
  ('c2000000-0000-0000-0000-00000000000d', 'd11@test.local', '{}'),
  ('f2000000-0000-0000-0000-00000000000f', 'x11@test.local', '{}');
update public.profiles set role = 'coach' where id::text like 'c2000000%';
update public.profiles set role = 'admin' where id = 'f2000000-0000-0000-0000-00000000000f';

-- An adult (30), a teen (15, with consent) and a borderline player (born 18 years ago: might still be 17).
insert into public.players (id, first_name, birth_year, user_id) values
  ('11200000-0000-0000-0000-000000000001', 'Adult', extract(year from now())::int - 30, 'ad200000-0000-0000-0000-00000000000e'),
  ('11200000-0000-0000-0000-000000000002', 'Teen',  extract(year from now())::int - 15, null),
  ('11200000-0000-0000-0000-000000000003', 'Edge',  extract(year from now())::int - 18, null);
insert into public.guardianships values
  ('a2000000-0000-0000-0000-00000000000a', '11200000-0000-0000-0000-000000000002'),
  ('a2000000-0000-0000-0000-00000000000a', '11200000-0000-0000-0000-000000000003');
insert into public.consents (player_id, guardian_id, consent_version) values
  ('11200000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-00000000000a', 'v1-draft'),
  ('11200000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-00000000000a', 'v1-draft');
insert into public.coach_assignments (coach_id, player_id)
  select 'c2000000-0000-0000-0000-00000000000c', id from public.players where id::text like '11200000%';

insert into public.matches (id, player_id, match_date, team_shape, kit_colour, shirt_number, position, status)
  select ('1a200000-0000-0000-0000-00000000000' || right(id::text, 1))::uuid, id, current_date, '4-4-2', 'Red', 9, 'RST', 'in_review'
  from public.players where id::text like '11200000%';
insert into public.match_videos (match_id, half, provider_asset_id, provider_playback_id, status, duration_seconds)
  select id, 'first', 'asset_' || right(id::text, 1), 'play_' || right(id::text, 1), 'ready', 600
  from public.matches where id::text like '1a200000%';

-- ===================== Only an admin controls AI =====================
select tests.login('c2000000-0000-0000-0000-00000000000c');
update public.app_settings set ai_enabled = true;
select throws_ok($$insert into public.ai_testing_players (player_id) values ('11200000-0000-0000-0000-000000000001')$$,
  '42501', null, 'a coach cannot add players to the AI testing list');
reset role;
select is((select ai_enabled from public.app_settings), false, 'a coach cannot switch AI on');

select tests.login('f2000000-0000-0000-0000-00000000000f');
select lives_ok($$insert into public.ai_testing_players (player_id) values
  ('11200000-0000-0000-0000-000000000001'), ('11200000-0000-0000-0000-000000000002'), ('11200000-0000-0000-0000-000000000003')$$,
  'admin adds three players to the AI testing list (even the teen, by mistake)');

-- ===================== The lock =====================
select tests.as_server();
select throws_ok($$select * from public.start_ai_analysis('1a200000-0000-0000-0000-000000000001', 'first')$$,
  '42501', null, 'AI switched off: even the adult is refused');
reset role;

select tests.login('f2000000-0000-0000-0000-00000000000f');
update public.app_settings set ai_enabled = true;
select ok(public.ai_allowed_for('11200000-0000-0000-0000-000000000001'), 'admin: AI is allowed for the adult on the list');
select ok(not public.ai_allowed_for('11200000-0000-0000-0000-000000000002'), 'admin: AI is NOT allowed for the 15-year-old, even on the list');
select ok(not public.ai_allowed_for('11200000-0000-0000-0000-000000000003'), 'admin: AI is NOT allowed for someone who might still be 17');

select tests.as_server();
select lives_ok($$insert into tests.vals select 'run', run_id::text from public.start_ai_analysis('1a200000-0000-0000-0000-000000000001', 'first')$$,
  'AI on + on the list + adult: the server may analyse the adult''s half');
select is((select provider_asset_id from public.start_ai_analysis('1a200000-0000-0000-0000-000000000001', 'first')), 'asset_1',
  'and gets that half''s video');
select throws_ok($$select * from public.start_ai_analysis('1a200000-0000-0000-0000-000000000002', 'first')$$,
  '42501', null, 'the teen''s footage is refused');
select throws_ok($$select * from public.start_ai_analysis('1a200000-0000-0000-0000-000000000003', 'first')$$,
  '42501', null, 'footage of someone who might still be 17 is refused');
reset role;
select is((select count(*)::int from public.ai_runs where match_id in ('1a200000-0000-0000-0000-000000000002', '1a200000-0000-0000-0000-000000000003')), 0,
  'no AI run was ever logged for the under-18s');

select tests.login('c2000000-0000-0000-0000-00000000000c');
select throws_ok($$select * from public.start_ai_analysis('1a200000-0000-0000-0000-000000000001', 'first')$$,
  '42501', null, 'a coach cannot start an analysis directly (server only)');

-- ===================== Storing suggestions =====================
select tests.as_server();
select is(public.save_ai_suggestions((select v::uuid from tests.vals where k = 'run'),
  jsonb_build_array(
    jsonb_build_object('start', 12, 'end', 20, 'tag_id', (select id from public.tags where name = 'Shooting'), 'note', 'Shot from the edge of the box'),
    jsonb_build_object('start', 95, 'end', 104, 'tag_id', null, 'note', 'Key moment'))), 2,
  'the server stores two suggestions for the allowed run');
select throws_ok($$select public.save_ai_suggestions((select v::uuid from tests.vals where k = 'run'), '[]'::jsonb)$$,
  '22023', null, 'a finished run cannot be reused');
reset role;

-- ===================== Who sees suggestions =====================
select tests.login('c2000000-0000-0000-0000-00000000000c');
select is((select count(*)::int from public.ai_suggestions), 2, 'the player''s coach sees the suggestions');
select lives_ok($$update public.ai_suggestions set status = 'dismissed' where note = 'Key moment'$$, 'the coach can dismiss one');
select tests.login('c2000000-0000-0000-0000-00000000000d');
select is((select count(*)::int from public.ai_suggestions), 0, 'another coach sees none');
select tests.login('ad200000-0000-0000-0000-00000000000e');
select is((select count(*)::int from public.ai_suggestions) + (select count(*)::int from public.ai_runs), 0,
  'the player never sees AI suggestions or runs');
select throws_ok($$insert into public.ai_suggestions (run_id, match_id, start_seconds, end_seconds) values
  ((select v::uuid from tests.vals where k = 'run'), '1a200000-0000-0000-0000-000000000001', 1, 2)$$,
  '42501', null, 'nobody but the server can add suggestions');

-- ===================== Switching AI off again =====================
reset role;
update public.app_settings set ai_enabled = false;
select tests.as_server();
select throws_ok($$select * from public.start_ai_analysis('1a200000-0000-0000-0000-000000000001', 'first')$$,
  '42501', null, 'switching AI off stops all new analyses at once');
reset role;
select is((select ai_enabled from public.app_settings), false, 'AI ends the test switched off');

select * from finish();
rollback;
