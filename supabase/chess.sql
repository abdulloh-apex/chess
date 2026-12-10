-- Crown Chess: online games, ratings, puzzle ratings and the leaderboard.
-- Uses the same players as Powder Rush and Crown Racers (public.pr_players).
-- Players never sign in: each browser has a secret token.
-- Tables are locked; everything goes through the functions below.
-- Moves are checked by the "chess-move" Edge Function (supabase/functions/chess-move).

create table if not exists public.cc_stats (
  player_id      bigint primary key references public.pr_players (id) on delete cascade,
  rating         integer not null default 800,
  games          integer not null default 0,
  wins           integer not null default 0,
  losses         integer not null default 0,
  draws          integer not null default 0,
  puzzle_rating  integer not null default 800,
  puzzles        integer not null default 0,
  puzzles_solved integer not null default 0,
  puzzle_at      timestamptz,
  updated_at     timestamptz not null default now()
);
create index if not exists cc_stats_rating on public.cc_stats (rating desc) where games > 0;
create index if not exists cc_stats_prating on public.cc_stats (puzzle_rating desc) where puzzles > 0;
create index if not exists cc_stats_wins on public.cc_stats (wins desc) where wins > 0;
alter table public.cc_stats enable row level security;
revoke all on public.cc_stats from anon, authenticated;

