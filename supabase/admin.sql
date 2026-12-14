-- Crown Chess: admin powers (only players in cc_admins). Run after chat.sql.
-- Admin board changes are checked by the chess-move Edge Function, then saved by cc_admin_edit.
-- Any online game where the admin uses a power stops being rated.

create table if not exists public.cc_admins (
  player_id  bigint primary key references public.pr_players (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.cc_admins enable row level security;
revoke all on public.cc_admins from anon, authenticated;
insert into public.cc_admins (player_id) select id from public.pr_players where name = 'Abdulloh' on conflict do nothing;

create or replace function public.cc_is_admin(p bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cc_admins where player_id = p)
$$;
revoke all on function public.cc_is_admin(bigint) from public, anon, authenticated;

-- board changes: [{ "ply": moves played before the change, "fen": the new position }]
alter table public.cc_games add column if not exists edits jsonb not null default '[]'::jsonb;

-- save an admin board change (called only by the chess-move Edge Function after it checked the position)
create or replace function public.cc_admin_edit(p_id bigint, p_token uuid, p_game bigint, p_ply integer, p_fen text, p_result text, p_reason text)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  if not public.cc_is_admin(p_id) then return json_build_object('ok', false, 'error', 'notadmin'); end if;
  select * into g from public.cc_games where id = p_game for update;
  if not found or g.status <> 'active' then return json_build_object('ok', false, 'error', 'over'); end if;
  if g.white is distinct from p_id and g.black is distinct from p_id then return json_build_object('ok', false, 'error', 'bad'); end if;
  if g.ply <> p_ply then return json_build_object('ok', false, 'error', 'stale'); end if;
  update public.cc_games set edits = edits || jsonb_build_array(jsonb_build_object('ply', g.ply, 'fen', p_fen)),
    fen = p_fen, rated = false, draw_offer = null, updated_at = now()
    where id = p_game;
  if p_result is not null then perform public.cc_finish(p_game, p_result, p_reason); end if;
  return json_build_object('ok', true);
end $$;
revoke all on function public.cc_admin_edit(bigint, uuid, bigint, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.cc_admin_edit(bigint, uuid, bigint, integer, text, text, text) to service_role;

-- add time to the admin's own clock
create or replace function public.cc_admin_time(p_id bigint, p_token uuid, p_game bigint, p_ms integer)
returns json language plpgsql security definer set search_path = public as $$
declare g public.cc_games;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  if not public.cc_is_admin(p_id) then return json_build_object('ok', false, 'error', 'notadmin'); end if;
  select * into g from public.cc_games where id = p_game for update;
  if not found or g.status <> 'active' or (g.white is distinct from p_id and g.black is distinct from p_id) then
    return json_build_object('ok', false, 'error', 'over');
  end if;
  p_ms := least(greatest(coalesce(p_ms, 60000), 1000), 600000);
  update public.cc_games set
    white_ms = white_ms + case when white = p_id then p_ms else 0 end,
    black_ms = black_ms + case when black = p_id then p_ms else 0 end,
    rated = false, updated_at = now()
    where id = p_game;
  return json_build_object('ok', true);
end $$;
grant execute on function public.cc_admin_time(bigint, uuid, bigint, integer) to anon, authenticated;

-- cc_hello now also says if you are the admin
create or replace function public.cc_hello(p_id bigint, p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  insert into public.cc_stats (player_id, seen_at) values (p_id, now())
    on conflict (player_id) do update set seen_at = now();
  return json_build_object('ok', true, 'verified', public.cc_is_verified(p_id), 'admin', public.cc_is_admin(p_id),
    'requests', (select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'verified', public.cc_is_verified(p.id)) order by f.created_at), '[]'::json)
      from public.cc_friends f join public.pr_players p on p.id = f.a where f.b = p_id and f.status = 'pending'),
    'challenges', (select coalesce(json_agg(json_build_object('game', g.id, 'code', g.code, 'tc', g.tc, 'id', p.id, 'name', p.name,
        'verified', public.cc_is_verified(p.id)) order by g.id), '[]'::json)
      from public.cc_games g join public.pr_players p on p.id = g.seeker
      where g.status = 'waiting' and g.invitee = p_id and g.updated_at > now() - interval '20 seconds'),
    'unread', (select coalesce(json_agg(json_build_object('id', u.sender, 'name', p.name, 'n', u.n, 'last', u.last, 'body', u.body)), '[]'::json)
      from (select sender, count(*) n, max(id) last, (array_agg(body order by id desc))[1] body
            from public.cc_messages where to_id = p_id and not seen group by sender) u
      join public.pr_players p on p.id = u.sender));
end $$;

-- best-move help: the game stops being rated and the opponent is told
alter table public.cc_games add column if not exists assist boolean not null default false;
create or replace function public.cc_admin_assist(p_id bigint, p_token uuid, p_game bigint)
returns json language plpgsql security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  if not public.cc_is_admin(p_id) then return json_build_object('ok', false, 'error', 'notadmin'); end if;
  update public.cc_games set assist = true, rated = false, updated_at = now()
    where id = p_game and status = 'active' and (white = p_id or black = p_id) and not assist;
  return json_build_object('ok', true);
end $$;
grant execute on function public.cc_admin_assist(bigint, uuid, bigint) to anon, authenticated;

-- rating for games against backup opponents (used when nobody else is online)
alter table public.cc_stats add column if not exists bot_at timestamptz;
-- cc_bot_result(p_id, p_token, p_bot_rating, p_score, p_plies): see migration "crown_chess_backup_opponents"

-- Owner panel and bans: cc_stats.country (from the browser's time zone), cc_bans, cc_banned(), cc_auth blocks banned players,
-- cc_hello(p_id, p_token, p_country) reports bans, cc_admin_players / cc_ban / cc_unban (owner only).
-- Applied as migrations "crown_chess_owner_panel_bans" and "crown_chess_board_hide_banned".
