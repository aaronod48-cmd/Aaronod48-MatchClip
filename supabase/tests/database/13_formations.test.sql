-- Typed formations: the database checks the formation and position itself.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create schema tests;
create function tests.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

-- Formation rules
select ok(private.valid_team_shape('4-2-3-1'), '4-2-3-1 is a valid formation');
select ok(private.valid_team_shape('2-3-1') and private.valid_team_shape('3-2-3'), '7-a-side and 9-a-side formations are valid');
select ok(not private.valid_team_shape('4-4-4'), '12 outfield players is refused');
select ok(not private.valid_team_shape('3-2'), 'fewer than 6 outfield players is refused');
select ok(not private.valid_team_shape('6-3-1'), 'more than 5 in a line is refused');
select ok(not private.valid_team_shape('4-4-2; drop table') and not private.valid_team_shape(null), 'anything that isn''t a formation is refused');

-- Position rules
select ok(private.valid_position('4-2-3-1', '3.3'), 'right attacking midfielder in 4-2-3-1 is valid');
select ok(private.valid_position('4-2-3-1', 'GK'), 'the keeper is valid');
select ok(not private.valid_position('4-2-3-1', '4.2'), 'a second striker in 4-2-3-1 does not exist');
select ok(not private.valid_position('4-2-3-1', '5.1'), 'a fifth line in 4-2-3-1 does not exist');
select ok(private.valid_position('4-3-3', 'RW'), 'older 4-3-3 matches keep their position codes');

-- Adding a match
insert into auth.users (id, email, raw_user_meta_data) values
  ('ad400000-0000-0000-0000-00000000000e', 'adult13@test.local', '{"account_type":"player"}');
insert into public.players (id, first_name, birth_year, user_id) values
  ('11400000-0000-0000-0000-000000000001', 'Adult', extract(year from now())::int - 30, 'ad400000-0000-0000-0000-00000000000e');
select tests.login('ad400000-0000-0000-0000-00000000000e');
select lives_ok($$select public.create_match('11400000-0000-0000-0000-000000000001', current_date, null, '3-5-2', 'Red', 6, '2.3')$$,
  'a player adds a match with a typed 3-5-2, playing centre midfield');
select throws_ok($$select public.create_match('11400000-0000-0000-0000-000000000001', current_date, null, '4-4-4', 'Red', 6, '2.3')$$,
  '22023', null, 'a formation with 12 outfield players is refused');
select throws_ok($$select public.create_match('11400000-0000-0000-0000-000000000001', current_date, null, '3-5-2', 'Red', 6, '2.6')$$,
  '22023', 'Please choose your position.', 'a position that isn''t in the formation is refused');
select is((select team_shape || ' ' || position from public.matches where player_id = '11400000-0000-0000-0000-000000000001'),
  '3-5-2 2.3', 'the formation and position are saved');
reset role;
select throws_ok($$update public.matches set team_shape = '4-4-4' where player_id = '11400000-0000-0000-0000-000000000001'$$,
  '23514', null, 'the table itself refuses an invalid formation');

select * from finish();
rollback;
