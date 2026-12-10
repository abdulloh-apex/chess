-- Crown Chess: chat in games and between friends. Run after friends.sql.
-- Messages are private: only the two players (or the two friends) can read them.

create table if not exists public.cc_messages (
  id         bigint generated always as identity primary key,
  sender     bigint not null references public.pr_players (id) on delete cascade,
  game       bigint references public.cc_games (id) on delete cascade,
  to_id      bigint references public.pr_players (id) on delete cascade,
  body       text   not null,
  seen       boolean not null default false,
  created_at timestamptz not null default now(),
  check ((game is null) <> (to_id is null))
);
create index if not exists cc_messages_game on public.cc_messages (game, id) where game is not null;
create index if not exists cc_messages_dm on public.cc_messages (least(sender, to_id), greatest(sender, to_id), id) where to_id is not null;
create index if not exists cc_messages_unread on public.cc_messages (to_id) where to_id is not null and not seen;
create index if not exists cc_messages_sender on public.cc_messages (sender, id desc);
alter table public.cc_messages enable row level security;
revoke all on public.cc_messages from anon, authenticated;

-- is this message OK for kids? returns null if fine, else rude | link | info
create or replace function public.cc_bad_text(p text)
returns text language plpgsql immutable set search_path = public as $$
declare
  bad_sub text[] := array['fuck','fuk','fck','fvck','phuck','shit','bitch','biatch','cunt','dick','cocksuck','pussy','penis','vagina','porn','sex','nigg','nigr',
    'faggot','fagot','retard','raper','rapist','whore','slut','bastard','asshole','dumbass','jackass','fatass','motherf','wank','twat','hitler','nazi','boob',
    'nude','naked','horny','dildo','blowjob','jerkoff','jizz','testicle','butthole','milf','hentai','xxx','kkk','kys','killyourself',
    'blyat','blyad','bljad','pizd','ebat','ebal','yebat','eblan','mudak','pidor','pidar','pidr','gandon','zalupa','shluh','dolboeb','jalab','qotaq'];
  bad_whole text[] := array['ass','arse','cum','tit','tits','hoe','hoes','sexy','cock','cocks','anal','anus','rape','fag','fags','piss','suka','hui','huy','kos','kir','sik'];
  lo text := lower(coalesce(p, ''));
  w text; f text; s text; b text;
begin
  if lo ~ '(https?://|www\.|discord\.gg|\m[a-z0-9-]+\.(com|net|org|io|gg|ru|xyz|me|tv|app|link|co|uk|us|info)\M)' then return 'link'; end if;
  if lo ~ '([0-9][\s().+-]*){7,}' or lo ~ '[a-z0-9._-]+@[a-z0-9-]+\.[a-z]' then return 'info'; end if;
  if lo ~ '\m(snap(chat)?|insta(gram)?|tiktok|whatsapp|telegram|my address|where do you live|how old are you)\M' then return 'info'; end if;
  foreach w in array regexp_split_to_array(lo, '[\s]+') loop
    f := regexp_replace(translate(w, '013457@$!|8', 'oieastasiib'), '[^a-z]', '', 'g');
    if f = '' then continue; end if;
    s := regexp_replace(f, '(.)\1+', '\1', 'g');
    if f = any(bad_whole) or s = any(bad_whole) then return 'rude'; end if;
    foreach b in array bad_sub loop
      if position(b in f) > 0 or position(b in s) > 0 then return 'rude'; end if;
    end loop;
  end loop;
  -- letters split with spaces, like "f u c k"
  for w in select (regexp_matches(translate(lo, '013457@$!|8', 'oieastasiib'), '((?:\m[a-z]\M[^a-z]{0,3}){3,})', 'g'))[1] loop
    f := regexp_replace(w, '[^a-z]', '', 'g');
    s := regexp_replace(f, '(.)\1+', '\1', 'g');
    if f = any(bad_whole) or s = any(bad_whole) then return 'rude'; end if;
    foreach b in array bad_sub loop
      if position(b in f) > 0 or position(b in s) > 0 then return 'rude'; end if;
    end loop;
  end loop;
  return null;
end $$;

