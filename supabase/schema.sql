-- Quad League database. Run once in Supabase: SQL Editor > New query > paste all of this > Run.
-- Every table has row-level security on and no policies, so the public key cannot read or
-- write tables directly. The site goes through the functions below. Team codes and the
-- commissioner code are the passwords: whoever holds a team's code acts for that team.
-- Jobs (auto-pick, waivers, trades, scoring) use the secret service key.
-- Everything lives in its own schema, "quad", so it can share a Supabase project with other
-- apps without touching their tables. After running this, add "quad" to the project's
-- exposed schemas: Project Settings > Data API > Exposed schemas.

create schema if not exists quad;
grant usage on schema quad to anon, authenticated, service_role;
set search_path = quad;

create table if not exists leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  settings jsonb not null,             -- engine settings + tx: {mode: none|waivers|trades|both, waiver: faab|inverse, faab: n}
  plan int[] not null,                 -- team slot on the clock for every pick, in order (engine.draftPlan)
  clock_hours numeric not null default 12,
  pause_overnight boolean not null default true,   -- the pick clock stops midnight-8am Eastern
  draft_start timestamptz not null,
  clock_from timestamptz not null,     -- when the current pick's clock started
  paused boolean not null default false,
  owed jsonb not null default '[]',    -- free coach picks earned and not yet made: [{slot, sport, n, at}], n = the earning pick
  created_at timestamptz not null default now()
);
create table if not exists league_secrets (
  league_id uuid primary key references leagues on delete cascade,
  commish_code text not null unique
);
create table if not exists teams (
  league_id uuid references leagues on delete cascade,
  slot int not null,
  name text not null,
  auto text not null default 'off' check (auto in ('off', 'queue', 'full')),
  queue text[] not null default '{}',
  watch text[] not null default '{}',
  faab int not null default 0,         -- FAAB dollars left (FAAB waivers only)
  owner text,                          -- the person's full name
  avatar_v int not null default 0,     -- bumps when the picture changes (the picture itself is in avatars)
  primary key (league_id, slot)
);
alter table teams add column if not exists owner text;
alter table teams add column if not exists avatar_v int not null default 0;
create table if not exists team_secrets (
  code text primary key,
  league_id uuid not null,
  slot int not null,
  foreign key (league_id, slot) references teams on delete cascade
);
create table if not exists picks (
  league_id uuid references leagues on delete cascade,
  n int not null,                      -- 0-based overall pick number
  slot int not null,
  player_id text not null,
  made_at timestamptz not null default now(),
  auto boolean not null default false,
  kind text not null default 'player',  -- player | coach
  earns text,                           -- sport whose starting lineup this pick completed (earns a coach pick)
  primary key (league_id, n),
  unique (league_id, player_id)
);
-- Who holds whom, and when. A drafted player is held from the start (since null). A move
-- ends one holding and starts another at a week boundary; a player counts for a team in a
-- sport-week only if the team held him for the whole week.
create table if not exists holdings (
  id bigserial primary key,
  league_id uuid references leagues on delete cascade,
  slot int not null,
  player_id text not null,
  since timestamptz,
  until timestamptz,
  how text not null default 'draft'    -- draft | waiver | trade
);
create index if not exists holdings_league on holdings (league_id, player_id);
create table if not exists writeins (
  league_id uuid references leagues on delete cascade,
  id text not null,
  player jsonb not null,
  added_by int,
  created_at timestamptz not null default now(),
  primary key (league_id, id)
);
create table if not exists claims (
  id bigserial primary key,
  league_id uuid references leagues on delete cascade,
  slot int not null,
  add_id text not null,
  drop_id text not null,
  bid int not null default 0,
  status text not null default 'pending',   -- pending | won | lost | failed | cancelled
  note text,
  exec_at timestamptz,                      -- when the swap takes effect (won claims)
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create table if not exists trades (
  id bigserial primary key,
  league_id uuid references leagues on delete cascade,
  from_slot int not null,
  to_slot int not null,
  give text[] not null,                     -- from_slot's players
  get text[] not null,                      -- to_slot's players
  status text not null default 'proposed',  -- proposed | accepted | rejected | cancelled | done | failed
  note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  done_at timestamptz
);
create table if not exists pick_owner (league_id uuid references leagues on delete cascade, pick text not null, slot int not null, primary key (league_id, pick));
create table if not exists admin_secrets (code text primary key);   -- the site admin: sees and can delete every league
create table if not exists chat (
  id bigserial primary key,
  league_id uuid references leagues on delete cascade,
  slot int,
  who text not null,
  msg text not null,
  at timestamptz not null default now(),
  media bigint                         -- a picture or GIF in chat_media
);
create index if not exists chat_league on chat (league_id, id);
alter table chat add column if not exists media bigint;
create table if not exists adp_mock (                                -- human picks from mock drafts, for ADP
  id bigserial primary key,
  player_id text not null,
  n int not null,
  teams int not null,
  at timestamptz not null default now()
);
create table if not exists week_scores (
  league_id uuid references leagues on delete cascade,
  week int not null,
  slot int not null,
  sport text not null,
  pts numeric not null,
  final boolean not null default false,
  lineup jsonb,
  updated_at timestamptz not null default now(),
  primary key (league_id, week, slot, sport)
);

alter table leagues enable row level security;
alter table league_secrets enable row level security;
alter table teams enable row level security;
alter table team_secrets enable row level security;
alter table picks enable row level security;
alter table holdings enable row level security;
alter table writeins enable row level security;
alter table claims enable row level security;
alter table trades enable row level security;
alter table week_scores enable row level security;
alter table admin_secrets enable row level security;
alter table chat enable row level security;
alter table adp_mock enable row level security;

-- 8-character codes without look-alike characters (no 0/O, 1/I/L).
create or replace function ql_code() returns text language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + (get_byte(b, i) % 31), 1), '')
  from (select uuid_send(gen_random_uuid()) b) x, generate_series(0, 7) i
$$;
create or replace function ql_team(p_code text) returns team_secrets language sql stable security definer set search_path = quad as $$
  select * from team_secrets where code = upper(trim(p_code))
$$;
create or replace function ql_commish(p_code text) returns uuid language sql stable security definer set search_path = quad as $$
  select league_id from league_secrets where commish_code = upper(trim(p_code))
