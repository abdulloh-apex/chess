-- Crown Chess: friends, challenges and the chess checkmark.
-- Run after chess.sql.

/* ---------- the blue checkmark in Crown Chess (only the players listed here get it) ---------- */
create table if not exists public.cc_badges (
  player_id  bigint primary key references public.pr_players (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.cc_badges enable row level security;
revoke all on public.cc_badges from anon, authenticated;
insert into public.cc_badges (player_id) select id from public.pr_players where name = 'Abdulloh' on conflict do nothing;

create or replace function public.cc_is_verified(p bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cc_badges where player_id = p)
$$;
revoke all on function public.cc_is_verified(bigint) from public, anon, authenticated;

/* ---------- online dot, challenges ---------- */
alter table public.cc_stats add column if not exists seen_at timestamptz;
alter table public.cc_games add column if not exists invitee bigint references public.pr_players (id) on delete set null;
create index if not exists cc_games_invitee on public.cc_games (invitee) where status = 'waiting';

/* ---------- friends: a asked b; status pending or friends ---------- */
create table if not exists public.cc_friends (
  a          bigint not null references public.pr_players (id) on delete cascade,
  b          bigint not null references public.pr_players (id) on delete cascade,
  status     text   not null default 'pending',
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a <> b)
);
create index if not exists cc_friends_b on public.cc_friends (b);
alter table public.cc_friends enable row level security;
revoke all on public.cc_friends from anon, authenticated;

-- how two players are linked: friends | sent | received | none | me
create or replace function public.cc_relation(p_me bigint, p_other bigint)
returns text language sql stable security definer set search_path = public as $$
  select case
    when p_me = p_other then 'me'
    when exists (select 1 from public.cc_friends where status = 'friends' and ((a = p_me and b = p_other) or (a = p_other and b = p_me))) then 'friends'
    when exists (select 1 from public.cc_friends where status = 'pending' and a = p_me and b = p_other) then 'sent'
    when exists (select 1 from public.cc_friends where status = 'pending' and a = p_other and b = p_me) then 'received'
    else 'none' end
$$;
revoke all on function public.cc_relation(bigint, bigint) from public, anon, authenticated;

-- the chess checkmark replaces the shared one inside Crown Chess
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
    select s.player_id id, p.name, public.cc_is_verified(s.player_id) as verified,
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

create or replace function public.cc_profile(p_id bigint)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('ok', p.id is not null, 'id', p.id, 'name', p.name, 'verified', public.cc_is_verified(p.id),
    'rating', coalesce(s.rating, 800), 'games', coalesce(s.games, 0), 'wins', coalesce(s.wins, 0), 'losses', coalesce(s.losses, 0),
    'draws', coalesce(s.draws, 0), 'puzzle_rating', coalesce(s.puzzle_rating, 800), 'puzzles', coalesce(s.puzzles, 0),
    'puzzles_solved', coalesce(s.puzzles_solved, 0), 'online', coalesce(s.seen_at > now() - interval '45 seconds', false))
  from (select p_id as qid) q left join public.pr_players p on p.id = q.qid left join public.cc_stats s on s.player_id = q.qid
$$;

-- open a friend's link or accept a challenge
create or replace function public.cc_join(p_id bigint, p_token uuid, p_code text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select * into g from public.cc_games where code = upper(trim(p_code)) for update;
  if not found then return json_build_object('ok', false, 'error', 'gone'); end if;
  if g.status = 'waiting' and g.seeker = p_id then
    update public.cc_games set updated_at = now() where id = g.id;   -- still waiting
    return public.cc_game_json(g);
  end if;
  if g.status = 'waiting' and g.invitee is not null and g.invitee <> p_id then
    return json_build_object('ok', false, 'error', 'taken');
  end if;
  if g.status = 'waiting' then g := public.cc_start(g.id, p_id); return public.cc_game_json(g); end if;
  if g.status = 'active' and (g.white = p_id or g.black = p_id) then return public.cc_game_json(g); end if;
  if g.status = 'cancelled' and g.reason = 'declined' then return json_build_object('ok', false, 'error', 'declined'); end if;
  return json_build_object('ok', false, 'error', case when g.status = 'cancelled' then 'gone' else 'taken' end);
end $$;

/* ---------- functions the website calls ---------- */

-- called every few seconds while the website is open: marks you online, returns friend requests and challenges
create or replace function public.cc_hello(p_id bigint, p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  insert into public.cc_stats (player_id, seen_at) values (p_id, now())
    on conflict (player_id) do update set seen_at = now();
  return json_build_object('ok', true, 'verified', public.cc_is_verified(p_id),
    'requests', (select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'verified', public.cc_is_verified(p.id)) order by f.created_at), '[]'::json)
      from public.cc_friends f join public.pr_players p on p.id = f.a where f.b = p_id and f.status = 'pending'),
    'challenges', (select coalesce(json_agg(json_build_object('game', g.id, 'code', g.code, 'tc', g.tc, 'id', p.id, 'name', p.name,
        'verified', public.cc_is_verified(p.id)) order by g.id), '[]'::json)
      from public.cc_games g join public.pr_players p on p.id = g.seeker
      where g.status = 'waiting' and g.invitee = p_id and g.updated_at > now() - interval '20 seconds'));
end $$;

