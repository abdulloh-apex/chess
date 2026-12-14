// Online: player names (shared with Powder Rush and Crown Racers), games, ratings, leaderboard.
export const LB = { url: 'https://qcwrkqcoehmpftdwwkwj.supabase.co', key: 'sb_publishable_S1aFNRGCgsl8yxPbBEGd6g_g6iJyaj9' };

// Powder Rush keeps your player in 'pr2_me' on this same website, so all games share one name
const shared = {
  get(k, d) { try { const v = localStorage.getItem('pr2_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('pr2_' + k, JSON.stringify(v)); } catch (e) {} },
};

export const net = {
  me: null, joinFailed: false, offset: 0, listeners: new Set(),
  onChange(f) { this.listeners.add(f); },
  emit() { for (const f of this.listeners) f(this.me); },
};
{ const m = shared.get('me', null); net.me = m && m.id && m.token ? m : null; }

function headers() {
  const h = { 'Content-Type': 'application/json', apikey: LB.key };
  if (LB.key.startsWith('eyJ')) h.Authorization = 'Bearer ' + LB.key;
  return h;
}

async function call(url, opts, ms = 10000) {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    if (!r.ok && r.status >= 500) throw new Error('http ' + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}

export const rpc = (fn, args) => call(LB.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: headers(), body: JSON.stringify(args || {}) });

let joining = null;
export function ensureJoined() {
  if (net.me) return Promise.resolve(net.me);
  if (joining) return joining;
  joining = rpc('pr_join').then(r => {
    if (r && r.id && r.token) { net.me = { id: r.id, token: r.token, name: r.name }; shared.set('me', net.me); net.joinFailed = false; net.emit(); }
    return net.me;
  }).catch(() => { net.joinFailed = true; net.emit(); return null; }).finally(() => { joining = null; });
  return joining;
}

export async function syncMe() {
  if (!net.me) return ensureJoined();
  try {
    const r = await rpc('pr_me', { p_id: net.me.id, p_token: net.me.token });
    if (r && r.ok) { net.me.name = r.name; net.me.verified = !!r.verified; shared.set('me', net.me); net.joinFailed = false; net.emit(); }
    else if (r && r.error === 'auth') { net.me = null; shared.set('me', null); net.emit(); return ensureJoined(); }
  } catch (e) { net.joinFailed = true; net.emit(); }
  return net.me;
}

export const isDefaultName = n => /^player\s*\d+$/i.test(n || '');

/* ---------- name rules (the database checks these again) ---------- */
const BAD_SUB = ['fuck','fuk','fck','fvck','phuck','shit','bitch','biatch','cunt','dick','cocksuck','pussy','penis','vagina','porn','sex','nigg','nigr','faggot','fagot','retard','raper','rapist','whore','slut','bastard','asshole',
  'dumbass','jackass','fatass','smartass','motherf','wank','twat','hitler','nazi','boob','nude','naked','horny','dildo','blowjob','jerkoff','jizz','testicle','butthole','milf','hentai','xxx','kkk',
  'blyat','blyad','bljad','pizd','ebat','ebal','yebat','eblan','mudak','pidor','pidar','pidr','gandon','zalupa','shluh','dolboeb','jalab','qotaq'];
const BAD_WHOLE = ['ass','arse','cum','tit','tits','hoe','hoes','sexy','damn','crap','cock','cocks','anal','anus','rape','fag','fags','piss','suka','hui','huy','kos','kir','sik','poo','butt'];
const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '|': 'i', '8': 'b' };
const normName = t => t.toLowerCase().replace(/[013457@$!|8]/g, c => LEET[c]).replace(/[^a-z]/g, '');
const squash = s => s.replace(/(.)\1+/g, '$1');
export const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim();
const nameKey = t => t.toLowerCase().replace(/[01!|3@4$578]/g, c => LEET[c] || c).replace(/[^a-z0-9]/g, '');
export function nameError(n) {
  const t = cleanName(n), lo = t.toLowerCase();
  if (t.length < 3) return 'short';
  if (t.length > 16) return 'long';
  if (!/^[A-Za-z0-9 _.-]+$/.test(t) || !/[A-Za-z]/.test(t)) return 'chars';
  const key = nameKey(t);
  if (key.startsWith('player') || ['admin','owner','moderator','mod','system','powderrush','hexracers','crownracers','crownchess'].includes(key)) return 'reserved';
  const flat = normName(t), sq = squash(flat);
  if (BAD_SUB.some(w => flat.includes(w) || sq.includes(w))) return 'rude';
  if (BAD_WHOLE.includes(flat) || BAD_WHOLE.includes(sq)) return 'rude';
  for (const w of lo.split(/[ _.-]+/)) { const nw = normName(w); if (BAD_WHOLE.includes(nw) || BAD_WHOLE.includes(squash(nw))) return 'rude'; }
  return null;
}
export const NAME_MSG = {
  short: 'Names need at least 3 characters.', long: 'Names can be up to 16 characters.',
  chars: 'Use letters and numbers. Spaces, - _ and . are OK too.', reserved: 'That name is saved for something else. Pick another!',
  rude: "Let's keep it friendly. Pick another name!", taken: 'Someone already has that name. Try another one!',
  auth: 'Something went wrong. Try again in a moment.', net: "Can't reach the internet right now. Try again later.",
};

export async function rename(v) {
  const err = nameError(v); if (err) return { ok: false, error: err };
  const p = await ensureJoined(); if (!p) return { ok: false, error: 'net' };
  try {
    const r = await rpc('pr_rename', { p_id: p.id, p_token: p.token, p_name: cleanName(v) });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'auth' };
    net.me.name = r.name; shared.set('me', net.me); net.emit();
    return { ok: true, name: r.name };
  } catch (e) { return { ok: false, error: 'net' }; }
}

/* ---------- server clock ---------- */
export const serverNow = () => Date.now() + net.offset;
export async function syncClock() {
  try {
    const t0 = Date.now(); const s = await rpc('cc_now'); const t1 = Date.now();
    if (typeof s === 'number') net.offset = s - (t0 + t1) / 2;
  } catch (e) {}
}

/* ---------- games ---------- */
const auth = () => ({ p_id: net.me.id, p_token: net.me.token });
export const seek = tc => rpc('cc_seek', { ...auth(), p_tc: tc });
export const cancelSeek = () => net.me ? rpc('cc_cancel', auth()).catch(() => {}) : Promise.resolve();
export const challenge = tc => rpc('cc_challenge', { ...auth(), p_tc: tc });
export const joinCode = code => rpc('cc_join', { ...auth(), p_code: code });
export const resign = g => rpc('cc_resign', { ...auth(), p_game: g });
export const draw = (g, action) => rpc('cc_draw', { ...auth(), p_game: g, p_action: action });
export const claim = g => rpc('cc_claim', { ...auth(), p_game: g });
export const ping = async g => {
  const t0 = Date.now();
  const r = await rpc('cc_ping', { ...auth(), p_game: g });
  const t1 = Date.now();
  if (r && r.now && t1 - t0 < 1500) net.offset = r.now - (t0 + t1) / 2;
  return r;
};
export const lobby = () => rpc('cc_lobby');
export const profile = id => rpc('cc_profile', { p_id: id });
export const board = (tab, limit) => rpc('cc_board', { p_tab: tab, p_limit: limit || 50, p_id: net.me ? net.me.id : null });
export const puzzleResult = (pid, prating, solved) => rpc('cc_puzzle', { ...auth(), p_puzzle: pid, p_prating: prating, p_solved: solved });

export function sendMove(game, ply, uci) {
  return call(LB.url + '/functions/v1/chess-move', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: net.me.id, token: net.me.token, game, ply, move: uci }),
  }, 15000);
}