$$;
-- does team `p_slot` hold the player right now (and isn't already letting him go)?
create or replace function ql_holds(lid uuid, p_slot int, pid text) returns boolean language sql stable security definer set search_path = quad as $$
  select exists (select 1 from holdings where league_id = lid and slot = p_slot and player_id = pid and (since is null or since <= now()) and until is null)
$$;
create or replace function ql_owned(lid uuid, pid text) returns boolean language sql stable security definer set search_path = quad as $$
  select exists (select 1 from holdings where league_id = lid and player_id = pid and (until is null or until > now()))
$$;

-- Who is on the clock: the oldest earned coach pick if any, else the next pick in the snake order.
create or replace function ql_clock(lid uuid) returns json language plpgsql stable security definer set search_path = quad as $$
declare lg leagues; np int;
begin
  select * into lg from leagues where id = lid;
  -- "after" coach bonus: the coach rounds are part of the order, so every pick counts
  select count(*) into np from picks where league_id = lid and (kind = 'player' or lg.settings->>'coachMode' = 'after');
  if np >= array_length(lg.plan, 1) then return json_build_object('slot', null, 'np', np, 'done', true); end if;
  return json_build_object('slot', lg.plan[np + 1], 'np', np, 'done', false);
end $$;
-- The draft is over when every snake pick is made and every earned coach pick is taken.
create or replace function ql_done(lid uuid) returns boolean language sql stable security definer set search_path = quad as $$
  select (ql_clock(lid)->>'done')::boolean and jsonb_array_length((select owed from leagues where id = lid)) = 0
$$;

create or replace function create_league(p_name text, p_settings jsonb, p_plan int[], p_clock numeric,
                                         p_pause boolean, p_start timestamptz)
returns json language plpgsql security definer set search_path = quad as $$
declare lid uuid; cc text; t int; nteams int := (p_settings->>'teams')::int; codes json; budget int := coalesce((p_settings->'tx'->>'faab')::int, 0);
begin
  if nteams is null or nteams < 2 or nteams > 16 then raise exception 'Teams must be 2-16.'; end if;
  if p_clock is null or p_clock < 0.25 or p_clock > 72 then raise exception 'Pick clock must be 15 minutes to 72 hours.'; end if;
  if array_length(p_plan, 1) is null or array_length(p_plan, 1) > 2000 then raise exception 'Bad draft order.'; end if;
  if budget < 0 or budget > 100000 then raise exception 'FAAB budget must be 0-100,000.'; end if;
  insert into leagues (name, settings, plan, clock_hours, pause_overnight, draft_start, clock_from)
    values (left(coalesce(nullif(trim(p_name), ''), 'Quad League'), 60), p_settings, p_plan, p_clock, coalesce(p_pause, true), p_start, p_start)
    returning id into lid;
  cc := ql_code();
  insert into league_secrets values (lid, cc);
  for t in 0 .. nteams - 1 loop
    insert into teams (league_id, slot, name, faab) values (lid, t, 'Team ' || (t + 1), budget);
    insert into team_secrets values (ql_code(), lid, t);
  end loop;
  select json_agg(json_build_object('slot', slot, 'code', code) order by slot) into codes from team_secrets where league_id = lid;
  return json_build_object('league_id', lid, 'commish_code', cc, 'teams', codes);
end $$;

create or replace function whoami(p_code text) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(
    (select json_build_object('league_id', league_id, 'slot', slot, 'commish', false) from team_secrets where code = upper(trim(p_code))),
    (select json_build_object('league_id', league_id, 'slot', null, 'commish', true) from league_secrets where commish_code = upper(trim(p_code))),
    (select json_build_object('admin', true) from admin_secrets where code = upper(trim(p_code))))
$$;

-- When the pick on the clock is due: the same rule as clock.js (overnight pause = midnight-8am Eastern doesn't count).
create or replace function ql_deadline(lid uuid) returns timestamptz language plpgsql stable security definer set search_path = quad as $$
declare lg leagues; t timestamptz; left_ interval; loc timestamp; seg interval; g int := 0;
begin
  select * into lg from leagues where id = lid;
  t := case when exists (select 1 from picks where league_id = lid) then lg.clock_from else greatest(lg.clock_from, lg.draft_start) end;
  left_ := make_interval(secs => lg.clock_hours * 3600);
  if not lg.pause_overnight then return t + left_; end if;
  while left_ > interval '0' and g < 200 loop
    g := g + 1; loc := t at time zone 'America/New_York';
    if extract(hour from loc) < 8 then t := (date_trunc('day', loc) + interval '8 hours') at time zone 'America/New_York'; continue; end if;
    seg := least((date_trunc('day', loc) + interval '1 day') - loc, left_);
    t := t + seg; left_ := left_ - seg;
  end loop;
  return t;
end $$;
revoke all on function ql_deadline(uuid) from public, anon, authenticated;

-- Everything the site shows. Waiver bids stay private until processed.
create or replace function league_state(p_league uuid) returns json language sql stable security definer set search_path = quad as $$
  select json_build_object(
    'now', now(),
    'league', (select json_build_object('id', id, 'name', name, 'settings', settings, 'plan', plan, 'clock_hours', clock_hours,
                 'pause_overnight', pause_overnight, 'draft_start', draft_start, 'clock_from', clock_from, 'paused', paused, 'owed', owed)
               from leagues where id = p_league),
    -- an auto-drafting team's queue is shared with league members' browsers so any of them can make its pick
    'teams', (select coalesce(json_agg(json_build_object('slot', slot, 'name', name, 'owner', owner, 'av', avatar_v, 'auto', auto, 'faab', faab, 'aq', case when auto <> 'off' or (slot = (ql_clock(p_league)->>'slot')::int and now() > ql_deadline(p_league)) then queue end) order by slot), '[]') from teams where league_id = p_league),
    'picks', (select coalesce(json_agg(json_build_object('n', n, 'slot', slot, 'id', player_id, 'at', made_at, 'auto', auto, 'kind', kind) order by n), '[]') from picks where league_id = p_league),
    -- during the draft, rosters are just the picks, so holdings are only sent once it's over (keeps polling light)
    'holdings', case when ql_done(p_league) then (select coalesce(json_agg(json_build_object('slot', slot, 'id', player_id, 'since', since, 'until', until, 'how', how)), '[]') from holdings where league_id = p_league) else '[]'::json end,
    'claims', (select coalesce(json_agg(json_build_object('id', id, 'slot', slot, 'add', add_id, 'drop', drop_id, 'bid', bid, 'status', status, 'note', note, 'exec_at', exec_at, 'at', processed_at) order by processed_at desc), '[]')
               from claims where league_id = p_league and status in ('won', 'lost', 'failed')),
    'trades', (select coalesce(json_agg(json_build_object('id', id, 'from', from_slot, 'to', to_slot, 'give', give, 'get', get, 'status', status, 'note', note, 'at', created_at, 'decided', decided_at) order by created_at desc), '[]')
               from trades where league_id = p_league),
    'writeins', (select coalesce(json_agg(player order by created_at), '[]') from writeins where league_id = p_league),
    'pickowners', (select coalesce(json_agg(json_build_object('pick', pick, 'slot', slot)), '[]') from pick_owner where league_id = p_league),
    'scores', (select coalesce(json_agg(json_build_object('w', week, 'slot', slot, 'sport', sport, 'pts', pts, 'final', final)), '[]') from week_scores where league_id = p_league))
$$;
-- A tiny fingerprint of the league; the site polls this and only downloads league_state when it changes.
create or replace function league_rev(p_league uuid) returns text language sql stable security definer set search_path = quad as $$
  select md5(concat_ws('|',
    (select count(*) || ':' || coalesce(max(n), -1) from picks where league_id = p_league),
    (select count(*) || ':' || coalesce(max(id), 0) || ':' || count(until) from holdings where league_id = p_league),
    (select count(*) || ':' || coalesce(max(processed_at)::text, '') from claims where league_id = p_league and status <> 'pending'),
    (select coalesce(string_agg(id || status, ',' order by id), '') from trades where league_id = p_league),
    (select count(*) from writeins where league_id = p_league),
    (select count(*) || ':' || coalesce(string_agg(pick || slot, ',' order by pick), '') from pick_owner where league_id = p_league),
    (select count(*) || ':' || coalesce(max(updated_at)::text, '') from week_scores where league_id = p_league),
    (select concat_ws(',', name, clock_hours, pause_overnight, draft_start, clock_from, paused, owed::text) from leagues where id = p_league),
    (select string_agg(concat_ws(',', name, auto, faab, owner, avatar_v), ';' order by slot) from teams where league_id = p_league)))
$$;
-- One team's lineup detail for a week (kept out of league_state to keep it small).
create or replace function week_detail(p_league uuid, p_week int) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('slot', slot, 'sport', sport, 'pts', pts, 'final', final, 'lineup', lineup)), '[]') from week_scores where league_id = p_league and week = p_week
$$;

create or replace function my_team(p_code text) returns json language sql stable security definer set search_path = quad as $$
  select json_build_object('league_id', t.league_id, 'slot', t.slot, 'name', t.name, 'auto', t.auto, 'queue', t.queue, 'watch', t.watch, 'faab', t.faab,
    'claims', (select coalesce(json_agg(json_build_object('id', c.id, 'add', c.add_id, 'drop', c.drop_id, 'bid', c.bid, 'status', c.status, 'note', c.note) order by c.id), '[]')
               from claims c where c.league_id = t.league_id and c.slot = t.slot and c.status = 'pending'))
  from team_secrets s join teams t using (league_id, slot) where s.code = upper(trim(p_code))
$$;

