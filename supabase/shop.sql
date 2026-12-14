-- Crown Chess: coins and the shop. Run after admin.sql.
-- Coins: win = coins, draw = fewer coins, loss = 0 (never negative).

alter table public.cc_stats add column if not exists coins integer not null default 0;
alter table public.cc_stats add column if not exists owned text[] not null default '{}';
alter table public.cc_stats add column if not exists avatar text;
alter table public.cc_stats add column if not exists name_color text;
alter table public.cc_stats add column if not exists title text;
alter table public.cc_stats add column if not exists cpu_at timestamptz;
alter table public.cc_games add column if not exists white_style jsonb;
alter table public.cc_games add column if not exists black_style jsonb;

-- what the shop sells (the server decides the price)
create table if not exists public.cc_shop (item text primary key, slot text not null, price integer not null);
alter table public.cc_shop enable row level security;
revoke all on public.cc_shop from anon, authenticated;
insert into public.cc_shop (item, slot, price) values
  ('a_frog','avatar',40),('a_lion','avatar',50),('a_tiger','avatar',50),('a_fox','avatar',50),('a_panda','avatar',60),('a_owl','avatar',60),
  ('a_shark','avatar',80),('a_wolf','avatar',80),('a_eagle','avatar',80),('a_unicorn','avatar',100),('a_robot','avatar',100),('a_alien','avatar',120),
  ('a_fire','avatar',120),('a_dragon','avatar',150),('a_ninja','avatar',150),('a_crown','avatar',300),
  ('c_red','color',80),('c_blue','color',80),('c_green','color',80),('c_purple','color',100),('c_pink','color',100),('c_gold','color',150),('c_rainbow','color',400),
  ('t_rookie','title',30),('t_tactician','title',100),('t_knight','title',150),('t_speed','title',200),('t_master','title',400),('t_legend','title',800),('t_king','title',1500),
  ('b_purple','board',60),('b_coral','board',60),('b_night','board',80),('b_ice','board',100),('b_candy','board',120),('b_ocean','board',120),('b_lava','board',200),('b_royal','board',250),
  ('p_shadow','pieces',150),('p_ice','pieces',150),('p_gold','pieces',200),('p_neon','pieces',250),
  ('e_confetti','effect',100),('e_crowns','effect',200),('e_fireworks','effect',300),
  ('ch_fun','chat',80),('ch_pro','chat',120)
on conflict (item) do update set slot = excluded.slot, price = excluded.price;

create or replace function public.cc_style(p bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('a', avatar, 'c', name_color, 't', title) from public.cc_stats where player_id = p), '{}'::jsonb)
$$;
revoke all on function public.cc_style(bigint) from public, anon, authenticated;

create or replace function public.cc_add_coins(p bigint, n integer)
returns void language sql security definer set search_path = public as $$
  insert into public.cc_stats (player_id, coins) values (p, greatest(n, 0))
  on conflict (player_id) do update set coins = public.cc_stats.coins + greatest(n, 0)
$$;
revoke all on function public.cc_add_coins(bigint, integer) from public, anon, authenticated;