export async function getGame(id) {
  const r = await call(`${LB.url}/rest/v1/cc_games?id=eq.${id}&select=*`, { headers: headers() });
  return Array.isArray(r) ? r[0] || null : null;
}

export async function activeGame() {
  if (!net.me) return null;
  const id = net.me.id;
  const r = await call(`${LB.url}/rest/v1/cc_games?status=eq.active&or=(white.eq.${id},black.eq.${id})&select=*&order=id.desc&limit=1`, { headers: headers() });
  return Array.isArray(r) ? r[0] || null : null;
}

export async function recentGames(limit = 10) {
  if (!net.me) return [];
  const id = net.me.id;
  const r = await call(`${LB.url}/rest/v1/cc_games?status=eq.done&or=(white.eq.${id},black.eq.${id})&select=id,tc,white,black,white_name,black_name,white_rating,black_rating,result,reason,white_diff,black_diff,rated,ply,updated_at&order=id.desc&limit=${limit}`, { headers: headers() });
  return Array.isArray(r) ? r : [];
}

/* live updates: Supabase Realtime, with polling as a backup */
let sb = null;
function client() {
  if (!sb && window.supabase && window.supabase.createClient) {
    try { sb = window.supabase.createClient(LB.url, LB.key, { auth: { persistSession: false, autoRefreshToken: false } }); } catch (e) { sb = null; }
  }
  return sb;
}