-- Internal: record the next snake pick for the team on the clock. Locks the league row so two picks
-- can't race. p_expect = how many snake picks the caller saw (refused if the draft moved on).
-- p_completes: the sport whose starting lineup this pick fills (the site works that out from
-- positions); with the coaches package it earns that team a free coach pick in that sport.
create or replace function ql_insert_pick(lid uuid, p_slot int, p_player text, p_auto boolean, p_expect int, p_completes text)
returns json language plpgsql security definer set search_path = quad as $$
declare lg leagues; n int; ck json; sp text := split_part(p_player, ':', 1); nmain int;
begin
  select * into lg from leagues where id = lid for update;
  if not found then raise exception 'No such league.'; end if;
  ck := ql_clock(lid);
  if p_expect is not null and p_expect <> (ck->>'np')::int then raise exception 'The draft moved on; refresh.'; end if;
  if (ck->>'done')::boolean then raise exception 'The draft is over.'; end if;
  if (ck->>'slot')::int <> p_slot then raise exception 'It is not your pick.'; end if;
  if p_player is null or length(p_player) > 120 or p_player !~ '^(NFL|NBA|NHL|MLB):' then raise exception 'Bad player.'; end if;
  -- "after" coach bonus: once the main rounds are done, the remaining rounds are coach picks, one per sport
  if lg.settings->>'coachMode' = 'after' then
    nmain := coalesce((lg.settings->>'mainPicks')::int, array_length(lg.plan, 1) - 4 * (lg.settings->>'teams')::int);
    if (ck->>'np')::int >= nmain then
      if p_player not like '%:coach:%' then raise exception 'These are the coach rounds: pick a coach.'; end if;
      if exists (select 1 from picks where league_id = lid and slot = p_slot and kind = 'coach' and player_id like sp || ':%') then
        raise exception 'You already have a % coach.', sp; end if;
      if exists (select 1 from picks where league_id = lid and player_id = p_player) then raise exception 'That coach was already taken.'; end if;
      select count(*) into n from picks where league_id = lid;
      insert into picks (league_id, n, slot, player_id, auto, kind) values (lid, n, p_slot, p_player, p_auto, 'coach');
      insert into holdings (league_id, slot, player_id, since, until, how) values (lid, p_slot, p_player, null, null, 'draft');
      update leagues set clock_from = now() where id = lid;
      return json_build_object('ok', true, 'n', n);
    end if;
    if p_player like '%:coach:%' then raise exception 'Coaches are picked in the rounds after the main draft.'; end if;
  end if;
  if p_player like '%:coach:%' then raise exception 'Coaches are free picks you get when you fill a lineup.'; end if;
  if exists (select 1 from picks where league_id = lid and player_id = p_player) then raise exception 'He was already taken.'; end if;
  select count(*) into n from picks where league_id = lid;
  insert into picks (league_id, n, slot, player_id, auto, kind, earns) values (lid, n, p_slot, p_player, p_auto, 'player', case when p_completes = sp then sp end);
  insert into holdings (league_id, slot, player_id, since, until, how) values (lid, p_slot, p_player, null, null, 'draft');
  if coalesce((lg.settings->>'coaches')::boolean, false) and coalesce(lg.settings->>'coachMode', 'earned') = 'earned' and p_completes = sp
     and not exists (select 1 from picks where league_id = lid and slot = p_slot and kind = 'coach' and player_id like sp || ':%')
     and not exists (select 1 from jsonb_array_elements(lg.owed) o where (o->>'slot')::int = p_slot and o->>'sport' = sp)
     and (select count(*) from picks where league_id = lid and slot = p_slot and kind = 'player' and player_id like sp || ':%') >= 9 then
    update leagues set owed = owed || jsonb_build_array(jsonb_build_object('slot', p_slot, 'sport', sp, 'n', n, 'at', now())) where id = lid;
  end if;
  update leagues set clock_from = now() where id = lid;
  update teams set queue = array_remove(queue, p_player), watch = array_remove(watch, p_player) where league_id = lid;
  return json_build_object('ok', true, 'n', n);
end $$;
-- Internal: a free coach pick. Doesn't use a turn or touch the pick clock. Within a sport, the team
-- that filled its lineup first picks its coach first.
create or replace function ql_insert_coach(lid uuid, p_slot int, p_coach text, p_auto boolean)
returns json language plpgsql security definer set search_path = quad as $$
declare lg leagues; sp text := split_part(p_coach, ':', 1); first jsonb; n int;
begin
  select * into lg from leagues where id = lid for update;
  if p_coach not like '%:coach:%' then raise exception 'Pick a coach.'; end if;
  select o into first from jsonb_array_elements(lg.owed) o where o->>'sport' = sp order by (o->>'n')::int limit 1;
  if first is null or not exists (select 1 from jsonb_array_elements(lg.owed) o where (o->>'slot')::int = p_slot and o->>'sport' = sp) then
    raise exception 'No % coach pick owed to that team.', sp; end if;
  if (first->>'slot')::int <> p_slot then raise exception 'Another team filled its % lineup first and picks its coach first.', sp; end if;
  if exists (select 1 from picks where league_id = lid and player_id = p_coach) then raise exception 'That coach was already taken.'; end if;
  select count(*) into n from picks where league_id = lid;
  insert into picks (league_id, n, slot, player_id, auto, kind) values (lid, n, p_slot, p_coach, p_auto, 'coach');
  insert into holdings (league_id, slot, player_id, since, until, how) values (lid, p_slot, p_coach, null, null, 'draft');
  update leagues set owed = coalesce((select jsonb_agg(o order by (o->>'n')::int) from jsonb_array_elements(owed) o where not ((o->>'slot')::int = p_slot and o->>'sport' = sp)), '[]') where id = lid;
  return json_build_object('ok', true, 'n', n);
end $$;
create or replace function make_coach_pick(p_code text, p_coach text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code);
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  return ql_insert_coach(s.league_id, s.slot, p_coach, false);
end $$;
-- A league member's browser may take the coach for a team on full auto-draft.
create or replace function auto_coach_for(p_code text, p_slot int, p_coach text) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := coalesce((ql_team(p_code)).league_id, ql_commish(p_code));
begin
  if lid is null then raise exception 'Unknown code.'; end if;
  if (select auto from teams where league_id = lid and slot = p_slot) <> 'full' then raise exception 'That team is not on full auto-draft.'; end if;
  return ql_insert_coach(lid, p_slot, p_coach, true);
end $$;
create or replace function commish_coach_pick(p_code text, p_slot int, p_coach text) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code);
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  return ql_insert_coach(lid, p_slot, p_coach, false);
end $$;
create or replace function job_coach_pick(p_league uuid, p_slot int, p_coach text) returns json
language plpgsql security definer set search_path = quad as $$
begin
  return ql_insert_coach(p_league, p_slot, p_coach, true);
end $$;

create or replace function make_pick(p_code text, p_player text, p_n int, p_completes text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lg leagues;
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  select * into lg from leagues where id = s.league_id;
  if lg.paused then raise exception 'The commissioner has paused the draft.'; end if;
  if now() < lg.draft_start then raise exception 'The draft has not started yet.'; end if;
  return ql_insert_pick(s.league_id, s.slot, p_player, false, p_n, p_completes);
end $$;

-- Any league member's browser may make the pick for a team on the clock that has auto-draft
-- on, so the draft keeps moving between job runs. Queue-only teams: only from their queue.
create or replace function auto_pick_for(p_code text, p_player text, p_n int, p_completes text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lid uuid; lg leagues; tm teams; ck json;
begin
  lid := coalesce(s.league_id, ql_commish(p_code));
  if lid is null then raise exception 'Unknown code.'; end if;
  select * into lg from leagues where id = lid;
  if lg.paused or now() < lg.draft_start then raise exception 'The draft is not running.'; end if;
  ck := ql_clock(lid);
  if (ck->>'done')::boolean then raise exception 'The draft is over.'; end if;
  select * into tm from teams where league_id = lid and slot = (ck->>'slot')::int;
  -- any league member's browser may also make the pick once the clock has run out (the GitHub job is only a backup)
  if now() < ql_deadline(lid) + interval '1 minute' then
    if tm.auto = 'off' then raise exception 'That team is not on auto-draft.'; end if;
    if tm.auto = 'queue' and not (p_player = any(tm.queue)) then raise exception 'Queue auto-draft only takes queued players.'; end if;
  end if;
  return ql_insert_pick(lid, tm.slot, p_player, true, p_n, p_completes);
end $$;

create or replace function set_team(p_code text, p_name text, p_auto text, p_queue text[], p_watch text[]) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code);
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  if coalesce(array_length(p_queue, 1), 0) > 300 or coalesce(array_length(p_watch, 1), 0) > 300 then raise exception 'List is too long.'; end if;
  if p_auto is not null and p_auto not in ('off', 'queue', 'full') then raise exception 'Bad auto-draft setting.'; end if;
  update teams set name = coalesce(left(nullif(trim(p_name), ''), 28), name), auto = coalesce(p_auto, auto),
                   queue = coalesce(p_queue, queue), watch = coalesce(p_watch, watch)
    where league_id = s.league_id and slot = s.slot;
  return my_team(p_code);
end $$;

create or replace function add_writein(p_code text, p_player jsonb) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lid uuid; pid text := p_player->>'id';
begin
  lid := coalesce(s.league_id, ql_commish(p_code));
  if lid is null then raise exception 'Unknown code.'; end if;
  if pid is null or pid !~ '^(NFL|NBA|NHL|MLB):' or length(pid) > 80 or length(p_player::text) > 2000 then raise exception 'Bad prospect.'; end if;
  insert into writeins (league_id, id, player, added_by) values (lid, pid, p_player, s.slot) on conflict (league_id, id) do nothing;
  return json_build_object('ok', true);
end $$;
create or replace function remove_writein(p_code text, p_id text) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := coalesce((ql_team(p_code)).league_id, ql_commish(p_code));
begin
  if lid is null then raise exception 'Unknown code.'; end if;
  if exists (select 1 from holdings where league_id = lid and player_id = p_id) then raise exception 'He is on a roster.'; end if;
  delete from writeins where league_id = lid and id = p_id;
  return json_build_object('ok', true);
end $$;

-- ---------- transactions (when the league has them) ----------
create or replace function submit_claim(p_code text, p_add text, p_drop text, p_bid int) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lg leagues; mode text; tm teams;
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  select * into lg from leagues where id = s.league_id; mode := coalesce(lg.settings->'tx'->>'mode', 'none');
  if mode not in ('waivers', 'both') then raise exception 'This league has no waivers.'; end if;
  if not ql_done(s.league_id) then raise exception 'Waivers open when the draft is done.'; end if;
  p_drop := coalesce(p_drop, '');
  if p_add !~ '^(NFL|NBA|NHL|MLB):' or p_add like '%:coach:%' or p_drop like '%:coach:%' then raise exception 'Coaches can''t be added or dropped.'; end if;
  if ql_owned(s.league_id, p_add) then raise exception 'He is on a roster.'; end if;
  if p_drop = '' then
    -- add without a drop: only into an open roster spot (roster size = what the team drafted)
    if ql_roster_count(s.league_id, s.slot) + (select count(*) from claims where league_id = s.league_id and slot = s.slot and status = 'pending' and drop_id = '')
       >= (select count(*) from picks where league_id = s.league_id and slot = s.slot and kind = 'player') then
      raise exception 'Your roster is full: pick someone to drop.'; end if;
  elsif not ql_holds(s.league_id, s.slot, p_drop) then raise exception 'You don''t hold the player you are dropping.'; end if;
  select * into tm from teams where league_id = s.league_id and slot = s.slot;
  if coalesce(p_bid, 0) < 0 or (lg.settings->'tx'->>'waiver' = 'faab' and coalesce(p_bid, 0) > tm.faab) then raise exception 'Bid is more than you have left.'; end if;
  if (select count(*) from claims where league_id = s.league_id and slot = s.slot and status = 'pending') >= 20 then raise exception 'Twenty pending claims at most.'; end if;
  if exists (select 1 from claims where league_id = s.league_id and slot = s.slot and status = 'pending' and add_id = p_add and drop_id = p_drop) then
    raise exception 'You already have that claim in.'; end if;
  insert into claims (league_id, slot, add_id, drop_id, bid) values (s.league_id, s.slot, p_add, p_drop,
    case when lg.settings->'tx'->>'waiver' = 'faab' then coalesce(p_bid, 0) else 0 end);
  return my_team(p_code);
end $$;
create or replace function cancel_claim(p_code text, p_id bigint) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code);
begin
  update claims set status = 'cancelled', processed_at = now() where id = p_id and league_id = s.league_id and slot = s.slot and status = 'pending';
  return my_team(p_code);