create table if not exists public.cc_games (
  id             bigint generated always as identity primary key,
  tc             text    not null,             -- '3+2' means 3 minutes + 2 seconds a move
  base_ms        integer not null,
  inc_ms         integer not null,
  status         text    not null default 'waiting',  -- waiting | active | done | cancelled
  rated          boolean not null default true,
  code           text unique,                   -- friend challenge code (private games)
  seeker         bigint,
  white          bigint references public.pr_players (id) on delete set null,
  black          bigint references public.pr_players (id) on delete set null,
  white_name     text, black_name text,
  white_rating   integer, black_rating integer,
  white_verified boolean not null default false,
  black_verified boolean not null default false,
  moves          text    not null default '',   -- moves in UCI, separated by spaces
  ply            integer not null default 0,
  fen            text    not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  white_ms       integer, black_ms integer,    -- clock left at last_move_at
  last_move_at   timestamptz,
  started_at     timestamptz,
  draw_offer     text,                          -- 'w' or 'b'
  result         text,                          -- '1-0' | '0-1' | '1/2-1/2'
  reason         text,
  white_diff     integer, black_diff integer,
  white_seen     timestamptz, black_seen timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists cc_games_seek on public.cc_games (tc, updated_at) where status = 'waiting' and code is null;
create index if not exists cc_games_white on public.cc_games (white, id desc);
create index if not exists cc_games_black on public.cc_games (black, id desc);
create index if not exists cc_games_seeker on public.cc_games (seeker) where status = 'waiting';
alter table public.cc_games enable row level security;
revoke all on public.cc_games from anon, authenticated;
grant select on public.cc_games to anon, authenticated;
drop policy if exists cc_games_read on public.cc_games;
create policy cc_games_read on public.cc_games for select to anon, authenticated using (true);

-- live updates for the board
do $$ begin
  alter publication supabase_realtime add table public.cc_games;
exception when duplicate_object then null; when undefined_object then null; end $$;

/* ---------- helpers (not callable from the website) ---------- */

create or replace function public.cc_auth(p_id bigint, p_token uuid)
returns public.pr_players language sql stable security definer set search_path = public as $$
  select * from public.pr_players where id = p_id and token = p_token
$$;

create or replace function public.cc_tc_ms(p_tc text, out base_ms integer, out inc_ms integer)
language sql immutable as $$
  select case p_tc when '1+0' then 60000 when '3+2' then 180000 when '5+0' then 300000 when '10+0' then 600000 end,
         case p_tc when '3+2' then 2000 else 0 end
$$;

-- end a game and update ratings (games with fewer than 2 moves are not rated)
create or replace function public.cc_finish(p_game bigint, p_result text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.cc_games; w public.cc_stats; b public.cc_stats;
  sw numeric; ew numeric; kw integer; kb integer; dw integer := null; db integer := null;
begin
  select * into g from public.cc_games where id = p_game for update;
  if not found or g.status <> 'active' then return; end if;
  if g.rated and g.ply >= 2 and p_result is not null and g.white is not null and g.black is not null then
    insert into public.cc_stats (player_id) values (g.white), (g.black) on conflict (player_id) do nothing;
    select * into w from public.cc_stats where player_id = g.white for update;
    select * into b from public.cc_stats where player_id = g.black for update;
    sw := case p_result when '1-0' then 1 when '0-1' then 0 else 0.5 end;
    ew := 1 / (1 + power(10, (b.rating - w.rating) / 400.0));
    kw := case when w.games < 20 then 32 else 20 end;
    kb := case when b.games < 20 then 32 else 20 end;
    dw := round(kw * (sw - ew));
    db := round(kb * ((1 - sw) - (1 - ew)));
    update public.cc_stats set rating = greatest(100, rating + dw), games = games + 1,
      wins = wins + (sw = 1)::int, losses = losses + (sw = 0)::int, draws = draws + (sw = 0.5)::int, updated_at = now()
      where player_id = g.white;
    update public.cc_stats set rating = greatest(100, rating + db), games = games + 1,
      wins = wins + (sw = 0)::int, losses = losses + (sw = 1)::int, draws = draws + (sw = 0.5)::int, updated_at = now()
      where player_id = g.black;
  end if;
  update public.cc_games set status = 'done', result = p_result, reason = p_reason, draw_offer = null,
    white_diff = dw, black_diff = db, updated_at = now() where id = p_game;
end $$;

-- if the player to move has run out of time, end the game. Returns true if it ended.
create or replace function public.cc_check_flag(p_game bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare g public.cc_games; left_ms bigint;
begin
  select * into g from public.cc_games where id = p_game for update;
  if not found or g.status <> 'active' then return false; end if;
  -- the clock only starts after both players made their first move; before that you get 30 seconds
  if g.ply < 2 then
    if now() - g.last_move_at < interval '30 seconds' then return false; end if;
    perform public.cc_finish(p_game, null, 'aborted');
    return true;
  end if;
  left_ms := (case when g.ply % 2 = 0 then g.white_ms else g.black_ms end)
             - floor(extract(epoch from (now() - g.last_move_at)) * 1000);
  if left_ms > 0 then return false; end if;
  perform public.cc_finish(p_game, case when g.ply % 2 = 0 then '0-1' else '1-0' end, 'timeout');
  return true;
end $$;

create or replace function public.cc_game_json(g public.cc_games)
returns json language sql stable as $$
  select json_build_object('ok', true, 'game', g.id, 'status', g.status, 'code', g.code, 'tc', g.tc,
    'now', floor(extract(epoch from now()) * 1000))
$$;

-- start a game between a waiting seek and a second player
create or replace function public.cc_start(p_game bigint, p_player bigint)
returns public.cc_games language plpgsql security definer set search_path = public as $$
declare g public.cc_games; a public.pr_players; b public.pr_players; sa public.cc_stats; sb public.cc_stats; wid bigint; bid bigint;
begin
  select * into g from public.cc_games where id = p_game for update;
  insert into public.cc_stats (player_id) values (g.seeker), (p_player) on conflict (player_id) do nothing;
  if random() < 0.5 then wid := g.seeker; bid := p_player; else wid := p_player; bid := g.seeker; end if;
  select * into a from public.pr_players where id = wid;
  select * into b from public.pr_players where id = bid;
  select * into sa from public.cc_stats where player_id = wid;
  select * into sb from public.cc_stats where player_id = bid;
  update public.cc_games set status = 'active', white = wid, black = bid,
    white_name = a.name, black_name = b.name, white_rating = sa.rating, black_rating = sb.rating,
    white_verified = a.verified, black_verified = b.verified,
    white_ms = base_ms, black_ms = base_ms, started_at = now(), last_move_at = now(),
    white_seen = now(), black_seen = now(), updated_at = now()
    where id = p_game returning * into g;
  return g;
end $$;

/* ---------- functions the website calls ---------- */

create or replace function public.cc_now()
returns bigint language sql stable as $$ select floor(extract(epoch from now()) * 1000)::bigint $$;

-- find an opponent (call again every few seconds while waiting)
create or replace function public.cc_seek(p_id bigint, p_token uuid, p_tc text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games; t record;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into t from public.cc_tc_ms(p_tc);
  if t.base_ms is null then return json_build_object('ok', false, 'error', 'bad'); end if;
  perform pg_advisory_xact_lock(hashtext('cc_seek'));
  -- a game you are already playing comes first
  for g in select * from public.cc_games where status = 'active' and (white = p_id or black = p_id) order by id desc loop
    if not public.cc_check_flag(g.id) then return public.cc_game_json(g); end if;
  end loop;
  -- someone else waiting with the same time control?
  select * into g from public.cc_games
    where status = 'waiting' and code is null and tc = p_tc and seeker <> p_id and updated_at > now() - interval '12 seconds'
    order by id limit 1 for update skip locked;
  if found then
    update public.cc_games set status = 'cancelled', updated_at = now() where status = 'waiting' and seeker = p_id and code is null;
    g := public.cc_start(g.id, p_id);
    return public.cc_game_json(g);
  end if;
  -- keep (or make) my own seek
  update public.cc_games set status = 'cancelled', updated_at = now()
    where status = 'waiting' and seeker = p_id and code is null and tc <> p_tc;
  update public.cc_games set updated_at = now() where status = 'waiting' and seeker = p_id and code is null and tc = p_tc returning * into g;
  if not found then
    insert into public.cc_games (tc, base_ms, inc_ms, seeker) values (p_tc, t.base_ms, t.inc_ms, p_id) returning * into g;
  end if;
  return public.cc_game_json(g);
end $$;

-- stop looking for a game (also removes friend challenges you made)
create or replace function public.cc_cancel(p_id bigint, p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  update public.cc_games set status = 'cancelled', updated_at = now() where status = 'waiting' and seeker = p_id;
  return json_build_object('ok', true);
end $$;

-- make a link to play a friend (not rated)
create or replace function public.cc_challenge(p_id bigint, p_token uuid, p_tc text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games; t record; c text; i integer;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into t from public.cc_tc_ms(p_tc);
  if t.base_ms is null then return json_build_object('ok', false, 'error', 'bad'); end if;
  update public.cc_games set status = 'cancelled', updated_at = now() where status = 'waiting' and seeker = p_id;
  for i in 1..10 loop
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '') into c from generate_series(1, 6);
    begin
      insert into public.cc_games (tc, base_ms, inc_ms, seeker, rated, code) values (p_tc, t.base_ms, t.inc_ms, p_id, false, c) returning * into g;
      return public.cc_game_json(g);
    exception when unique_violation then null; end;
  end loop;
  return json_build_object('ok', false, 'error', 'busy');
end $$;

-- open a friend's link
create or replace function public.cc_join(p_id bigint, p_token uuid, p_code text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into g from public.cc_games where code = upper(trim(p_code)) for update;
  if not found then return json_build_object('ok', false, 'error', 'gone'); end if;
  if g.status = 'waiting' and g.seeker = p_id then return public.cc_game_json(g); end if;   -- your own link
  if g.status = 'waiting' then g := public.cc_start(g.id, p_id); return public.cc_game_json(g); end if;
  if g.status = 'active' and (g.white = p_id or g.black = p_id) then return public.cc_game_json(g); end if;
  return json_build_object('ok', false, 'error', case when g.status = 'cancelled' then 'gone' else 'taken' end);
end $$;

-- "I'm still here": keeps your opponent from claiming you left. Also gives the server time.
create or replace function public.cc_ping(p_id bigint, p_token uuid, p_game bigint)
returns json language plpgsql security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  update public.cc_games set
    white_seen = case when white = p_id then now() else white_seen end,
    black_seen = case when black = p_id then now() else black_seen end
    where id = p_game and status = 'active' and (white = p_id or black = p_id);
  perform public.cc_check_flag(p_game);
  return json_build_object('ok', true, 'now', floor(extract(epoch from now()) * 1000));
end $$;

create or replace function public.cc_resign(p_id bigint, p_token uuid, p_game bigint)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into g from public.cc_games where id = p_game and status = 'active' and (white = p_id or black = p_id) for update;
  if not found then return json_build_object('ok', false, 'error', 'over'); end if;
  if public.cc_check_flag(p_game) then return json_build_object('ok', true); end if;
  if g.ply < 2 then perform public.cc_finish(p_game, null, 'aborted');
  else perform public.cc_finish(p_game, case when g.white = p_id then '0-1' else '1-0' end, 'resign'); end if;
  return json_build_object('ok', true);
end $$;

-- p_action: offer | accept | decline
create or replace function public.cc_draw(p_id bigint, p_token uuid, p_game bigint, p_action text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games; me text;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into g from public.cc_games where id = p_game and status = 'active' and (white = p_id or black = p_id) for update;
  if not found then return json_build_object('ok', false, 'error', 'over'); end if;
  if public.cc_check_flag(p_game) then return json_build_object('ok', true); end if;
  me := case when g.white = p_id then 'w' else 'b' end;
  if p_action = 'offer' and g.ply >= 2 and g.draw_offer is null then
    update public.cc_games set draw_offer = me, updated_at = now() where id = p_game;
  elsif p_action = 'accept' and g.draw_offer is not null and g.draw_offer <> me then
    perform public.cc_finish(p_game, '1/2-1/2', 'agreement');
  elsif p_action = 'decline' and g.draw_offer is not null and g.draw_offer <> me then
    update public.cc_games set draw_offer = null, updated_at = now() where id = p_game;
  else
    return json_build_object('ok', false, 'error', 'bad');
  end if;
  return json_build_object('ok', true);
end $$;

-- your opponent ran out of time, never moved, or left: end the game
create or replace function public.cc_claim(p_id bigint, p_token uuid, p_game bigint)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games; opp_seen timestamptz; my_turn boolean;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into g from public.cc_games where id = p_game and status = 'active' and (white = p_id or black = p_id) for update;
  if not found then return json_build_object('ok', false, 'error', 'over'); end if;
  if public.cc_check_flag(p_game) then return json_build_object('ok', true, 'ended', true); end if;
  my_turn := (g.ply % 2 = 0) = (g.white = p_id);
  opp_seen := case when g.white = p_id then g.black_seen else g.white_seen end;
  if g.ply < 2 and not my_turn and now() - g.last_move_at > interval '30 seconds' then
    perform public.cc_finish(p_game, null, 'aborted');
    return json_build_object('ok', true, 'ended', true);
  end if;
  if opp_seen < now() - interval '60 seconds' then
    if g.ply < 2 then perform public.cc_finish(p_game, null, 'aborted');
    else perform public.cc_finish(p_game, case when g.white = p_id then '1-0' else '0-1' end, 'abandon'); end if;
    return json_build_object('ok', true, 'ended', true);
  end if;
  return json_build_object('ok', false, 'error', 'early');
end $$;

-- called only by the chess-move Edge Function after it checked the move is legal
create or replace function public.cc_apply(p_id bigint, p_token uuid, p_game bigint, p_ply integer, p_uci text, p_fen text, p_result text, p_reason text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games; elapsed bigint; left_ms bigint; white_moves boolean;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into g from public.cc_games where id = p_game for update;
  if not found or g.status <> 'active' then return json_build_object('ok', false, 'error', 'over'); end if;
  if g.ply <> p_ply then return json_build_object('ok', false, 'error', 'stale'); end if;
  white_moves := g.ply % 2 = 0;
  if (white_moves and g.white <> p_id) or (not white_moves and g.black <> p_id) then
    return json_build_object('ok', false, 'error', 'turn');
  end if;
  elapsed := case when g.ply < 2 then 0 else floor(extract(epoch from (now() - g.last_move_at)) * 1000) end;
  left_ms := (case when white_moves then g.white_ms else g.black_ms end) - elapsed;
  if left_ms <= 0 or (g.ply < 2 and now() - g.last_move_at > interval '30 seconds') then
    perform public.cc_check_flag(p_game);
    return json_build_object('ok', false, 'error', 'flag');
  end if;
  if g.ply >= 2 then left_ms := left_ms + g.inc_ms; end if;
  update public.cc_games set
    moves = trim(moves || ' ' || p_uci), ply = ply + 1, fen = p_fen,
    white_ms = case when white_moves then left_ms else white_ms end,
    black_ms = case when white_moves then black_ms else left_ms end,
    white_seen = case when white_moves then now() else white_seen end,
    black_seen = case when white_moves then black_seen else now() end,
    last_move_at = now(), draw_offer = null, updated_at = now()
    where id = p_game;
  if p_result is not null then perform public.cc_finish(p_game, p_result, p_reason); end if;
  return json_build_object('ok', true, 'now', floor(extract(epoch from now()) * 1000));
end $$;

-- save a puzzle try and update the puzzle rating
create or replace function public.cc_puzzle(p_id bigint, p_token uuid, p_puzzle integer, p_prating integer, p_solved boolean)
returns json language plpgsql security definer set search_path = public as $$
declare s public.cc_stats; e numeric; k integer; d integer;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  p_prating := least(greatest(coalesce(p_prating, 1000), 300), 3000);
  insert into public.cc_stats (player_id) values (p_id) on conflict (player_id) do nothing;
  select * into s from public.cc_stats where player_id = p_id for update;
  if s.puzzle_at is not null and now() - s.puzzle_at < interval '3 seconds' then
    return json_build_object('ok', false, 'error', 'slow', 'rating', s.puzzle_rating);
  end if;
  e := 1 / (1 + power(10, (p_prating - s.puzzle_rating) / 400.0));
  k := case when s.puzzles < 20 then 32 else 16 end;
  d := round(k * ((case when p_solved then 1 else 0 end) - e));
  update public.cc_stats set puzzle_rating = greatest(100, puzzle_rating + d), puzzles = puzzles + 1,
    puzzles_solved = puzzles_solved + p_solved::int, puzzle_at = now(), updated_at = now()
    where player_id = p_id returning * into s;
  return json_build_object('ok', true, 'rating', s.puzzle_rating, 'diff', d);
end $$;

-- anyone's chess stats
create or replace function public.cc_profile(p_id bigint)
returns json language sql stable security definer set search_path = public as $$
  select coalesce((select json_build_object('ok', true, 'rating', s.rating, 'games', s.games, 'wins', s.wins, 'losses', s.losses,
      'draws', s.draws, 'puzzle_rating', s.puzzle_rating, 'puzzles', s.puzzles, 'puzzles_solved', s.puzzles_solved)
    from public.cc_stats s where s.player_id = p_id),
    json_build_object('ok', true, 'rating', 800, 'games', 0, 'wins', 0, 'losses', 0, 'draws', 0, 'puzzle_rating', 800, 'puzzles', 0, 'puzzles_solved', 0))
$$;

-- p_tab: rating | puzzles | wins
create or replace function public.cc_board(p_tab text, p_limit integer default 50, p_id bigint default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare rows json; mine json; total bigint;
begin
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  with ranked as (
    select s.player_id id, p.name, p.verified,
      case p_tab when 'puzzles' then s.puzzle_rating when 'wins' then s.wins else s.rating end as value,
      case p_tab when 'puzzles' then s.puzzles > 0 when 'wins' then s.wins > 0 else s.games > 0 end as ok
    from public.cc_stats s join public.pr_players p on p.id = s.player_id
  ), r as (
    select id, name, verified, value, rank() over (order by value desc) as rank from ranked where ok
  )
  select (select coalesce(json_agg(x order by x.rank, x.id), '[]'::json) from (select * from r order by rank, id limit p_limit) x),
         (select row_to_json(m) from r m where m.id = p_id),
         (select count(*) from r)
    into rows, mine, total;
  return json_build_object('rows', rows, 'me', mine, 'total', total);
end $$;

-- how many people are playing right now
create or replace function public.cc_lobby()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'playing', (select count(*) from public.cc_games where status = 'active' and last_move_at > now() - interval '3 minutes'),
    'waiting', (select coalesce(json_object_agg(tc, n), '{}'::json) from (
      select tc, count(*) n from public.cc_games where status = 'waiting' and code is null and updated_at > now() - interval '12 seconds' group by tc) q))
$$;

-- who can call what
revoke all on function public.cc_auth(bigint, uuid) from public, anon, authenticated;
revoke all on function public.cc_finish(bigint, text, text) from public, anon, authenticated;
revoke all on function public.cc_check_flag(bigint) from public, anon, authenticated;
revoke all on function public.cc_start(bigint, bigint) from public, anon, authenticated;
revoke all on function public.cc_apply(bigint, uuid, bigint, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.cc_apply(bigint, uuid, bigint, integer, text, text, text, text) to service_role;
-- the chess-move Edge Function reads games with the service role
grant select on public.cc_games to service_role;
grant execute on function public.cc_now() to anon, authenticated;
grant execute on function public.cc_seek(bigint, uuid, text) to anon, authenticated;
grant execute on function public.cc_cancel(bigint, uuid) to anon, authenticated;
grant execute on function public.cc_challenge(bigint, uuid, text) to anon, authenticated;
grant execute on function public.cc_join(bigint, uuid, text) to anon, authenticated;
grant execute on function public.cc_ping(bigint, uuid, bigint) to anon, authenticated;
grant execute on function public.cc_resign(bigint, uuid, bigint) to anon, authenticated;
grant execute on function public.cc_draw(bigint, uuid, bigint, text) to anon, authenticated;
grant execute on function public.cc_claim(bigint, uuid, bigint) to anon, authenticated;
grant execute on function public.cc_puzzle(bigint, uuid, integer, integer, boolean) to anon, authenticated;
grant execute on function public.cc_profile(bigint) to anon, authenticated;
grant execute on function public.cc_board(text, integer, bigint) to anon, authenticated;
grant execute on function public.cc_lobby() to anon, authenticated;

alter function public.cc_tc_ms(text) set search_path = public;
alter function public.cc_game_json(public.cc_games) set search_path = public;
alter function public.cc_now() set search_path = public;