export function watchGame(id, onRow) {
  let stopped = false, live = false, ch = null, timer = null, last = '';
  const deliver = row => {
    if (stopped || !row) return;
    const key = row.updated_at + '|' + row.ply + '|' + row.status + '|' + row.draw_offer;
    if (key === last) return;
    last = key; onRow(row);
  };
  const poll = async () => {
    if (stopped) return;
    try { deliver(await getGame(id)); } catch (e) {}
    timer = setTimeout(poll, live ? 4000 : 2000);
  };
  const c = client();
  if (c) {
    ch = c.channel('cc_game_' + id)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'cc_games', filter: 'id=eq.' + id }, p => deliver(p.new))
      .subscribe(status => { live = status === 'SUBSCRIBED'; });
  }
  poll();
  return {
    refresh: () => getGame(id).then(deliver).catch(() => {}),
    stop() { stopped = true; clearTimeout(timer); if (ch && sb) sb.removeChannel(ch); },
  };
}

/* ---------- friends ---------- */
export const hello = country => rpc('cc_hello', { ...auth(), p_country: country || null });
export const search = q => rpc('cc_search', { p_id: net.me ? net.me.id : null, p_query: q });
export const friend = (other, action) => rpc('cc_friend', { ...auth(), p_other: other, p_action: action });
export const friendsList = () => rpc('cc_friends_list', auth());
export const invite = (friendId, tc) => rpc('cc_invite', { ...auth(), p_friend: friendId, p_tc: tc });
export const decline = g => rpc('cc_decline', { ...auth(), p_game: g });

/* ---------- chat ---------- */
export const chatSend = (game, to, body) => rpc('cc_chat_send', { ...auth(), p_game: game || null, p_to: to || null, p_body: body });
export const chatGet = (game, after) => rpc('cc_chat_get', { ...auth(), p_game: game, p_after: after || 0 });
export const dmGet = (friend, after) => rpc('cc_dm_get', { ...auth(), p_friend: friend, p_after: after || 0 });

/* ---------- admin (the server checks you are the admin) ---------- */
export function sendEdit(game, ply, fen) {
  return call(LB.url + '/functions/v1/chess-move', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: net.me.id, token: net.me.token, game, ply, edit: fen }),
  }, 15000);
}
export const adminTime = (game, ms) => rpc('cc_admin_time', { ...auth(), p_game: game, p_ms: ms });
export const adminAssist = game => rpc('cc_admin_assist', { ...auth(), p_game: game });
export const botResult = (rating, score, plies) => rpc('cc_bot_result', { ...auth(), p_bot_rating: rating, p_score: score, p_plies: plies });

/* ---------- coins and shop ---------- */
export const wallet = () => rpc('cc_wallet', auth());
export const buy = item => rpc('cc_buy', { ...auth(), p_item: item });
export const equip = (slot, item) => rpc('cc_equip', { ...auth(), p_slot: slot, p_item: item });
export const coinsCpu = (bot, score, plies) => rpc('cc_coins_cpu', { ...auth(), p_bot: bot, p_score: score, p_plies: plies });

/* ---------- codes ---------- */
export const redeem = code => rpc('cc_redeem', { ...auth(), p_code: code });
export const codeMake = (code, coins, item, uses) => rpc('cc_code_make', { ...auth(), p_code: code, p_coins: coins, p_item: item, p_uses: uses });
export const codeList = () => rpc('cc_code_list', auth());
export const codeOff = code => rpc('cc_code_off', { ...auth(), p_code: code });

/* ---------- owner panel ---------- */
export const adminPlayers = (search, sort) => rpc('cc_admin_players', { ...auth(), p_search: search || '', p_sort: sort || 'seen', p_limit: 200 });
export const ban = (player, hours, reason) => rpc('cc_ban', { ...auth(), p_player: player, p_hours: hours, p_reason: reason || null });
export const unban = player => rpc('cc_unban', { ...auth(), p_player: player });