end $$;
create or replace function propose_trade(p_code text, p_to int, p_give text[], p_get text[]) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lg leagues; x text;
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  select * into lg from leagues where id = s.league_id;
  if coalesce(lg.settings->'tx'->>'mode', 'none') not in ('trades', 'both') then raise exception 'This league has no trades.'; end if;
  if not ql_done(s.league_id) then raise exception 'Trades open when the draft is done.'; end if;
  if p_to = s.slot or not exists (select 1 from teams where league_id = s.league_id and slot = p_to) then raise exception 'Pick another team.'; end if;
  if coalesce(array_length(p_give, 1), 0) = 0 or coalesce(array_length(p_give, 1), 0) <> coalesce(array_length(p_get, 1), 0) or array_length(p_give, 1) > 5 then
    raise exception 'Trades are 1-5 players each way, the same number each way.'; end if;
  if exists (select 1 from unnest(p_give || p_get) u(pid) where u.pid like '%:coach:%') then raise exception 'Coaches can''t be traded.'; end if;
  foreach x in array p_give loop if not ql_holds(s.league_id, s.slot, x) then raise exception 'You don''t hold %.', split_part(x, ':', 2); end if; end loop;
  foreach x in array p_get loop if not ql_holds(s.league_id, p_to, x) then raise exception 'They don''t hold %.', split_part(x, ':', 2); end if; end loop;
  insert into trades (league_id, from_slot, to_slot, give, get) values (s.league_id, s.slot, p_to, p_give, p_get);
  return json_build_object('ok', true);
end $$;
create or replace function answer_trade(p_code text, p_id bigint, p_answer text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); tr trades;
begin
  select * into tr from trades where id = p_id and league_id = s.league_id and status = 'proposed';
  if not found then raise exception 'That offer is no longer open.'; end if;
  if p_answer = 'cancel' and tr.from_slot = s.slot then update trades set status = 'cancelled', decided_at = now() where id = p_id;
  elsif p_answer in ('accept', 'reject') and tr.to_slot = s.slot then
    update trades set status = case when p_answer = 'accept' then 'accepted' else 'rejected' end, decided_at = now() where id = p_id;
  else raise exception 'You can''t do that to this offer.'; end if;
  return json_build_object('ok', true);
end $$;

-- ---------- commissioner ----------
create or replace function commish_codes(p_code text) returns json language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code);
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  return (select json_agg(json_build_object('slot', s.slot, 'code', s.code, 'name', t.name) order by s.slot)
          from team_secrets s join teams t using (league_id, slot) where s.league_id = lid);
end $$;
create or replace function commish_update(p_code text, p_patch jsonb) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code); lg leagues;
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  select * into lg from leagues where id = lid for update;
  update leagues set
    name = coalesce(left(nullif(trim(p_patch->>'name'), ''), 60), name),
    clock_hours = coalesce((p_patch->>'clock_hours')::numeric, clock_hours),
    pause_overnight = coalesce((p_patch->>'pause_overnight')::boolean, pause_overnight),
    draft_start = coalesce((p_patch->>'draft_start')::timestamptz, draft_start),
    paused = coalesce((p_patch->>'paused')::boolean, paused),
    clock_from = case when (p_patch->>'paused')::boolean is false and lg.paused then now()
                      when p_patch ? 'draft_start' and not exists (select 1 from picks where league_id = lid) then (p_patch->>'draft_start')::timestamptz
                      else clock_from end
  where id = lid;
  if p_patch ? 'team_names' then
    update teams t set name = left(nullif(trim(x.value), ''), 28)
      from jsonb_each_text(p_patch->'team_names') x where t.league_id = lid and t.slot = x.key::int and nullif(trim(x.value), '') is not null;
  end if;
  return json_build_object('ok', true);
end $$;
create or replace function commish_undo(p_code text) returns json language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code); last picks; earn picks;
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  perform 1 from leagues where id = lid for update;
  select * into last from picks where league_id = lid and kind <> 'keeper' order by n desc limit 1;
  if not found then raise exception 'No picks to undo.'; end if;
  if exists (select 1 from holdings where league_id = lid and how not in ('draft', 'keep')) then raise exception 'Moves have been made since the draft; undo is closed.'; end if;
  delete from picks where league_id = lid and n = last.n;
  delete from holdings where league_id = lid and player_id = last.player_id and how = 'draft';
  if last.kind = 'coach' and (select settings->>'coachMode' from leagues where id = lid) = 'after' then
    update leagues set clock_from = now() where id = lid;   -- a coach round pick: just back on the clock
  elsif last.kind = 'coach' then         -- the coach pick is owed again, in its original place in line
    select * into earn from picks where league_id = lid and slot = last.slot and earns = split_part(last.player_id, ':', 1);
    update leagues set owed = (select jsonb_agg(o order by (o->>'n')::int) from jsonb_array_elements(owed || jsonb_build_array(
      jsonb_build_object('slot', last.slot, 'sport', split_part(last.player_id, ':', 1), 'n', earn.n, 'at', now()))) o) where id = lid;
  else
    if last.earns is not null then       -- the lineup isn't full any more: no coach pick owed, and any coach taken goes back
      update leagues set owed = coalesce((select jsonb_agg(o order by (o->>'n')::int) from jsonb_array_elements(owed) o where (o->>'n')::int <> last.n), '[]') where id = lid;
      delete from holdings where league_id = lid and how = 'draft' and player_id in (select player_id from picks where league_id = lid and slot = last.slot and kind = 'coach' and player_id like last.earns || ':%');
      delete from picks where league_id = lid and slot = last.slot and kind = 'coach' and player_id like last.earns || ':%';
    end if;
    update leagues set clock_from = now() where id = lid;
  end if;
  return json_build_object('ok', true, 'undone', last.n);