-- find players by name
create or replace function public.cc_search(p_id bigint, p_query text)
returns json language plpgsql stable security definer set search_path = public as $$
declare q text;
begin
  q := lower(btrim(coalesce(p_query, '')));
  if length(q) < 1 or length(q) > 20 then return '[]'::json; end if;
  q := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  return (select coalesce(json_agg(x), '[]'::json) from (
    select p.id, p.name, public.cc_is_verified(p.id) as verified, coalesce(s.rating, 800) as rating,
      coalesce(s.seen_at > now() - interval '45 seconds', false) as online,
      case when p_id is null then 'none' else public.cc_relation(p_id, p.id) end as relation
    from public.pr_players p left join public.cc_stats s on s.player_id = p.id
    where lower(p.name) like q || '%' or (length(q) >= 3 and lower(p.name) like '%' || q || '%')
    order by (lower(p.name) = q) desc, (lower(p.name) like q || '%') desc, p.name ~* '^player [0-9]+$', length(p.name), p.id
    limit 12) x);
end $$;

-- p_action: add | accept | decline | remove
create or replace function public.cc_friend(p_id bigint, p_token uuid, p_other bigint, p_action text)
returns json language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  if p_other is null or p_other = p_id or not exists (select 1 from public.pr_players where id = p_other) then
    return json_build_object('ok', false, 'error', 'bad');
  end if;
  if p_action = 'add' then
    if exists (select 1 from public.cc_friends where a = p_other and b = p_id and status = 'pending') then
      update public.cc_friends set status = 'friends' where a = p_other and b = p_id;
    elsif not exists (select 1 from public.cc_friends where (a = p_id and b = p_other) or (a = p_other and b = p_id)) then
      select count(*) into n from public.cc_friends where a = p_id or b = p_id;
      if n >= 300 then return json_build_object('ok', false, 'error', 'full'); end if;
      insert into public.cc_friends (a, b) values (p_id, p_other);
    end if;
  elsif p_action = 'accept' then
    update public.cc_friends set status = 'friends' where a = p_other and b = p_id and status = 'pending';
  elsif p_action = 'decline' then
    delete from public.cc_friends where a = p_other and b = p_id and status = 'pending';
  elsif p_action = 'remove' then
    delete from public.cc_friends where (a = p_id and b = p_other) or (a = p_other and b = p_id);
  else
    return json_build_object('ok', false, 'error', 'bad');
  end if;
  return json_build_object('ok', true, 'relation', public.cc_relation(p_id, p_other));
end $$;

-- your friends, plus requests you got and sent
create or replace function public.cc_friends_list(p_id bigint, p_token uuid)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  return json_build_object('ok', true,
    'friends', (select coalesce(json_agg(x order by x.online desc, lower(x.name)), '[]'::json) from (
      select p.id, p.name, public.cc_is_verified(p.id) as verified, coalesce(s.rating, 800) as rating,
        coalesce(s.seen_at > now() - interval '45 seconds', false) as online,
        exists (select 1 from public.cc_games g where g.status = 'active' and (g.white = p.id or g.black = p.id) and g.last_move_at > now() - interval '3 minutes') as playing
      from public.cc_friends f
      join public.pr_players p on p.id = case when f.a = p_id then f.b else f.a end
      left join public.cc_stats s on s.player_id = p.id
      where f.status = 'friends' and (f.a = p_id or f.b = p_id)) x),
    'incoming', (select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'verified', public.cc_is_verified(p.id)) order by f.created_at), '[]'::json)
      from public.cc_friends f join public.pr_players p on p.id = f.a where f.b = p_id and f.status = 'pending'),
    'outgoing', (select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'verified', public.cc_is_verified(p.id)) order by f.created_at), '[]'::json)
      from public.cc_friends f join public.pr_players p on p.id = f.b where f.a = p_id and f.status = 'pending'));
end $$;

-- challenge a friend (friend games don't change ratings)
create or replace function public.cc_invite(p_id bigint, p_token uuid, p_friend bigint, p_tc text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games; t record; c text; i integer;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  if public.cc_relation(p_id, p_friend) <> 'friends' then return json_build_object('ok', false, 'error', 'notfriends'); end if;
  select * into t from public.cc_tc_ms(p_tc);
  if t.base_ms is null then return json_build_object('ok', false, 'error', 'bad'); end if;
  update public.cc_games set status = 'cancelled', updated_at = now() where status = 'waiting' and seeker = p_id;
  for i in 1..10 loop
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '') into c from generate_series(1, 6);
    begin
      insert into public.cc_games (tc, base_ms, inc_ms, seeker, rated, code, invitee)
        values (p_tc, t.base_ms, t.inc_ms, p_id, false, c, p_friend) returning * into g;
      return public.cc_game_json(g);
    exception when unique_violation then null; end;
  end loop;
  return json_build_object('ok', false, 'error', 'busy');
end $$;

-- say no to a challenge
create or replace function public.cc_decline(p_id bigint, p_token uuid, p_game bigint)
returns json language plpgsql security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  update public.cc_games set status = 'cancelled', reason = 'declined', updated_at = now()
    where id = p_game and invitee = p_id and status = 'waiting';
  return json_build_object('ok', true);
end $$;

grant execute on function public.cc_hello(bigint, uuid) to anon, authenticated;
grant execute on function public.cc_search(bigint, text) to anon, authenticated;
grant execute on function public.cc_friend(bigint, uuid, bigint, text) to anon, authenticated;
grant execute on function public.cc_friends_list(bigint, uuid) to anon, authenticated;
grant execute on function public.cc_invite(bigint, uuid, bigint, text) to anon, authenticated;
grant execute on function public.cc_decline(bigint, uuid, bigint) to anon, authenticated;