-- send a message: p_game for game chat, p_to for a friend
create or replace function public.cc_chat_send(p_id bigint, p_token uuid, p_game bigint, p_to bigint, p_body text)
returns json language plpgsql security definer set search_path = public as $$
declare body text; g public.cc_games; last timestamptz; n integer; bad text; m public.cc_messages;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  body := btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  if body = '' then return json_build_object('ok', false, 'error', 'empty'); end if;
  if length(body) > 200 then return json_build_object('ok', false, 'error', 'long'); end if;
  select max(created_at), count(*) filter (where created_at > now() - interval '1 minute') into last, n
    from public.cc_messages where sender = p_id and created_at > now() - interval '1 minute';
  if last is not null and (now() - last < interval '800 milliseconds' or n >= 20) then
    return json_build_object('ok', false, 'error', 'slow');
  end if;
  if p_game is not null then
    select * into g from public.cc_games where id = p_game;
    if not found or (g.white is distinct from p_id and g.black is distinct from p_id) then return json_build_object('ok', false, 'error', 'bad'); end if;
    if g.status not in ('active', 'done') or (g.status = 'done' and g.updated_at < now() - interval '10 minutes') then
      return json_build_object('ok', false, 'error', 'closed');
    end if;
  elsif p_to is not null then
    if public.cc_relation(p_id, p_to) <> 'friends' then return json_build_object('ok', false, 'error', 'notfriends'); end if;
  else
    return json_build_object('ok', false, 'error', 'bad');
  end if;
  bad := public.cc_bad_text(body);
  if bad is not null then return json_build_object('ok', false, 'error', bad); end if;
  insert into public.cc_messages (sender, game, to_id, body) values (p_id, p_game, case when p_game is null then p_to end, body) returning * into m;
  return json_build_object('ok', true, 'id', m.id, 'body', m.body, 'at', m.created_at);
end $$;

-- messages in a game, newer than p_after
create or replace function public.cc_chat_get(p_id bigint, p_token uuid, p_game bigint, p_after bigint default 0)
returns json language plpgsql security definer set search_path = public as $$
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  if not exists (select 1 from public.cc_games where id = p_game and (white = p_id or black = p_id)) then
    return json_build_object('ok', false, 'error', 'bad');
  end if;
  return json_build_object('ok', true, 'messages', (select coalesce(json_agg(x order by x.id), '[]'::json) from (
    select id, sender, body, created_at as at from public.cc_messages
    where game = p_game and id > coalesce(p_after, 0) order by id desc limit 100) x));
end $$;

-- messages with a friend, newer than p_after (also marks them as read)
create or replace function public.cc_dm_get(p_id bigint, p_token uuid, p_friend bigint, p_after bigint default 0)
returns json language plpgsql security definer set search_path = public as $$
declare msgs json;
begin
  if public.cc_auth(p_id, p_token) is null then return json_build_object('ok', false, 'error', 'auth'); end if;
  select coalesce(json_agg(x order by x.id), '[]'::json) into msgs from (
    select id, sender, body, created_at as at from public.cc_messages
    where to_id is not null and least(sender, to_id) = least(p_id, p_friend) and greatest(sender, to_id) = greatest(p_id, p_friend)
      and id > coalesce(p_after, 0) order by id desc limit 100) x;
  update public.cc_messages set seen = true where to_id = p_id and sender = p_friend and not seen;
  return json_build_object('ok', true, 'friends', public.cc_relation(p_id, p_friend) = 'friends', 'messages', msgs);
end $$;

-- cc_hello now also says how many unread messages you have from each friend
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
      where g.status = 'waiting' and g.invitee = p_id and g.updated_at > now() - interval '20 seconds'),
    'unread', (select coalesce(json_agg(json_build_object('id', u.sender, 'name', p.name, 'n', u.n, 'last', u.last, 'body', u.body)), '[]'::json)
      from (select sender, count(*) n, max(id) last, (array_agg(body order by id desc))[1] body
            from public.cc_messages where to_id = p_id and not seen group by sender) u
      join public.pr_players p on p.id = u.sender));
end $$;

grant execute on function public.cc_chat_send(bigint, uuid, bigint, bigint, text) to anon, authenticated;
grant execute on function public.cc_chat_get(bigint, uuid, bigint, bigint) to anon, authenticated;
grant execute on function public.cc_dm_get(bigint, uuid, bigint, bigint) to anon, authenticated;
revoke all on function public.cc_bad_text(text) from public, anon, authenticated;