end $$;
create or replace function commish_pick(p_code text, p_player text, p_n int, p_completes text) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code); ck json;
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  ck := ql_clock(lid);
  if (ck->>'done')::boolean then raise exception 'The draft is over.'; end if;
  return ql_insert_pick(lid, (ck->>'slot')::int, p_player, false, p_n, p_completes);
end $$;
create or replace function commish_trade(p_code text, p_id bigint, p_answer text) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code);
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  update trades set status = 'rejected', note = 'vetoed by the commissioner', decided_at = now()
    where id = p_id and league_id = lid and status in ('proposed', 'accepted') and p_answer = 'veto';
  return json_build_object('ok', true);
end $$;

-- ---------- jobs (service key only) ----------
create or replace function job_auto_pick(p_league uuid, p_player text, p_n int, p_completes text) returns json
language plpgsql security definer set search_path = quad as $$
declare ck json := ql_clock(p_league);
begin
  return ql_insert_pick(p_league, (ck->>'slot')::int, p_player, true, p_n, p_completes);
end $$;
create or replace function job_leagues() returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('id', l.id, 'name', l.name, 'settings', l.settings, 'plan', l.plan, 'clock_hours', l.clock_hours,
      'pause_overnight', l.pause_overnight, 'draft_start', l.draft_start, 'clock_from', l.clock_from, 'paused', l.paused, 'owed', l.owed,
      'picks', (select coalesce(json_agg(json_build_object('n', n, 'slot', slot, 'id', player_id, 'kind', kind) order by n), '[]') from picks p where p.league_id = l.id),
      'holdings', (select coalesce(json_agg(json_build_object('hid', id, 'slot', slot, 'id', player_id, 'since', since, 'until', until)), '[]') from holdings h where h.league_id = l.id),
      'claims', (select coalesce(json_agg(json_build_object('id', id, 'slot', slot, 'add', add_id, 'drop', drop_id, 'bid', bid, 'at', created_at) order by id), '[]') from claims c where c.league_id = l.id and c.status = 'pending'),
      'trades', (select coalesce(json_agg(json_build_object('id', id, 'from', from_slot, 'to', to_slot, 'give', give, 'get', get, 'decided', decided_at) order by decided_at), '[]') from trades t where t.league_id = l.id and t.status = 'accepted'),
      'writeins', (select coalesce(json_agg(player), '[]') from writeins w where w.league_id = l.id),
      'scores', (select coalesce(json_agg(json_build_object('w', week, 'slot', slot, 'sport', sport, 'pts', pts)), '[]') from week_scores s where s.league_id = l.id),
      'teams', (select coalesce(json_agg(json_build_object('slot', slot, 'auto', auto, 'queue', queue, 'faab', faab) order by slot), '[]') from teams t where t.league_id = l.id))), '[]')
  from leagues l
$$;
-- Apply a batch of roster operations decided by the transactions job, atomically.
create or replace function job_apply(p_league uuid, p_ops jsonb) returns json
language plpgsql security definer set search_path = quad as $$
declare o jsonb; k int := 0;
begin
  perform 1 from leagues where id = p_league for update;
  for o in select * from jsonb_array_elements(p_ops) loop
    k := k + 1;
    case o->>'op'
      when 'end' then
        update holdings set until = (o->>'at')::timestamptz where league_id = p_league and slot = (o->>'slot')::int and player_id = o->>'id' and until is null;
        if not found then raise exception 'op %: % is not held by slot %', k, o->>'id', o->>'slot'; end if;
      when 'start' then
        if exists (select 1 from holdings where league_id = p_league and player_id = o->>'id' and (until is null or until > (o->>'at')::timestamptz)) then
          raise exception 'op %: % is already held', k, o->>'id'; end if;
        insert into holdings (league_id, slot, player_id, since, until, how) values (p_league, (o->>'slot')::int, o->>'id', (o->>'at')::timestamptz, null, o->>'how');
      when 'faab' then update teams set faab = faab - (o->>'spend')::int where league_id = p_league and slot = (o->>'slot')::int;
      when 'claim' then update claims set status = o->>'status', note = o->>'note', exec_at = (o->>'exec_at')::timestamptz, processed_at = now() where id = (o->>'cid')::bigint and league_id = p_league;
      when 'trade' then update trades set status = o->>'status', note = o->>'note', done_at = now() where id = (o->>'tid')::bigint and league_id = p_league;
      else raise exception 'op %: unknown', k;
    end case;
  end loop;
  return json_build_object('ok', true, 'ops', k);
end $$;
-- Full recompute: replaces every score row of the league (p_first = true on the first batch).
create or replace function job_write_scores(p_league uuid, p_rows jsonb, p_first boolean) returns json
language plpgsql security definer set search_path = quad as $$
begin
  if p_first then delete from week_scores where league_id = p_league; end if;
  insert into week_scores (league_id, week, slot, sport, pts, final, lineup)
    select p_league, (r->>'w')::int, (r->>'slot')::int, r->>'sport', (r->>'pts')::numeric, coalesce((r->>'final')::boolean, false), r->'lineup' from jsonb_array_elements(p_rows) r
  on conflict (league_id, week, slot, sport) do update set pts = excluded.pts, final = excluded.final, lineup = excluded.lineup, updated_at = now();
  return json_build_object('ok', true, 'rows', jsonb_array_length(p_rows));
end $$;

-- Who may call what: the site (public key) gets the player-facing functions; jobs need the secret key.
revoke all on function ql_team(text), ql_commish(text), ql_holds(uuid, int, text), ql_owned(uuid, text), ql_insert_pick(uuid, int, text, boolean, int, text), ql_insert_coach(uuid, int, text, boolean), ql_clock(uuid), ql_done(uuid),
  job_auto_pick(uuid, text, int, text), job_coach_pick(uuid, int, text), job_leagues(), job_apply(uuid, jsonb), job_write_scores(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function job_auto_pick(uuid, text, int, text), job_coach_pick(uuid, int, text), job_leagues(), job_apply(uuid, jsonb), job_write_scores(uuid, jsonb, boolean) to service_role;
grant execute on function create_league(text, jsonb, int[], numeric, boolean, timestamptz), whoami(text), league_state(uuid), week_detail(uuid, int), my_team(text),
  make_pick(text, text, int, text), auto_pick_for(text, text, int, text), make_coach_pick(text, text), auto_coach_for(text, int, text), commish_coach_pick(text, int, text), set_team(text, text, text, text[], text[]), add_writein(text, jsonb), remove_writein(text, text),
  submit_claim(text, text, text, int), cancel_claim(text, bigint), propose_trade(text, int, text[], text[]), answer_trade(text, bigint, text),
  commish_codes(text), commish_update(text, jsonb), commish_undo(text), commish_pick(text, text, int, text), commish_trade(text, bigint, text) to anon, authenticated;
grant execute on function league_rev(uuid) to anon, authenticated;


-- ---------- league chat ----------
drop function if exists chat_post(text, text);
create or replace function chat_post(p_code text, p_msg text, p_media text default null) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lid uuid; nm text; m text := left(trim(coalesce(p_msg, '')), 500); mid bigint;
begin
  if m = '' and p_media is null then raise exception 'Type a message.'; end if;
  if s.code is not null then lid := s.league_id; select name into nm from teams where league_id = lid and slot = s.slot;
  else lid := ql_commish(p_code); nm := 'Commissioner'; end if;
  if lid is null then raise exception 'Unknown code.'; end if;
  if (select count(*) from chat where league_id = lid and at > now() - interval '1 minute') >= 30 then raise exception 'Slow down a little.'; end if;
  if p_media is not null then
    if p_media !~ '^data:image/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/=]+$' then raise exception 'That file isn''t a picture or GIF.'; end if;
    if length(p_media) > 4200000 then raise exception 'That file is too big (3 MB max).'; end if;
    if (select count(*) from chat_media where league_id = lid and at > now() - interval '1 hour') >= 60 then raise exception 'Too many pictures this hour.'; end if;
    insert into chat_media (league_id, mime, data) values (lid, substring(p_media from '^data:([a-z/]+);'), p_media) returning id into mid;
  end if;
  insert into chat (league_id, slot, who, msg, media) values (lid, s.slot, nm, m, mid);
  return json_build_object('ok', true);
end $$;
create or replace function chat_list(p_league uuid, p_after bigint) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('id', id, 'slot', slot, 'who', who, 'msg', msg, 'at', at, 'media', media) order by id), '[]')
  from (select * from chat where league_id = p_league and id > coalesce(p_after, 0) order by id desc limit 200) x
$$;