-- your coins and things
create or replace function public.cc_wallet(p_id bigint, p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
declare s public.cc_stats;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  insert into public.cc_stats (player_id) values (p_id) on conflict (player_id) do nothing;
  select * into s from public.cc_stats where player_id = p_id;
  return json_build_object('ok', true, 'coins', s.coins, 'owned', to_json(s.owned), 'avatar', s.avatar, 'color', s.name_color, 'title', s.title);
end $$;

create or replace function public.cc_buy(p_id bigint, p_token uuid, p_item text)
returns json language plpgsql security definer set search_path = public as $$
declare s public.cc_stats; it public.cc_shop;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into it from public.cc_shop where item = p_item;
  if not found then return json_build_object('ok', false, 'error', 'bad'); end if;
  insert into public.cc_stats (player_id) values (p_id) on conflict (player_id) do nothing;
  select * into s from public.cc_stats where player_id = p_id for update;
  if p_item = any(s.owned) then return json_build_object('ok', false, 'error', 'owned'); end if;
  if s.coins < it.price then return json_build_object('ok', false, 'error', 'poor'); end if;
  update public.cc_stats set coins = coins - it.price, owned = array_append(owned, p_item),
    avatar = case when it.slot = 'avatar' then p_item else avatar end,
    name_color = case when it.slot = 'color' then p_item else name_color end,
    title = case when it.slot = 'title' then p_item else title end,
    updated_at = now()
    where player_id = p_id;
  return public.cc_wallet(p_id, p_token);
end $$;

-- wear an avatar, name color or title (null takes it off)
create or replace function public.cc_equip(p_id bigint, p_token uuid, p_slot text, p_item text)
returns json language plpgsql security definer set search_path = public as $$
declare s public.cc_stats;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into s from public.cc_stats where player_id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', 'bad'); end if;
  if p_item is not null and (not (p_item = any(s.owned)) or not exists (select 1 from public.cc_shop where item = p_item and slot = p_slot)) then
    return json_build_object('ok', false, 'error', 'bad');
  end if;
  if p_slot = 'avatar' then update public.cc_stats set avatar = p_item where player_id = p_id;
  elsif p_slot = 'color' then update public.cc_stats set name_color = p_item where player_id = p_id;
  elsif p_slot = 'title' then update public.cc_stats set title = p_item where player_id = p_id;
  else return json_build_object('ok', false, 'error', 'bad'); end if;
  return public.cc_wallet(p_id, p_token);
end $$;

-- coins for beating (or drawing) the computer bots
create or replace function public.cc_coins_cpu(p_id bigint, p_token uuid, p_bot text, p_score numeric, p_plies integer)
returns json language plpgsql security definer set search_path = public as $$
declare s public.cc_stats; n integer;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  n := case p_bot when 'pip' then 2 when 'kit' then 3 when 'bea' then 5 when 'rocco' then 8 when 'nova' then 12 when 'king' then 18 when 'master' then 30 else 0 end;
  if p_score = 0.5 then n := ceil(n / 2.0); elsif p_score <> 1 then n := 0; end if;
  if coalesce(p_plies, 0) < 10 then n := 0; end if;
  insert into public.cc_stats (player_id) values (p_id) on conflict (player_id) do nothing;
  select * into s from public.cc_stats where player_id = p_id for update;
  if n > 0 and s.cpu_at is not null and now() - s.cpu_at < interval '20 seconds' then n := 0; end if;
  update public.cc_stats set coins = coins + n, cpu_at = case when n > 0 then now() else cpu_at end where player_id = p_id returning * into s;
  return json_build_object('ok', true, 'gained', n, 'coins', s.coins);
end $$;

-- online games: ratings + coins (rated win 10, draw 4; friend game win 6, draw 3; loss 0)
create or replace function public.cc_finish(p_game bigint, p_result text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.cc_games; w public.cc_stats; b public.cc_stats;
  sw numeric; ew numeric; kw integer; kb integer; dw integer := null; db integer := null; win_c integer; draw_c integer;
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
  if g.ply >= 2 and p_result is not null and g.white is not null and g.black is not null then
    win_c := case when g.code is null then 10 else 6 end;
    draw_c := case when g.code is null then 4 else 3 end;
    if p_result = '1-0' then perform public.cc_add_coins(g.white, win_c);
    elsif p_result = '0-1' then perform public.cc_add_coins(g.black, win_c);
    else perform public.cc_add_coins(g.white, draw_c); perform public.cc_add_coins(g.black, draw_c); end if;
  end if;
  update public.cc_games set status = 'done', result = p_result, reason = p_reason, draw_offer = null,
    white_diff = dw, black_diff = db, updated_at = now() where id = p_game;
end $$;

-- backup-opponent games: rating + coins like online
create or replace function public.cc_bot_result(p_id bigint, p_token uuid, p_bot_rating integer, p_score numeric, p_plies integer)
returns json language plpgsql security definer set search_path = public as $$
declare s public.cc_stats; e numeric; k integer; d integer;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  if p_score not in (0, 0.5, 1) or coalesce(p_plies, 0) < 4 then return json_build_object('ok', true, 'diff', null); end if;
  p_bot_rating := least(greatest(coalesce(p_bot_rating, 800), 100), 3000);
  insert into public.cc_stats (player_id) values (p_id) on conflict (player_id) do nothing;
  select * into s from public.cc_stats where player_id = p_id for update;
  if s.bot_at is not null and now() - s.bot_at < interval '30 seconds' then return json_build_object('ok', false, 'error', 'slow'); end if;
  e := 1 / (1 + power(10, (p_bot_rating - s.rating) / 400.0));
  k := case when s.games < 20 then 32 else 20 end;
  d := round(k * (p_score - e));
  update public.cc_stats set rating = greatest(100, rating + d), games = games + 1,
    wins = wins + (p_score = 1)::int, losses = losses + (p_score = 0)::int, draws = draws + (p_score = 0.5)::int,
    coins = coins + case when p_score = 1 then 10 when p_score = 0.5 then 4 else 0 end,
    bot_at = now(), updated_at = now()
    where player_id = p_id returning * into s;
  return json_build_object('ok', true, 'diff', d, 'rating', s.rating);
end $$;

-- puzzles: +1 coin for each puzzle you solve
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
    puzzles_solved = puzzles_solved + p_solved::int, coins = coins + p_solved::int, puzzle_at = now(), updated_at = now()
    where player_id = p_id returning * into s;
  return json_build_object('ok', true, 'rating', s.puzzle_rating, 'diff', d);
end $$;

-- show avatars, name colors and titles in games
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
    white_verified = public.cc_is_verified(wid), black_verified = public.cc_is_verified(bid),
    white_style = public.cc_style(wid), black_style = public.cc_style(bid),
    white_ms = base_ms, black_ms = base_ms, started_at = now(), last_move_at = now(),
    white_seen = now(), black_seen = now(), updated_at = now()
    where id = p_game returning * into g;
  return g;
end $$;
revoke all on function public.cc_start(bigint, bigint) from public, anon, authenticated;

create or replace function public.cc_board(p_tab text, p_limit integer default 50, p_id bigint default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare rows json; mine json; total bigint;
begin
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  with ranked as (
    select s.player_id id, p.name, public.cc_is_verified(s.player_id) as verified, jsonb_build_object('a', s.avatar, 'c', s.name_color, 't', s.title) as style,
      case p_tab when 'puzzles' then s.puzzle_rating when 'wins' then s.wins when 'coins' then s.coins else s.rating end as value,
      case p_tab when 'puzzles' then s.puzzles > 0 when 'wins' then s.wins > 0 when 'coins' then s.coins > 0 else s.games > 0 end as ok
    from public.cc_stats s join public.pr_players p on p.id = s.player_id
  ), r as (
    select id, name, verified, style, value, rank() over (order by value desc) as rank from ranked where ok
  )
  select (select coalesce(json_agg(x order by x.rank, x.id), '[]'::json) from (select * from r order by rank, id limit p_limit) x),
         (select row_to_json(m) from r m where m.id = p_id),
         (select count(*) from r)
    into rows, mine, total;
  return json_build_object('rows', rows, 'me', mine, 'total', total);
end $$;

create or replace function public.cc_profile(p_id bigint)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('ok', p.id is not null, 'id', p.id, 'name', p.name, 'verified', public.cc_is_verified(p.id),
    'rating', coalesce(s.rating, 800), 'games', coalesce(s.games, 0), 'wins', coalesce(s.wins, 0), 'losses', coalesce(s.losses, 0),
    'draws', coalesce(s.draws, 0), 'puzzle_rating', coalesce(s.puzzle_rating, 800), 'puzzles', coalesce(s.puzzles, 0),
    'puzzles_solved', coalesce(s.puzzles_solved, 0), 'online', coalesce(s.seen_at > now() - interval '45 seconds', false),
    'coins', coalesce(s.coins, 0), 'style', jsonb_build_object('a', s.avatar, 'c', s.name_color, 't', s.title))
  from (select p_id as qid) q left join public.pr_players p on p.id = q.qid left join public.cc_stats s on s.player_id = q.qid
$$;

grant execute on function public.cc_wallet(bigint, uuid) to anon, authenticated;
grant execute on function public.cc_buy(bigint, uuid, text) to anon, authenticated;
grant execute on function public.cc_equip(bigint, uuid, text, text) to anon, authenticated;
grant execute on function public.cc_coins_cpu(bigint, uuid, text, numeric, integer) to anon, authenticated;

-- Legendary "Shadow" set (100,000 coins each). The owner (admin) has every item: see cc_owned().
-- Applied as migration "crown_chess_legendary_owner".

-- Redeem codes: cc_codes, cc_redeems, cc_code_make / cc_code_list / cc_code_off (owner only), cc_redeem (everyone, once per code).
-- Applied as migration "crown_chess_redeem_codes".