-- ---------- draft order (commissioner, before the first pick) ----------
create or replace function commish_set_order(p_code text, p_order int[], p_plan int[]) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code); lg leagues; T int;
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  select * into lg from leagues where id = lid for update;
  if exists (select 1 from picks where league_id = lid) then raise exception 'The draft has started; the order is locked.'; end if;
  T := (lg.settings->>'teams')::int;
  if array_length(p_order, 1) <> T or (select array_agg(x order by x) from unnest(p_order) x) <> (select array_agg(i) from generate_series(0, T - 1) i) then
    raise exception 'Bad draft order.'; end if;
  if array_length(p_plan, 1) <> array_length(lg.plan, 1)
     or (select array_agg(x order by x) from unnest(p_plan) x) <> (select array_agg(x order by x) from unnest(lg.plan) x) then raise exception 'Bad draft order.'; end if;
  update leagues set plan = p_plan, settings = jsonb_set(settings, '{order}', to_jsonb(p_order)) where id = lid;
  return json_build_object('ok', true);
end $$;

-- ---------- deleting a league ----------
create or replace function commish_delete_league(p_code text) returns json
language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code);
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  delete from leagues where id = lid;                 -- everything else goes with it (on delete cascade)
  return json_build_object('ok', true);
end $$;

-- ---------- site admin ----------
create or replace function ql_admin(p_code text) returns boolean language sql stable security definer set search_path = quad as $$
  select exists (select 1 from admin_secrets where code = upper(trim(p_code)))
$$;
create or replace function admin_leagues(p_code text) returns json
language plpgsql security definer set search_path = quad as $$
begin
  if not ql_admin(p_code) then raise exception 'Not the admin code.'; end if;
  return (select coalesce(json_agg(json_build_object('id', l.id, 'name', l.name, 'created', l.created_at, 'teams', (l.settings->>'teams')::int, 'draft_start', l.draft_start,
      'picks', (select count(*) from picks p where p.league_id = l.id), 'total', array_length(l.plan, 1), 'commish_code', s.commish_code,
      'team_names', (select json_agg(name order by slot) from teams t where t.league_id = l.id)) order by l.created_at desc), '[]')
    from leagues l join league_secrets s on s.league_id = l.id);
end $$;
create or replace function admin_delete_league(p_code text, p_league uuid) returns json
language plpgsql security definer set search_path = quad as $$
begin
  if not ql_admin(p_code) then raise exception 'Not the admin code.'; end if;
  delete from leagues where id = p_league;
  return json_build_object('ok', true);
end $$;

-- ---------- ADP: where players actually go ----------
-- Real leagues: every pick a person made (auto-picks left out). Mock drafts: the picks people
-- made themselves, sent in when a mock finishes. Pick numbers are scaled to a 12-team draft.
create or replace function adp_record(p_picks jsonb) returns json
language plpgsql security definer set search_path = quad as $$
begin
  if jsonb_array_length(p_picks) > 80 then raise exception 'Too many picks.'; end if;
  insert into adp_mock (player_id, n, teams)
    select r->>'id', (r->>'n')::int, (r->>'teams')::int from jsonb_array_elements(p_picks) r
    where r->>'id' ~ '^(NFL|NBA|NHL|MLB):' and r->>'id' not like '%:coach:%' and (r->>'n')::int between 1 and 2000 and (r->>'teams')::int between 2 and 16;
  return json_build_object('ok', true);
end $$;
create or replace function adp_board() returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('id', id, 'adp', round(avg_pick, 1), 'n', cnt)), '[]') from (
    select id, avg(pick) avg_pick, count(*) cnt from (
      select p.player_id id, (p.n + 1) * 12.0 / (l.settings->>'teams')::int pick from picks p join leagues l on l.id = p.league_id where p.kind = 'player' and not p.auto
      union all
      select player_id, n * 12.0 / teams from adp_mock where at > now() - interval '120 days') x
    group by id) y
$$;

-- ---------- how often a player made a team's lineup ----------
create or replace function player_hits(p_league uuid, p_player text) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('slot', slot, 'weeks', c, 'pts', s)), '[]') from (
    select w.slot, count(*) c, sum((e->>'pts')::numeric) s
    from week_scores w, jsonb_array_elements(coalesce(w.lineup, '[]')) e
    where w.league_id = p_league and e->>'id' = p_player and (e->>'pts')::numeric > 0 group by w.slot) x
$$;
revoke all on function ql_admin(text) from public, anon, authenticated;
grant execute on function chat_post(text, text, text), chat_list(uuid, bigint), commish_set_order(text, int[], int[]), commish_delete_league(text),
  admin_leagues(text), admin_delete_league(text, uuid), adp_record(jsonb), adp_board(), player_hits(uuid, text) to anon, authenticated;


-- ---------- drops: a player leaves at the end of his sport's week ----------
-- Next week boundary strictly after now: Monday 00:00 Eastern (NBA, NHL, MLB) or Tuesday 00:00 (NFL), as in weeks.js.
create or replace function ql_next_boundary(sp text) returns timestamptz language sql stable as $$
  select (case when sp = 'NFL' then
      case when date_trunc('week', now() at time zone 'America/New_York') + interval '1 day' > (now() at time zone 'America/New_York')
           then date_trunc('week', now() at time zone 'America/New_York') + interval '1 day'
           else date_trunc('week', now() at time zone 'America/New_York') + interval '8 days' end
    else date_trunc('week', now() at time zone 'America/New_York') + interval '7 days' end) at time zone 'America/New_York'
$$;
-- players on a team's roster once every decided move has happened (coaches don't count)
create or replace function ql_roster_count(lid uuid, p_slot int) returns int language sql stable security definer set search_path = quad as $$
  select count(*)::int from holdings where league_id = lid and slot = p_slot and until is null and player_id not like '%:coach:%'
$$;
create or replace function drop_player(p_code text, p_id text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lg leagues; at timestamptz;
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  select * into lg from leagues where id = s.league_id;
  if coalesce(lg.settings->'tx'->>'mode', 'none') not in ('waivers', 'both') then raise exception 'This league has no waivers, so no drops.'; end if;
  if not ql_done(s.league_id) then raise exception 'Drops open when the draft is done.'; end if;
  if p_id like '%:coach:%' then raise exception 'Coaches can''t be dropped.'; end if;
  if not ql_holds(s.league_id, s.slot, p_id) then raise exception 'You don''t hold him (or he''s already leaving).'; end if;
  at := ql_next_boundary(split_part(p_id, ':', 1));
  update holdings set until = at where league_id = s.league_id and slot = s.slot and player_id = p_id and until is null;
  update claims set status = 'cancelled', note = 'player dropped', processed_at = now() where league_id = s.league_id and slot = s.slot and status = 'pending' and drop_id = p_id;
  return json_build_object('ok', true, 'until', at);
end $$;
create or replace function cancel_drop(p_code text, p_id text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); h holdings;
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  select * into h from holdings where league_id = s.league_id and slot = s.slot and player_id = p_id and until > now() order by id desc limit 1;
  if not found then raise exception 'No pending drop for him.'; end if;
  -- a drop that is half of a waiver swap or a trade can't be undone here
  if exists (select 1 from holdings where league_id = s.league_id and since = h.until and (slot = s.slot or player_id = p_id)) then
    raise exception 'That move is part of a waiver claim or trade.'; end if;
  update holdings set until = null where id = h.id;
  return json_build_object('ok', true);
end $$;
revoke all on function ql_roster_count(uuid, int) from public, anon, authenticated;
grant execute on function drop_player(text, text), cancel_drop(text, text) to anon, authenticated;


-- ===================== v5: profiles, chat likes and pictures =====================
alter table teams add column if not exists owner text;
alter table teams add column if not exists avatar_v int not null default 0;
alter table chat add column if not exists media bigint;
create table if not exists avatars (                                   -- one small square picture per team (a data: URL)
  league_id uuid not null, slot int not null, img text not null,
  primary key (league_id, slot), foreign key (league_id, slot) references teams on delete cascade);
create table if not exists chat_media (                                -- pictures and GIFs posted in chat (data: URLs)
  id bigserial primary key, league_id uuid references leagues on delete cascade, mime text not null, data text not null, at timestamptz not null default now());
create index if not exists chat_media_league on chat_media (league_id, at);
create table if not exists chat_likes (                                -- slot -1 = the commissioner
  msg_id bigint references chat on delete cascade, league_id uuid not null, slot int not null, primary key (msg_id, slot));
create index if not exists chat_likes_league on chat_likes (league_id, msg_id);
alter table avatars enable row level security; alter table chat_media enable row level security; alter table chat_likes enable row level security;

-- A team's profile: team name, the person's name, and a picture ('' removes it, null leaves it).
create or replace function set_profile(p_code text, p_name text, p_owner text, p_avatar text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code);
begin
  if s.code is null then raise exception 'Use your team code to edit your profile.'; end if;
  update teams set name = coalesce(left(nullif(trim(p_name), ''), 28), name),
                   owner = case when p_owner is null then owner else left(nullif(trim(p_owner), ''), 40) end
    where league_id = s.league_id and slot = s.slot;
  if p_avatar = '' then
    delete from avatars where league_id = s.league_id and slot = s.slot;
    update teams set avatar_v = avatar_v + 1 where league_id = s.league_id and slot = s.slot;
  elsif p_avatar is not null then
    if p_avatar !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$' then raise exception 'That file isn''t a picture.'; end if;
    if length(p_avatar) > 120000 then raise exception 'That picture is too big.'; end if;
    insert into avatars (league_id, slot, img) values (s.league_id, s.slot, p_avatar)
      on conflict (league_id, slot) do update set img = excluded.img;
    update teams set avatar_v = avatar_v + 1 where league_id = s.league_id and slot = s.slot;
  end if;
  return my_team(p_code);
end $$;
create or replace function team_avatars(p_league uuid) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('slot', slot, 'img', img)), '[]') from avatars where league_id = p_league
$$;
create or replace function chat_media_get(p_league uuid, p_id bigint) returns text language sql stable security definer set search_path = quad as $$
  select data from chat_media where league_id = p_league and id = p_id
$$;
-- Like / unlike a message (toggles).
create or replace function chat_like(p_code text, p_msg bigint) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lid uuid; sl int;
begin
  if s.code is not null then lid := s.league_id; sl := s.slot; else lid := ql_commish(p_code); sl := -1; end if;
  if lid is null then raise exception 'Unknown code.'; end if;
  if not exists (select 1 from chat where id = p_msg and league_id = lid) then raise exception 'No such message.'; end if;
  if exists (select 1 from chat_likes where msg_id = p_msg and slot = sl) then delete from chat_likes where msg_id = p_msg and slot = sl;
  else insert into chat_likes (msg_id, league_id, slot) values (p_msg, lid, sl); end if;
  return json_build_object('ok', true);
end $$;
create or replace function chat_likes_list(p_league uuid) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('m', msg_id, 's', slot)), '[]') from chat_likes
  where league_id = p_league and msg_id > coalesce((select max(id) - 400 from chat where league_id = p_league), 0)
$$;
grant execute on function set_profile(text, text, text, text), team_avatars(uuid), chat_media_get(uuid, bigint), chat_like(text, bigint), chat_likes_list(uuid) to anon, authenticated;

-- ===================== v6: thumbs up/down, uneven trades, tradable draft picks =====================
alter table chat_likes add column if not exists v smallint not null default 1;     -- 1 = thumbs up, -1 = thumbs down
-- Next year's draft picks (keeper / dynasty leagues with pick trading). A pick is 'PICK:<season>:<round>:<original slot>';
-- it belongs to its original team unless a row here says otherwise.
create table if not exists pick_owner (league_id uuid references leagues on delete cascade, pick text not null, slot int not null, primary key (league_id, pick));
alter table pick_owner enable row level security;

drop function if exists chat_like(text, bigint);
create or replace function chat_like(p_code text, p_msg bigint, p_v int default 1) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lid uuid; sl int; cur smallint;
begin
  if p_v not in (1, -1) then raise exception 'Bad reaction.'; end if;
  if s.code is not null then lid := s.league_id; sl := s.slot; else lid := ql_commish(p_code); sl := -1; end if;
  if lid is null then raise exception 'Unknown code.'; end if;
  if not exists (select 1 from chat where id = p_msg and league_id = lid) then raise exception 'No such message.'; end if;
  select v into cur from chat_likes where msg_id = p_msg and slot = sl;
  if cur = p_v then delete from chat_likes where msg_id = p_msg and slot = sl;
  elsif cur is not null then update chat_likes set v = p_v where msg_id = p_msg and slot = sl;
  else insert into chat_likes (msg_id, league_id, slot, v) values (p_msg, lid, sl, p_v); end if;
  return json_build_object('ok', true);
end $$;
create or replace function chat_likes_list(p_league uuid) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('m', msg_id, 's', slot, 'v', v)), '[]') from chat_likes
  where league_id = p_league and msg_id > coalesce((select max(id) - 400 from chat where league_id = p_league), 0)
$$;

create or replace function ql_pick_owner(lid uuid, pk text) returns int language sql stable security definer set search_path = quad as $$
  select coalesce((select slot from pick_owner where league_id = lid and pick = pk), nullif(split_part(pk, ':', 4), '')::int)
$$;
-- Is this a real, tradable pick in this league?
create or replace function ql_pick_ok(lg leagues, pk text) returns boolean language plpgsql stable security definer set search_path = quad as $$
declare f text[] := string_to_array(pk, ':'); maxr int;
begin
  if coalesce((lg.settings->>'pickTrades')::boolean, false) = false then return false; end if;
  if array_length(f, 1) <> 4 or f[1] <> 'PICK' or f[2] !~ '^\d{4}$' or f[3] !~ '^\d+$' or f[4] !~ '^\d+$' then return false; end if;
  if lg.settings ? 'nextSeason' and f[2] <> lg.settings->>'nextSeason' then return false; end if;
  maxr := case when lg.settings->>'ltype' = 'dynasty' then coalesce((lg.settings->>'rookieRounds')::int, 4) else 10 end;
  return f[3]::int between 1 and maxr and f[4]::int between 0 and (lg.settings->>'teams')::int - 1;
end $$;
-- Roster size after a trade, against what the team drafted.
create or replace function ql_room_after(lid uuid, p_slot int, p_out int, p_in int) returns boolean language sql stable security definer set search_path = quad as $$
  select p_in <= p_out or ql_roster_count(lid, p_slot) - p_out + p_in <= (select count(*) from picks where league_id = lid and slot = p_slot and coalesce(kind, 'player') = 'player')
$$;

create or replace function propose_trade(p_code text, p_to int, p_give text[], p_get text[]) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); lg leagues; x text;
        gp text[] := array(select u from unnest(coalesce(p_give, '{}')) u where u not like 'PICK:%');
        tp text[] := array(select u from unnest(coalesce(p_get, '{}')) u where u not like 'PICK:%');
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  select * into lg from leagues where id = s.league_id;
  if coalesce(lg.settings->'tx'->>'mode', 'none') not in ('trades', 'both') then raise exception 'This league has no trades.'; end if;
  if not ql_done(s.league_id) then raise exception 'Trades open when the draft is done.'; end if;
  if p_to = s.slot or not exists (select 1 from teams where league_id = s.league_id and slot = p_to) then raise exception 'Pick another team.'; end if;
  if coalesce(array_length(p_give, 1), 0) = 0 or coalesce(array_length(p_get, 1), 0) = 0 then raise exception 'Each side has to give something.'; end if;
  if coalesce(array_length(gp, 1), 0) > 5 or coalesce(array_length(tp, 1), 0) > 5 then raise exception 'Up to 5 players each way.'; end if;
  if exists (select 1 from unnest(p_give || p_get) u(pid) where u.pid like '%:coach:%') then raise exception 'Coaches can''t be traded.'; end if;
  foreach x in array coalesce(p_give, '{}') loop
    if x like 'PICK:%' then if not ql_pick_ok(lg, x) or ql_pick_owner(s.league_id, x) <> s.slot then raise exception 'You don''t own that pick.'; end if;
    elsif not ql_holds(s.league_id, s.slot, x) then raise exception 'You don''t hold %.', split_part(x, ':', 2); end if; end loop;
  foreach x in array coalesce(p_get, '{}') loop
    if x like 'PICK:%' then if not ql_pick_ok(lg, x) or ql_pick_owner(s.league_id, x) <> p_to then raise exception 'They don''t own that pick.'; end if;
    elsif not ql_holds(s.league_id, p_to, x) then raise exception 'They don''t hold %.', split_part(x, ':', 2); end if; end loop;
  if not ql_room_after(s.league_id, s.slot, coalesce(array_length(gp, 1), 0), coalesce(array_length(tp, 1), 0)) then raise exception 'You don''t have roster room for that: add a player of yours or drop someone first.'; end if;
  if not ql_room_after(s.league_id, p_to, coalesce(array_length(tp, 1), 0), coalesce(array_length(gp, 1), 0)) then raise exception 'They don''t have roster room for that many players.'; end if;
  insert into trades (league_id, from_slot, to_slot, give, get) values (s.league_id, s.slot, p_to, p_give, p_get);
  return json_build_object('ok', true);
end $$;
create or replace function answer_trade(p_code text, p_id bigint, p_answer text) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); tr trades; x text; players int;
begin
  select * into tr from trades where id = p_id and league_id = s.league_id and status = 'proposed' for update;
  if not found then raise exception 'That offer is no longer open.'; end if;
  if p_answer = 'cancel' and tr.from_slot = s.slot then update trades set status = 'cancelled', decided_at = now() where id = p_id;
  elsif p_answer = 'reject' and tr.to_slot = s.slot then update trades set status = 'rejected', decided_at = now() where id = p_id;
  elsif p_answer = 'accept' and tr.to_slot = s.slot then
    foreach x in array tr.give loop if x like 'PICK:%' and ql_pick_owner(tr.league_id, x) <> tr.from_slot then raise exception 'A pick in this offer has changed hands.'; end if; end loop;
    foreach x in array tr.get loop if x like 'PICK:%' and ql_pick_owner(tr.league_id, x) <> tr.to_slot then raise exception 'A pick in this offer has changed hands.'; end if; end loop;
    -- picks change hands now; players move at their sport's week end (the transactions job)
    foreach x in array tr.give loop if x like 'PICK:%' then insert into pick_owner values (tr.league_id, x, tr.to_slot) on conflict (league_id, pick) do update set slot = excluded.slot; end if; end loop;
    foreach x in array tr.get loop if x like 'PICK:%' then insert into pick_owner values (tr.league_id, x, tr.from_slot) on conflict (league_id, pick) do update set slot = excluded.slot; end if; end loop;
    select count(*) into players from unnest(tr.give || tr.get) u where u not like 'PICK:%';
    update trades set status = case when players = 0 then 'done' else 'accepted' end, decided_at = now() where id = p_id;
  else raise exception 'You can''t do that to this offer.'; end if;
  return json_build_object('ok', true);
end $$;
grant execute on function chat_like(text, bigint, int) to anon, authenticated;
revoke all on function ql_pick_owner(uuid, text), ql_pick_ok(leagues, text), ql_room_after(uuid, int, int, int) from public, anon, authenticated;

-- ---------- next season (keepers, rookie draft, run it back) ----------
-- Keepers carried into a new season are picks of kind 'keeper' with negative n: they are on the roster
-- from the start and never take a turn in the draft.
alter table teams add column if not exists keep text[] not null default '{}';
create or replace function ql_clock(lid uuid) returns json language plpgsql stable security definer set search_path = quad as $$
declare lg leagues; np int;
begin
  select * into lg from leagues where id = lid;
  -- "after" coach bonus: the coach rounds are part of the order, so every pick counts (keepers never do)
  select count(*) into np from picks where league_id = lid and (kind = 'player' or (lg.settings->>'coachMode' = 'after' and kind <> 'keeper'));
  if np >= array_length(lg.plan, 1) then return json_build_object('slot', null, 'np', np, 'done', true); end if;
  return json_build_object('slot', lg.plan[np + 1], 'np', np, 'done', false);
end $$;
create or replace function ql_room_after(lid uuid, p_slot int, p_out int, p_in int) returns boolean language sql stable security definer set search_path = quad as $$
  select p_in <= p_out or ql_roster_count(lid, p_slot) - p_out + p_in <= (select count(*) from picks where league_id = lid and slot = p_slot and coalesce(kind, 'player') in ('player', 'keeper'))
$$;
revoke all on function ql_room_after(uuid, int, int, int) from public, anon, authenticated;
create or replace function my_team(p_code text) returns json language sql stable security definer set search_path = quad as $$
  select json_build_object('league_id', t.league_id, 'slot', t.slot, 'name', t.name, 'auto', t.auto, 'queue', t.queue, 'watch', t.watch, 'faab', t.faab, 'keep', t.keep,
    'claims', (select coalesce(json_agg(json_build_object('id', c.id, 'add', c.add_id, 'drop', c.drop_id, 'bid', c.bid, 'status', c.status, 'note', c.note) order by c.id), '[]')
               from claims c where c.league_id = t.league_id and c.slot = t.slot and c.status = 'pending'))
  from team_secrets s join teams t using (league_id, slot) where s.code = upper(trim(p_code))
$$;
-- A team's keepers for next season (players it holds now). The commissioner's start checks the limit.
create or replace function set_keepers(p_code text, p_ids text[]) returns json
language plpgsql security definer set search_path = quad as $$
declare s team_secrets := ql_team(p_code); x text;
begin
  if s.code is null then raise exception 'Unknown team code.'; end if;
  if coalesce(array_length(p_ids, 1), 0) > 80 then raise exception 'Too many keepers.'; end if;
  foreach x in array coalesce(p_ids, '{}') loop
    if x like '%:coach:%' then raise exception 'Coaches are drafted again every year.'; end if;
    if not exists (select 1 from holdings where league_id = s.league_id and slot = s.slot and player_id = x and until is null) then raise exception 'You don''t hold %.', split_part(x, ':', 2); end if;
  end loop;
  update teams set keep = coalesce(p_ids, '{}') where league_id = s.league_id and slot = s.slot;
  return my_team(p_code);
end $$;
-- Keepers so the whole league can see who is kept (shown to the commissioner and on rosters).
create or replace function league_keepers(p_league uuid) returns json language sql stable security definer set search_path = quad as $$
  select coalesce(json_agg(json_build_object('slot', slot, 'keep', keep) order by slot), '[]') from teams where league_id = p_league
$$;
/* Start the next season. The commissioner's browser works out the new settings (seed, season, draft
   order, keeper counts and traded picks) and the draft plan with the same engine as everything else.
   p_keep: {slot: [player ids]}. p_owed: coach picks already earned by keepers that fill a lineup.
   Team and commissioner codes move to the new season, so everyone's link opens it; the old season
   stays readable by its address and points to the new one. */
create or replace function commish_next_season(p_code text, p_settings jsonb, p_plan int[], p_start timestamptz, p_keep jsonb, p_owed jsonb)
returns json language plpgsql security definer set search_path = quad as $$
declare lid uuid := ql_commish(p_code); lg leagues; nid uuid; t record; x text; k int := 0; lim int; budget int := coalesce((p_settings->'tx'->>'faab')::int, 0);
begin
  if lid is null then raise exception 'Not the commissioner code.'; end if;
  select * into lg from leagues where id = lid for update;
  if lg.settings ? 'next' then raise exception 'The next season has already started.'; end if;
  if not ql_done(lid) then raise exception 'Finish this draft first.'; end if;
  if array_length(p_plan, 1) is null or array_length(p_plan, 1) > 2000 then raise exception 'Bad draft order.'; end if;
  lim := coalesce((p_settings->>'keepLimit')::int, 0);
  insert into leagues (name, settings, plan, clock_hours, pause_overnight, draft_start, clock_from, owed)
    values (lg.name, p_settings || jsonb_build_object('prev', lid), p_plan, lg.clock_hours, lg.pause_overnight, p_start, p_start, case when jsonb_typeof(p_owed) = 'array' then p_owed else '[]' end)
    returning id into nid;
  for t in select * from teams where league_id = lid order by slot loop
    insert into teams (league_id, slot, name, owner, avatar_v, faab) values (nid, t.slot, t.name, t.owner, t.avatar_v, budget);
    if jsonb_array_length(coalesce(p_keep->(t.slot::text), '[]')) > lim then raise exception '% has more than % keepers.', t.name, lim; end if;
    for x in select jsonb_array_elements_text(coalesce(p_keep->(t.slot::text), '[]')) loop
      if not exists (select 1 from holdings where league_id = lid and slot = t.slot and player_id = x and until is null) then raise exception '% no longer holds %.', t.name, split_part(x, ':', 2); end if;
      k := k + 1;
      insert into picks (league_id, n, slot, player_id, auto, kind) values (nid, -k, t.slot, x, false, 'keeper');
      insert into holdings (league_id, slot, player_id, since, until, how) values (nid, t.slot, x, null, null, 'keep');
    end loop;
  end loop;
  insert into avatars (league_id, slot, img) select nid, slot, img from avatars where league_id = lid;
  insert into writeins (league_id, id, player, added_by, created_at) select nid, id, player, added_by, created_at from writeins where league_id = lid;
  update team_secrets set league_id = nid where league_id = lid;
  update league_secrets set league_id = nid where league_id = lid;
  update leagues set settings = settings || jsonb_build_object('next', nid) where id = lid;
  return json_build_object('ok', true, 'league_id', nid);
end $$;
grant execute on function set_keepers(text, text[]), league_keepers(uuid), commish_next_season(text, jsonb, int[], timestamptz, jsonb, jsonb) to anon, authenticated;
