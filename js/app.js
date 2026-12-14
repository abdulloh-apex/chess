// Crown Chess — main app
import { Chess } from '../vendor/chess.js';
import { Board, pieceSrc } from './board.js';
import { Engine } from './engine.js';
import { SFX, setSound, moveSound } from './sound.js';
import * as On from './online.js';
import { loadPuzzles, pickPuzzle, dailyPuzzle, todayKey, themeName } from './puzzles.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uciOf = m => m.from + m.to + (m.promotion || '');
const VB = '<svg class="vb" aria-label="Verified"><use href="#i-check"/></svg>';
const parseTs = s => { if (!s) return 0; let t = Date.parse(s); if (isNaN(t)) t = Date.parse(String(s).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')); return t || 0; };

/* ---------------- saved settings ---------------- */
const SKEY = 'cc_save_v1';
const S = Object.assign({
  theme: 'green', sound: true, dots: true, coords: true, queen: false,
  beaten: [], botId: 'pip', botColor: 'w', tc: '5+0', friendTc: '10+0',
  seen: [], plocal: 800, streak: 0, best: 0, daily: '', namePrompted: false, chat: true,
}, (() => { try { return JSON.parse(localStorage.getItem(SKEY) || '{}'); } catch (e) { return {}; } })());
const save = () => { try { localStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) {} };

const THEMES = {
  green: ['#ebecd0', '#739552'], brown: ['#f0d9b5', '#b58863'], blue: ['#dee3e6', '#8ca2ad'],
  purple: ['#efe6fa', '#8877b7'], coral: ['#f6e7d8', '#d08a6c'], night: ['#c9ccd1', '#59616e'],
  shadow: ['#7f93c4', '#2a3a66'], ice: ['#eaf6fb', '#7fb5d1'], candy: ['#ffe3f1', '#f17fb4'], ocean: ['#d7f0f2', '#2f8a99'], lava: ['#f4d9c4', '#b8442f'], royal: ['#f5e9c8', '#b08a2e'],
};
const FREE_THEMES = ['green', 'brown', 'blue'];
const themeOK = k => FREE_THEMES.includes(k) || W.owned.has('b_' + k);
function applyTheme() {
  document.body.dataset.pcs = S.pieces && W.owned.has('p_' + S.pieces) ? S.pieces : '';
  const [l, d] = THEMES[S.theme] || THEMES.green;
  document.documentElement.style.setProperty('--lt', l);
  document.documentElement.style.setProperty('--dk', d);
}

/* ---------------- bots ---------------- */
const BOTS = [
  { id: 'pip', name: 'Pip', rating: 250, piece: 'p', bg: '#e9a23b', desc: 'Just learned how the pieces move.', lvl: { random: 0.6, skill: 0, depth: 1 },
    hi: "Hi! I'm Pip. I just learned chess!", win: 'I won?! Yay!', lose: 'Good game! You are really good!' },
  { id: 'kit', name: 'Kit', rating: 600, piece: 'n', bg: '#3fa7d6', desc: 'Loves jumping knights around.', lvl: { random: 0.3, skill: 0, depth: 2 },
    hi: "Hey! I'm Kit. Watch out for my knights!", win: 'Hop hop, I won!', lose: 'Wow, nice moves!' },
  { id: 'bea', name: 'Bea', rating: 1000, piece: 'b', bg: '#9b65d8', desc: 'Knows the basics and sets little traps.', lvl: { random: 0.1, skill: 2, depth: 4 },
    hi: "Hello, I'm Bea. Let's have a fun game.", win: 'My trap worked!', lose: 'You saw through my tricks. Well played!' },
  { id: 'rocco', name: 'Rocco', rating: 1400, piece: 'r', bg: '#d9583b', desc: 'A solid club player. Hard to trick.', lvl: { elo: 1400, movetime: 400 },
    hi: "I'm Rocco. I don't give pieces away.", win: 'Solid as a rook.', lose: 'Okay, you got me. Good game.' },
  { id: 'nova', name: 'Queen Nova', rating: 1800, piece: 'q', bg: '#d63c7a', desc: 'Strong and sharp. Attacks fast.', lvl: { elo: 1800, movetime: 600 },
    hi: 'Queen Nova here. Ready to be attacked?', win: 'The queen wins again.', lose: 'Impressive. You earned that.' },
  { id: 'king', name: 'King Crown', rating: 2200, piece: 'k', bg: '#3b7d4f', desc: 'An expert. Very few mistakes.', lvl: { elo: 2200, movetime: 900 },
    hi: 'Welcome to my castle.', win: 'Long live the king.', lose: 'You beat the king! Amazing!' },
  { id: 'master', name: 'Crown Master', rating: 3000, piece: 'k', bg: '#1b1a17', gold: true, desc: 'Full power. Can anyone beat it?', lvl: { skill: 20, movetime: 1500 },
    hi: 'I am the Crown Master.', win: 'As expected.', lose: 'What?! That is not possible!' },
];
const botById = id => BOTS.find(b => b.id === id) || BOTS[0];
const botAv = b => `background-color:${b.bg};background-image:url(${pieceSrc(b.gold ? 'b' : 'w', b.piece)})${b.gold ? ';box-shadow:inset 0 0 0 2px #f5c542' : ''}`;

/* ---------------- shared game view ---------------- */
const board = new Board($('board'), {
  legalMoves: sq => (G && G.line && G.canMove() && G.line.chess.get(sq)) ? G.line.chess.moves({ square: sq, verbose: true }) : [],
  onMove: (f, t, p) => G && G.userMove(f, t, p),
  onIllegal: () => SFX.illegal(),
  autoQueen: () => S.queen,
  adminClick: sq => adminClick(sq),
});
board.showDots = S.dots;
board.setCoords(S.coords);
const engine = new Engine();

let G = null;          // the controller shown in the game view
let view = 0;          // which move we are looking at (index into fens)
let flipped = false;

// a chess game with a history we can browse
class Line {
  constructor(fen = START) { this.chess = new Chess(fen); this.fens = [fen]; this.moves = []; }
  play(m) { const mv = this.chess.move(m); this.moves.push(mv); this.fens.push(this.chess.fen()); return mv; }
  // an admin change: the board jumps to a new position
  edit(fen) { this.chess.load(fen); this.moves.push({ edit: true, san: '👑', from: null, to: null, color: null }); this.fens.push(this.chess.fen()); }
  undo() {
    const last = this.moves.pop(); this.fens.pop();
    if (last && last.edit) this.rebuild(); else this.chess.undo();
  }
  rebuild() {
    const c = new Chess(this.fens[0]);
    this.moves.forEach((m, i) => { if (m.edit) c.load(this.fens[i + 1]); else c.move(m.san); });
    this.chess = c;
  }
  get ply() { return this.moves.length; }
}

function kingSq(fen) {
  const c = new Chess(fen);
  if (!c.inCheck()) return null;
  const t = c.turn();
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === t) return p.square;
  return null;
}

function showPosition(animate = true) {
  if (!G || !G.line) return;
  const L = G.line;
  view = Math.max(0, Math.min(view, L.ply));
  const fen = L.fens[view];
  const mv = L.moves[view - 1];
  board.setPosition(fen, { animate, lastMove: mv && !mv.edit ? [mv.from, mv.to] : (mv ? null : (G.preLast || null)), check: kingSq(fen) });
  board.setMovable(G.canMove() ? G.my : null);
  renderMoves();
  renderBars();
  renderAdmin();
  adminAuto();
}

function goLive(animate = true) { if (G && G.line) { view = G.line.ply; showPosition(animate); } }
function live() { return G && G.line && view === G.line.ply; }

function renderMoves() {
  const L = G && G.line, ol = $('mlist');
  if (!L || !G.showMoves) { $('movesBox').classList.add('hidden'); return; }
  $('movesBox').classList.remove('hidden');
  let html = '', row = null;
  const flush = () => { if (row) { html += `<li><span class="n">${row.n}.</span>${row.w}${row.b}</li>`; row = null; } };
  const cell = i => `<span class="m${view === i ? ' cur' : ''}" data-i="${i}">${esc(L.moves[i - 1].san)}</span>`;
  L.moves.forEach((m, k) => {
    const i = k + 1;
    if (m.edit) { flush(); html += `<li class="ed"><span class="m${view === i ? ' cur' : ''}" data-i="${i}">👑 Admin changed the board</span></li>`; return; }
    const f = L.fens[k].split(' '), num = f[5] || '1';
    if (f[1] === 'w') { flush(); row = { n: num, w: cell(i), b: '' }; }
    else if (row && row.n === num && !row.b) row.b = cell(i);
    else { flush(); row = { n: num, w: '<span class="m">…</span>', b: cell(i) }; }
  });
  flush();
  ol.innerHTML = html;
  const cur = ol.querySelector('.cur');
  if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  else ol.scrollTop = ol.scrollHeight;
}
$('mlist').addEventListener('click', e => { const m = e.target.closest('[data-i]'); if (m) { view = Number(m.dataset.i); showPosition(false); } });
$('navFirst').onclick = () => { view = 0; showPosition(false); };
$('navPrev').onclick = () => { if (view > 0) { view--; showPosition(true); } };
$('navNext').onclick = () => { if (G && G.line && view < G.line.ply) { view++; showPosition(true); playSoundAt(view); } };
$('navLast').onclick = () => goLive(false);
$('flipBtn').onclick = () => { flipped = !flipped; orient(); };
document.addEventListener('keydown', e => {
  if (!$('v-game').classList.contains('on') || e.target.closest('input')) return;
  if (e.key === 'ArrowLeft') $('navPrev').click();
  else if (e.key === 'ArrowRight') $('navNext').click();
  else if (e.key === 'ArrowUp') $('navFirst').click();
  else if (e.key === 'ArrowDown') $('navLast').click();
});
function playSoundAt(i) { const L = G.line, mv = L.moves[i - 1]; if (mv) moveSound(mv, !!kingSq(L.fens[i])); }

function orient() {
  const base = G && G.my ? G.my : 'w';
  board.setOrientation(flipped ? (base === 'w' ? 'b' : 'w') : base);
  renderBars();
}

// material and captured pieces for the player bars
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function captured(fen) {
  const cnt = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) {
    if (!/[pnbrqPNBRQ]/.test(ch)) continue;
    cnt[ch === ch.toUpperCase() ? 'w' : 'b'][ch.toLowerCase()]++;
  }
  const full = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const out = { w: [], b: [] }; let mat = 0;
  for (const t of ['q', 'r', 'b', 'n', 'p']) {
    for (let i = cnt.b[t]; i < full[t]; i++) out.w.push(t);   // white captured these black pieces
    for (let i = cnt.w[t]; i < full[t]; i++) out.b.push(t);
    mat += (cnt.w[t] - cnt.b[t]) * VAL[t];
  }
  return { out, mat };
}

function renderBars() {
  if (!G || !G.players) return;
  const bottom = board.orientation, top = bottom === 'w' ? 'b' : 'w';
  const fen = G.line ? G.line.fens[Math.max(0, Math.min(view, G.line.ply))] : START;
  const cap = captured(fen);
  for (const [id, c] of [['pBot', bottom], ['pTop', top]]) {
    const el = $(id), p = G.players[c] || { name: '?' };
    const av = el.querySelector('.av');
    const st = p.style || {};
    av.setAttribute('style', p.avStyle || '');
    av.className = 'av' + (!p.avStyle && st.a && AV[st.a] ? ' emo' : '') + (!p.avStyle && st.a === 'a_shadow' ? ' av-shadow' : '');
    av.textContent = p.avStyle ? '' : (st.a && AV[st.a]) || (p.name || '?').trim().charAt(0).toUpperCase();
    el.querySelector('.pn b').innerHTML = nameHTML(p.name, st) + (p.verified ? VB : '') + (p.rating ? `<i class="rt">(${esc(p.rating)})</i>` : '') + titleHTML(st);
    const other = c === 'w' ? 'b' : 'w';
    const lead = c === 'w' ? cap.mat : -cap.mat;
    el.querySelector('.cap').innerHTML = cap.out[c].map(t => `<img src="${pieceSrc(other, t)}" alt="">`).join('') + (lead > 0 ? `<em>+${lead}</em>` : '');
    el.querySelector('.clock').classList.toggle('hidden', !G.clocks);
  }
  if (G.clocks) G.tickClocks?.();
}

function setPanel(title, icon, body, actions) {
  $('phead').innerHTML = `<svg><use href="#i-${icon}"/></svg><span>${esc(title)}</span>`;
  $('pbody').innerHTML = body || '';
  $('pact').innerHTML = (actions || '') + adminButton();
  $('chatBox').classList.add('hidden');
  renderAdmin();
}

let toastT = 0;
function toast(msg, ms = 1600) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms);
}
let bubbleT = 0;
function bubble(msg, ms = 3200) {
  const b = $('bubble'); if (!msg) { b.classList.add('hidden'); return; }
  b.textContent = msg; b.classList.remove('hidden');
  clearTimeout(bubbleT); bubbleT = setTimeout(() => b.classList.add('hidden'), ms);
}

/* ---------------- modal ---------------- */
let modalClose = null;
function openModal(html, onClose) {
  if (modalClose) { const f = modalClose; modalClose = null; f(); }
  $('mbox').className = 'mbox';
  $('mbox').innerHTML = `<button type="button" class="x" aria-label="Close"><svg><use href="#i-x"/></svg></button>` + html;
  $('modal').classList.remove('hidden');
  modalClose = onClose || null;
  $('mbox').querySelector('.x').onclick = closeModal;
}
function closeModal() { $('modal').classList.add('hidden'); const f = modalClose; modalClose = null; if (f) f(); }
$('modal').addEventListener('pointerdown', e => { if (e.target === $('modal')) closeModal(); });

function confirmBox(title, text, yes, onYes) {
  openModal(`<h2>${esc(title)}</h2><p class="muted center" style="margin:0">${esc(text)}</p>
    <div class="arow"><button type="button" class="btn" id="cNo">Cancel</button><button type="button" class="btn green" id="cYes">${esc(yes)}</button></div>`);
  $('cNo').onclick = closeModal;
  $('cYes').onclick = () => { closeModal(); onYes(); };
}

// result popup. r: { title, sub, win:'w'|'b'|null, my, diff, buttons:[[label, fn, green]] }
function showResult(r) {
  const p = G.players;
  const pv = c => `<div class="p${r.win === c ? ' win' : ''}">${p[c].avStyle ? `<span class="av" style="${p[c].avStyle}"></span>` : avHTML(p[c].name, p[c].style)}${nameHTML(p[c].name, p[c].style)}</div>`;
  const diff = (r.diff === null || r.diff === undefined ? '' : `<div class="diff ${r.diff >= 0 ? 'df up' : 'df dn'}">${r.diff >= 0 ? '+' : ''}${r.diff} rating</div>`)
    + (r.coins ? `<div class="coinsgot">+${r.coins} 🪙</div>` : '');
  if (r.win && r.win === (G && G.my)) playEffect();
  openModal(`<div class="res-top"><svg class="crn"><use href="#i-crown"/></svg><h2>${esc(r.title)}</h2><p>${esc(r.sub)}</p></div>
    <div class="res-vs">${pv('w')}<em>vs</em>${pv('b')}</div>${diff}
    <div class="arow">${r.buttons.map((b, i) => `<button type="button" class="btn${b[2] ? ' green' : ''}" data-b="${i}">${esc(b[0])}</button>`).join('')}</div>
    <button type="button" class="btn ghost sm" id="resLook"><svg><use href="#i-eye"/></svg>Look at the game</button>`);
  $('mbox').querySelectorAll('[data-b]').forEach(el => { el.onclick = () => { closeModal(); r.buttons[Number(el.dataset.b)][1](); }; });
  $('resLook').onclick = closeModal;
}

const REASON = {
  checkmate: 'by checkmate', resign: 'by resignation', timeout: 'on time', abandon: 'because the other player left',
  stalemate: 'by stalemate', repetition: 'by repetition', fifty: 'by the 50-move rule', material: 'by not enough pieces to win',
  agreement: 'by agreement', aborted: 'Game aborted', admin: 'by admin power 👑',
};


/* ---------------- chat ---------------- */
const QUICK = ['Hi! 👋', 'Good luck!', 'Nice move!', 'Oops 😅', 'Good game!', 'Thanks!', 'Rematch?'];
const CHAT_ERR = {
  rude: "Let's keep it friendly! That message was not sent.", link: 'Links are not allowed in chat.',
  info: 'To stay safe, never share your phone number, email, address or social media.',
  slow: 'Slow down a little!', long: 'That message is too long.', notfriends: 'You can only chat with friends.',
  closed: 'This chat is closed now.', net: "Couldn't send. Try again.",
};
class ChatView {
  constructor(root) {
    this.root = root; this.box = root.querySelector('.cmsgs'); this.form = root.querySelector('.cform'); this.input = this.form.querySelector('input');
    this.key = null; this.last = 0; this.timer = 0; this.muted = false;
    this.form.addEventListener('submit', e => { e.preventDefault(); this.send(this.input.value); });
    const q = root.querySelector('.cquick');
    if (q) {
      this.quick = q;
      q.addEventListener('click', e => { const b = e.target.closest('button'); if (b) this.send(b.textContent, true); });
    }
  }
  // o: { key, me, names, fetch(after), post(body), every, alive(), empty, onNew(n) }
  start(o) {
    if (this.quick) this.quick.innerHTML = QUICK.concat(...SHOP.filter(i => i.slot === 'chat' && W.owned.has(i.id)).map(i => i.msgs)).map(t => `<button type="button">${esc(t)}</button>`).join('');
    if (this.key === o.key) { this.o = o; return; }
    this.stop(); this.o = o; this.key = o.key; this.last = 0; this.muted = false;
    this.box.innerHTML = `<div class="cempty">${esc(o.empty || 'No messages yet. Say hi!')}</div>`;
    this.poll(true);
  }
  stop() { clearTimeout(this.timer); this.key = null; }
  async poll(first) {
    clearTimeout(this.timer);
    const key = this.key; if (!key) return;
    try { const r = await this.o.fetch(this.last); if (key !== this.key) return; if (r && r.ok) this.add(r.messages, !first); } catch (e) {}
    if (key === this.key && (!this.o.alive || this.o.alive())) this.timer = setTimeout(() => this.poll(), this.o.every || 2500);
  }
  add(list, fromPoll) {
    let fresh = 0;
    for (const m of list || []) {
      if (m.id <= this.last) continue;
      this.last = m.id;
      const mine = m.sender === this.o.me;
      if (!mine && this.muted) continue;
      if (!mine) fresh++;
      this.box.querySelector('.cempty')?.remove();
      const d = document.createElement('div');
      d.className = 'cm' + (mine ? ' me' : '');
      d.innerHTML = (mine ? '' : `<i>${esc((this.o.names || {})[m.sender] || '')}</i>`) + esc(m.body);
      this.box.appendChild(d);
    }
    this.box.scrollTop = this.box.scrollHeight;
    if (fresh && fromPoll) this.o.onNew?.(fresh);
  }
  note(text, bad) {
    this.box.querySelector('.cempty')?.remove();
    const d = document.createElement('div'); d.className = 'cnote' + (bad ? ' bad' : ''); d.textContent = text;
    this.box.appendChild(d); this.box.scrollTop = this.box.scrollHeight;
  }
  async send(text, quick) {
    text = String(text || '').trim();
    if (!text || !this.key) return;
    if (!quick) this.input.value = '';
    let r = null;
    try { r = await this.o.post(text); } catch (e) {}
    if (r && r.ok) { this.add([{ id: r.id, sender: this.o.me, body: r.body }]); SFX.click(); return; }
    if (!quick && (!r || r.error === 'slow')) this.input.value = text;
    this.note(CHAT_ERR[r && r.error] || CHAT_ERR.net, true);
    SFX.illegal();
  }
}
const gameChat = new ChatView($('chatBox'));
$('chatMute').onclick = () => {
  gameChat.muted = !gameChat.muted;
  $('chatMute').classList.toggle('on', gameChat.muted);
  gameChat.note(gameChat.muted ? 'You muted the other player. You won\'t see their messages.' : 'Unmuted.');
};

// a small message at the top of the screen (works on every page)
let noteT = 0;
function notify(text, onClick) {
  let n = $('gnote');
  if (!n) { n = document.createElement('button'); n.type = 'button'; n.id = 'gnote'; n.className = 'gnote hidden'; document.body.appendChild(n); }
  n.textContent = text; n.classList.remove('hidden');
  n.onclick = () => { n.classList.add('hidden'); onClick?.(); };
  clearTimeout(noteT); noteT = setTimeout(() => n.classList.add('hidden'), 4500);
}


/* ---------------- admin (only for the admin account; the server checks too) ---------------- */
const ADM = { on: false, sq: null, color: 'w', busy: false, auto: false, best: null, thinking: null };
const PNAME = { k: 'King', q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight', p: 'Pawn' };
const isAdmin = () => !!stats.admin;
function adminOK() {
  return isAdmin() && G && G.line && ((G === CPU && !CPU.over && !!CPU.bot) || (G === GHOST && !GHOST.over) || (G === NET && !!NET.row && NET.row.status === 'active'));
}
function adminButton() {
  if (!adminOK()) return '';
  return `<button type="button" class="btn sm gold wide${ADM.on ? ' on' : ''}" id="admBtn">👑 ${ADM.on ? 'Close admin tools' : 'Admin tools'}</button>`;
}
function adminClick(sq) {
  if (!ADM.on || !adminOK()) return false;
  if (!live()) goLive(false);
  ADM.sq = ADM.sq === sq ? null : sq;
  SFX.click();
  renderAdmin();
  return true;
}
function renderAdmin() {
  const box = $('adminBox');
  if (!ADM.on || !adminOK()) { box.classList.add('hidden'); board.setAdminSq(null); return; }
  box.classList.remove('hidden');
  const c = G.line.chess, sq = ADM.sq, p = sq ? c.get(sq) : null, me = G.my, them = me === 'w' ? 'b' : 'w';
  const pcs = (act, color, cur) => `<div class="apcs">${['q', 'r', 'b', 'n', 'p'].map(t => `<button type="button" data-adm="${act}" data-t="${t}" class="${t === cur ? 'on' : ''}" style="background-image:url(${pieceSrc(color, t)})" aria-label="${PNAME[t]}"></button>`).join('')}</div>`;
  let h = `<div class="ahead"><b>👑 Admin tools</b><button type="button" class="ib sm" data-adm="close" aria-label="Close"><svg><use href="#i-x"/></svg></button></div>`;
  const fenNow = G.line.chess.fen();
  const best = ADM.best && ADM.best.fen === fenNow ? ADM.best : null;
  h += `<div class="abest"><div class="arow"><button type="button" class="btn sm green" data-adm="best">💡 Best move</button>
    <button type="button" class="btn sm${ADM.auto ? ' gold on' : ''}" data-adm="auto">${ADM.auto ? '✓ Auto: on' : 'Auto: off'}</button></div>
    <div class="bestline">${ADM.thinking === fenNow ? 'Thinking…' : best ? `Best: <b>${esc(best.text)}</b>` : G.line.chess.turn() === me ? 'Tap "Best move" to see the strongest move.' : 'Wait for your turn.'}</div></div>`;
  if (!sq) h += '<p class="muted small">Tap any piece (yours or theirs) or an empty square.</p>';
  else if (p) {
    h += `<div class="asel">${sq.toUpperCase()} · ${p.color === 'w' ? 'White' : 'Black'} ${PNAME[p.type]}</div>`;
    if (p.type === 'k') h += '<p class="muted small">Kings can\'t be changed or deleted.</p>';
    else h += `<div class="label">Change to</div>${pcs('to', p.color, p.type)}
      <div class="arow"><button type="button" class="btn sm" data-adm="swap">Switch color</button><button type="button" class="btn sm red" data-adm="del">Delete</button></div>`;
  } else {
    h += `<div class="asel">${sq.toUpperCase()} · empty square</div><div class="label">Add a piece</div>
      <div class="acolor"><button type="button" data-adm="col" data-c="w" class="${ADM.color === 'w' ? 'on' : ''}">White</button><button type="button" data-adm="col" data-c="b" class="${ADM.color === 'b' ? 'on' : ''}">Black</button></div>${pcs('add', ADM.color, null)}`;
  }
  h += `<div class="label">Quick</div><div class="aquick">
    <button type="button" class="btn sm" data-adm="wipe">Delete all ${them === 'w' ? 'white' : 'black'} pieces</button>
    <button type="button" class="btn sm" data-adm="queens">My pawns → queens</button>
    ${G === NET && NET.clocks ? '<button type="button" class="btn sm" data-adm="time">+1 minute for me</button>' : ''}
    ${G === CPU ? '<button type="button" class="btn sm" data-adm="win">Win now</button>' : ''}</div>`;
  if (G === NET && NET.row.rated) h += '<p class="muted small">Using admin tools makes this game unrated.</p>';
  else if (G === NET) h += '<p class="muted small">Your opponent will see when you change the board.</p>';
  if (box.innerHTML !== h) box.innerHTML = h;
  board.setAdminSq(sq);
}
$('pact').addEventListener('click', e => {
  if (!e.target.closest('#admBtn')) return;
  ADM.on = !ADM.on; ADM.sq = null; SFX.click();
  const b = $('admBtn'); if (b) { b.classList.toggle('on', ADM.on); b.textContent = `👑 ${ADM.on ? 'Close admin tools' : 'Admin tools'}`; }
  if (!ADM.on) showPosition(false); else renderAdmin();
});

// the board as an 8x8 grid (row 0 = rank 8), and back to a FEN
const gridOf = c => c.board().map(row => row.map(p => (p ? { type: p.type, color: p.color } : null)));
const cellOf = (grid, sq) => [8 - Number(sq[1]), 'abcdefgh'.indexOf(sq[0])];
function fenOf(grid, oldFen) {
  const rows = grid.map(row => {
    let out = '', n = 0;
    for (const p of row) { if (!p) { n++; continue; } if (n) { out += n; n = 0; } out += p.color === 'w' ? p.type.toUpperCase() : p.type; }
    return out + (n || '');
  });
  const f = oldFen.split(' ');
  const has = (sq, color, type) => { const [r, c] = cellOf(grid, sq); const p = grid[r][c]; return !!p && p.color === color && p.type === type; };
  let cs = '';
  if (f[2].includes('K') && has('e1', 'w', 'k') && has('h1', 'w', 'r')) cs += 'K';
  if (f[2].includes('Q') && has('e1', 'w', 'k') && has('a1', 'w', 'r')) cs += 'Q';
  if (f[2].includes('k') && has('e8', 'b', 'k') && has('h8', 'b', 'r')) cs += 'k';
  if (f[2].includes('q') && has('e8', 'b', 'k') && has('a8', 'b', 'r')) cs += 'q';
  return `${rows.join('/')} ${f[1]} ${cs || '-'} - 0 ${f[5] || 1}`;
}
// same rules as the server: one king each, no pawns on the first/last row, the other king not in check
function adminCheck(fen) {
  const parts = fen.split(' '), rows = parts[0].split('/');
  if (/[pP]/.test(rows[0]) || /[pP]/.test(rows[7])) return "Pawns can't stand on the first or last row.";
  const other = [...parts]; other[1] = parts[1] === 'w' ? 'b' : 'w';
  try { new Chess(fen); if (new Chess(other.join(' ')).inCheck()) return "That puts the other king in check while it's not their turn. Try it on their turn!"; }
  catch (e) { return "That position isn't allowed."; }
  return null;
}

async function adminAction(act, d) {
  if (!adminOK() || ADM.busy) return;
  if (act === 'close') { ADM.on = false; ADM.sq = null; showPosition(false); setActionsAgain(); return; }
  if (act === 'col') { ADM.color = d.c; renderAdmin(); return; }
  if (act === 'best') { adminBest(true); return; }
  if (act === 'auto') { ADM.auto = !ADM.auto; SFX.click(); renderAdmin(); if (ADM.auto) adminBest(false); return; }
  if (act === 'win') { confirmBox('Win now?', `End the game and win against ${CPU.bot.name}?`, 'Win', () => CPU.end(CPU.my === 'w' ? '1-0' : '0-1', 'admin')); return; }
  if (act === 'time') {
    ADM.busy = true;
    try { const r = await On.adminTime(NET.row.id, 60000); if (r && r.ok) { toast('👑 +1 minute!'); NET.watch?.refresh(); } else toast("Couldn't add time."); }
    catch (e) { toast("Couldn't add time."); }
    ADM.busy = false; return;
  }
  if (!live()) goLive(false);
  const c = G.line.chess, grid = gridOf(c), me = G.my, them = me === 'w' ? 'b' : 'w';
  const sq = ADM.sq;
  if (act === 'to' || act === 'swap' || act === 'del' || act === 'add') {
    if (!sq) return;
    const [r, f] = cellOf(grid, sq), p = grid[r][f];
    if (act === 'add') { if (p) return; grid[r][f] = { type: d.t, color: ADM.color }; }
    else {
      if (!p || p.type === 'k') return;
      if (act === 'to') grid[r][f] = { type: d.t, color: p.color };
      if (act === 'swap') grid[r][f] = { type: p.type, color: p.color === 'w' ? 'b' : 'w' };
      if (act === 'del') grid[r][f] = null;
    }
  } else if (act === 'wipe') {
    for (const row of grid) for (let i = 0; i < 8; i++) if (row[i] && row[i].color === them && row[i].type !== 'k') row[i] = null;
  } else if (act === 'queens') {
    let n = 0;
    for (const row of grid) for (let i = 0; i < 8; i++) if (row[i] && row[i].color === me && row[i].type === 'p') { row[i] = { type: 'q', color: me }; n++; }
    if (!n) { toast('You have no pawns left.'); return; }
  } else return;
  const fen = fenOf(grid, c.fen());
  const bad = adminCheck(fen);
  if (bad) { toast(bad, 2600); SFX.illegal(); return; }
  if (G === CPU || G === GHOST) { G.adminEdit(fen); return; }
  if (G === NET) {
    if (NET.pending) return;
    ADM.busy = true;
    try {
      const r = await On.sendEdit(NET.row.id, NET.row.ply, fen);
      if (r && r.ok) { SFX.right(); NET.watch?.refresh(); }
      else toast(r && r.error === 'stale' ? 'The board just changed. Try again!' : r && r.error === 'badpos' ? "That position isn't allowed." : r && r.error === 'notadmin' ? 'Admin only!' : "Couldn't change the board.", 2200);
    } catch (e) { toast("Couldn't change the board."); }
    ADM.busy = false;
  }
}
function setActionsAgain() { if (G === CPU && !CPU.over && CPU.bot) CPU.panel(); else if (G === GHOST) GHOST.render(); else if (G === NET && NET.row) NET.render(); }

// 💡 best move (Stockfish at full strength)
async function adminBest(asked) {
  if (!adminOK() || !live()) return;
  const c = G.line.chess, fen = c.fen();
  if (c.turn() !== G.my) { if (asked) toast('Wait for your turn!'); return; }
  if (ADM.best && ADM.best.fen === fen) { showBest(); return; }
  if (ADM.thinking === fen) return;
  if (G === GHOST) GHOST.adminUsed = true;
  if (G === NET && NET.row && !NET.row.assist) On.adminAssist(NET.row.id).then(() => NET.watch?.refresh()).catch(() => {});
  ADM.thinking = fen; renderAdmin();
  let r = null;
  try { r = await engine.analyse(fen, { skill: 20, movetime: 900 }); } catch (e) {}
  if (ADM.thinking === fen) ADM.thinking = null;
  if (!r || !r.best) { renderAdmin(); return; }
  const u = r.best, test = new Chess(fen);
  let san = u;
  try { san = test.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; } catch (e) {}
  const p = c.get(u.slice(0, 2));
  ADM.best = { fen, uci: u, text: `${san}  (${p ? PNAME[p.type] : ''} ${u.slice(0, 2)} → ${u.slice(2, 4)})` };
  showBest();
}
function showBest() {
  if (!G || !G.line) return;
  const b = ADM.best;
  if (b && adminOK() && live() && b.fen === G.line.chess.fen()) board.setHint([b.uci.slice(0, 2), b.uci.slice(2, 4)]);
  renderAdmin();
}
// with Auto on, show the best move every time it is your turn
function adminAuto() {
  if (!ADM.auto || !adminOK() || !live()) return;
  const c = G.line.chess;
  if (c.turn() !== G.my) return;
  if (ADM.best && ADM.best.fen === c.fen()) { board.setHint([ADM.best.uci.slice(0, 2), ADM.best.uci.slice(2, 4)]); return; }
  setTimeout(() => adminBest(false), 50);
}
$('adminBox').addEventListener('click', e => { const b = e.target.closest('[data-adm]'); if (b) adminAction(b.dataset.adm, b.dataset); });

/* ================= PLAY THE COMPUTER ================= */
const CPU = {
  my: 'w', line: null, players: null, showMoves: true, clocks: false, over: true, thinking: false, bot: null, token: 0,
  canMove() { return !this.over && !this.thinking && live() && this.line.chess.turn() === this.my; },

  setup() {
    this.over = true; this.line = null;
    G = this;
    const b = botById(S.botId);
    this.players = { w: { name: 'You' }, b: { name: b.name } };
    this.line = new Line();
    this.my = S.botColor === 'b' ? 'b' : 'w';
    view = 0; flipped = false; orient(); showPosition(false);
    this.showMoves = false; renderMoves();
    this.renderSetup();
  },

  renderSetup() {
    const sel = botById(S.botId);
    const bots = BOTS.map(b => `<button type="button" class="bot${b.id === sel.id ? ' on' : ''}" data-bot="${b.id}">
      <span class="av" style="${botAv(b)}"></span><span class="bi"><b>${esc(b.name)} <i>${b.rating}</i>${S.beaten.includes(b.id) ? '<svg class="won" aria-label="Beaten"><use href="#i-crown"/></svg>' : ''}</b><small>${esc(b.desc)}</small></span></button>`).join('');
    const col = (c, label, img) => `<button type="button" data-c="${c}" class="${S.botColor === c ? 'on' : ''}"><span class="k" style="background-image:url(${img})"></span>${label}</button>`;
    setPanel('Play Computer', 'bot', `<div class="label">Pick your opponent</div><div class="bots">${bots}</div>
      <div class="label">You play</div><div class="colors">${col('w', 'White', pieceSrc('w', 'k'))}${col('r', 'Random', 'img/favicon.svg')}${col('b', 'Black', pieceSrc('b', 'k'))}</div>`,
      `<button type="button" class="btn green big" id="cpuGo">Play</button>`);
    $('pbody').querySelectorAll('[data-bot]').forEach(el => el.onclick = () => { S.botId = el.dataset.bot; save(); SFX.click(); this.renderSetup(); this.previewBars(); });
    $('pbody').querySelectorAll('[data-c]').forEach(el => el.onclick = () => { S.botColor = el.dataset.c; save(); SFX.click(); this.renderSetup(); });
    $('cpuGo').onclick = () => this.start();
    this.previewBars();
  },

  previewBars() {
    const b = botById(S.botId);
    const my = S.botColor === 'b' ? 'b' : 'w', op = my === 'w' ? 'b' : 'w';
    this.players = { [my]: meAsPlayer(), [op]: { name: b.name, rating: b.rating, avStyle: botAv(b) } };
    renderBars();
  },

  async start() {
    SFX.unlock();
    const b = botById(S.botId);
    this.bot = b;
    this.my = S.botColor === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : S.botColor;
    const op = this.my === 'w' ? 'b' : 'w';
    this.players = { [this.my]: meAsPlayer(), [op]: { name: b.name, rating: b.rating, avStyle: botAv(b) } };
    this.line = new Line(); ADM.sq = null;
    this.over = false; this.thinking = false; this.token++;
    this.showMoves = true; view = 0; flipped = false; orient();
    this.panel();
    showPosition(false);
    SFX.start();
    bubble(b.hi);
    engine.start().then(() => engine.newGame()).catch(() => {});
    if (this.my === 'b') this.botMove();
  },

  panel() {
    if (this.over) {
      setPanel('Play Computer', 'bot', '', `<div class="arow"><button type="button" class="btn green" id="cpuAgain"><svg><use href="#i-retry"/></svg>Rematch</button><button type="button" class="btn" id="cpuNew">New bot</button></div>`);
      $('cpuAgain').onclick = () => this.start();
      $('cpuNew').onclick = () => this.setup();
      return;
    }
    setPanel(`vs ${this.bot.name}`, 'bot', '', `<div class="arow">
      <button type="button" class="btn sm" id="cpuHint"><svg><use href="#i-bulb"/></svg>Hint</button>
      <button type="button" class="btn sm" id="cpuUndo"><svg><use href="#i-undo"/></svg>Undo</button>
      <button type="button" class="btn sm" id="cpuRes"><svg><use href="#i-flag"/></svg>Resign</button></div>`);
    $('cpuHint').onclick = () => this.hint();
    $('cpuUndo').onclick = () => this.undo();
    $('cpuRes').onclick = () => confirmBox('Resign?', `Give up this game against ${this.bot.name}?`, 'Resign', () => this.end(this.my === 'w' ? '0-1' : '1-0', 'resign'));
  },

  userMove(from, to, promotion) {
    if (!this.canMove()) return;
    let mv;
    try { mv = this.line.play({ from, to, promotion }); } catch (e) { showPosition(false); return; }
    view = this.line.ply;
    moveSound(mv, this.line.chess.inCheck());
    showPosition(true);
    if (!this.checkEnd()) this.botMove();
  },

  async botMove() {
    const t = this.token;
    this.thinking = true; board.setMovable(null);
    const started = Date.now();
    const c = this.line.chess, lvl = this.bot.lvl;
    let uci = null;
    const legal = c.moves({ verbose: true });
    if (lvl.random && Math.random() < lvl.random) {
      // weak bots sometimes just play any move (but they like taking free stuff)
      const caps = legal.filter(m => m.captured && VAL[m.captured] >= VAL[m.piece]);
      const pool = caps.length && Math.random() < 0.5 ? caps : legal;
      uci = uciOf(pool[Math.floor(Math.random() * pool.length)]);
    } else {
      try {
        const r = await engine.analyse(c.fen(), lvl.elo ? { elo: lvl.elo, movetime: lvl.movetime } : { skill: lvl.skill ?? 20, depth: lvl.depth, movetime: lvl.movetime });
        uci = r.best;
      } catch (e) { uci = null; }
      if (!uci) uci = uciOf(legal[Math.floor(Math.random() * legal.length)]);
    }
    const wait = 450 + Math.random() * 700 - (Date.now() - started);
    if (wait > 0) await sleep(wait);
    if (t !== this.token || this.over || G !== this) { this.thinking = false; return; }
    const mv = this.line.play({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    this.thinking = false;
    if (live() || view === this.line.ply - 1) { view = this.line.ply; moveSound(mv, this.line.chess.inCheck()); }
    showPosition(true);
    if (!this.checkEnd() && mv.captured && Math.random() < 0.25) bubble(['Gotcha!', 'Yum!', 'Mine now!', 'Thanks for that!'][Math.floor(Math.random() * 4)], 1800);
  },

  checkEnd() {
    const c = this.line.chess;
    if (c.isCheckmate()) { this.end(c.turn() === 'w' ? '0-1' : '1-0', 'checkmate'); return true; }
    if (c.isStalemate()) { this.end('1/2-1/2', 'stalemate'); return true; }
    if (c.isInsufficientMaterial()) { this.end('1/2-1/2', 'material'); return true; }
    if (c.isThreefoldRepetition()) { this.end('1/2-1/2', 'repetition'); return true; }
    if (c.isDrawByFiftyMoves()) { this.end('1/2-1/2', 'fifty'); return true; }
    return false;
  },

  end(result, reason) {
    this.over = true; this.token++; engine.stop();
    board.setMovable(null); board.setHint([]);
    const win = result === '1-0' ? 'w' : result === '0-1' ? 'b' : null;
    const youWon = win === this.my;
    if (youWon && reason !== 'admin' && !S.beaten.includes(this.bot.id)) { S.beaten.push(this.bot.id); save(); }
    if (youWon) SFX.win(); else SFX.end();
    bubble(win ? (youWon ? this.bot.lose : this.bot.win) : 'A draw! Good game.', 4000);
    this.panel();
    const next = BOTS[BOTS.indexOf(this.bot) + 1];
    const buttons = [['Rematch', () => this.start(), !youWon]];
    if (youWon && next) buttons.push([`Play ${next.name}`, () => { S.botId = next.id; save(); this.start(); }, true]);
    else buttons.push(['New bot', () => this.setup()]);
    const score = win ? (youWon ? 1 : 0) : 0.5, plies = this.line.ply, bot = this.bot.id;
    const coinsP = reason === 'admin' || score === 0 || !On.net.me ? Promise.resolve(0)
      : On.coinsCpu(bot, score, plies).then(r => { if (r && r.ok) { W.coins = r.coins; showCoins(); return r.gained; } return 0; }).catch(() => 0);
    Promise.all([coinsP, sleep(700)]).then(([coins]) => showResult({ title: win ? (youWon ? 'You won!' : `${this.bot.name} won`) : 'Draw', sub: REASON[reason] || '', win, coins, buttons }));
  },

  // admin changed the board
  adminEdit(fen) {
    this.token++; this.thinking = false;
    this.line.edit(fen);
    view = this.line.ply;
    SFX.right();
    showPosition(true);
    if (!this.checkEnd() && this.line.chess.turn() !== this.my) this.botMove();
  },

  undo() {
    if (this.over || this.thinking || this.line.ply === 0) return;
    this.token++;
    this.line.undo();
    if (this.line.ply && this.line.chess.turn() !== this.my) this.line.undo();
    if (this.line.chess.turn() !== this.my) { view = this.line.ply; showPosition(false); this.botMove(); return; }
    view = this.line.ply; showPosition(false); SFX.click();
  },

  async hint() {
    if (!this.canMove()) return;
    const btn = $('cpuHint'); if (btn) btn.disabled = true;
    try {
      const r = await engine.analyse(this.line.chess.fen(), { depth: 12 });
      if (r.best && this.canMove()) board.setHint([r.best.slice(0, 2), r.best.slice(2, 4)]);
    } catch (e) {}
    if (btn) btn.disabled = false;
  },
};

/* ================= PLAY ONLINE (and with a friend) ================= */
const TCS = [['1+0', '1 min', 'Bullet'], ['3+2', '3 | 2', 'Blitz'], ['5+0', '5 min', 'Blitz'], ['10+0', '10 min', 'Rapid']];
const fmtClock = ms => {
  ms = Math.max(0, ms);
  if (ms < 10000) return (ms / 1000).toFixed(1);
  const s = Math.ceil(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

const NET = {
  my: 'w', line: null, players: null, showMoves: false, clocks: false, over: true, row: null, watch: null,
  seeking: false, seekTimer: 0, pending: null, pingTimer: 0, clockTimer: 0, mode: 'online', code: null, ended: 0,
  canMove() { return !!this.row && this.row.status === 'active' && !this.pending && live() && this.line.chess.turn() === this.my; },

  async setup(mode) {
    G = this;
    if (this.row && this.row.status === 'active') { flipped = false; orient(); view = this.line.ply; showPosition(false); this.render(); return; }
    if (this.seeking) { flipped = false; view = 0; orient(); showPosition(false); this.code ? this.renderLink() : this.renderSeeking(); return; }
    if (this.row) { this.stopWatch(); this.row = null; }
    this.mode = mode;
    this.line = new Line(); this.my = 'w'; this.showMoves = false; this.clocks = false; flipped = false;
    this.players = { w: meAsPlayer(), b: { name: 'Opponent', avStyle: 'background:#4b4844' } };
    orient(); view = 0; showPosition(false);
    this.renderSetup();
  },

  renderSetup() {
    const friend = this.mode === 'friend';
    const cur = friend ? S.friendTc : S.tc;
    const tcs = TCS.map(([k, a, b]) => `<button type="button" class="tc${k === cur ? ' on' : ''}" data-tc="${k}">${a}<small>${b}</small></button>`).join('');
    if (friend) {
      setPanel('Play a Friend', 'users', `<p class="muted" style="margin:0">Make a link and send it to your friend. When they open it, the game starts. Friend games don't change your rating.</p>
        <div class="label">Time</div><div class="tcs">${tcs}</div>`,
        `<button type="button" class="btn green big" id="frGo"><svg><use href="#i-link"/></svg>Make a link</button>`);
      $('frGo').onclick = () => this.makeLink();
    } else {
      setPanel('Play Online', 'bolt', `<div class="label">Time</div><div class="tcs">${tcs}</div><p class="muted small center" id="lobbyTxt" style="margin:0"></p>`,
        `<button type="button" class="btn green big" id="seekGo">Play</button>
         <button type="button" class="btn wide" id="toFriend"><svg><use href="#i-users"/></svg>Play a Friend</button>`);
      $('seekGo').onclick = () => this.startSeek();
      $('toFriend').onclick = () => { location.hash = '#friends'; };
      On.lobby().then(l => {
        const el = $('lobbyTxt'); if (!el || !l) return;
        const w = Object.values(l.waiting || {}).reduce((a, b) => a + b, 0);
        el.textContent = `${l.playing} game${l.playing === 1 ? '' : 's'} going on now${w ? ` · ${w} waiting for a game` : ''}`;
      }).catch(() => {});
    }
    $('pbody').querySelectorAll('[data-tc]').forEach(el => el.onclick = () => {
      if (friend) S.friendTc = el.dataset.tc; else S.tc = el.dataset.tc;
      save(); SFX.click(); this.renderSetup();
    });
  },

  async ready() {
    const me = await On.ensureJoined();
    if (!me) { toast("Can't reach the internet right now."); return null; }
    if (On.isDefaultName(me.name) && !S.namePrompted) {
      S.namePrompted = true; save();
      await new Promise(res => openNameModal(true, res));
    }
    On.syncClock();
    return me;
  },

  async startSeek() {
    SFX.unlock();
    if (!(await this.ready())) return;
    this.seeking = true; this.seekStart = Date.now(); this.ghostAfter = 7000 + Math.random() * 7000;
    this.renderSeeking();
    this.seekLoop();
  },

  renderSeeking() {
    if (G !== this) return;
    const tc = TCS.find(t => t[0] === S.tc);
    setPanel('Play Online', 'bolt', `<div class="seekbox"><div class="spin"></div><b>Looking for an opponent…</b>
      <span class="muted">${tc ? tc[1] + ' ' + tc[2] : ''} · <span id="seekSec">0:00</span></span>
      <span class="muted small">Nobody here yet? Send a friend a link, or play a bot while you wait.</span></div>`,
      `<button type="button" class="btn wide" id="seekStop">Cancel</button>`);
    $('seekStop').onclick = () => this.stopSeek();
  },

  async seekLoop() {
    clearTimeout(this.seekTimer);
    if (!this.seeking) return;
    const el = $('seekSec');
    if (el) { const s = Math.floor((Date.now() - this.seekStart) / 1000); el.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
    try {
      const r = await On.seek(S.tc);
      if (!this.seeking) { On.cancelSeek(); return; }
      if (r && r.ok && r.status === 'active') { this.seeking = false; this.open(r.game); return; }
      if (r && r.error === 'auth') { await On.syncMe(); }
      if (G === this && Date.now() - this.seekStart > this.ghostAfter) { this.seeking = false; await On.cancelSeek(); GHOST.start(S.tc); return; }
    } catch (e) {}
    this.seekTimer = setTimeout(() => this.seekLoop(), 2500);
  },

  stopSeek() { this.seeking = false; clearTimeout(this.seekTimer); On.cancelSeek(); SFX.click(); this.renderSetup(); },

  async makeLink() {
    SFX.unlock();
    if (!(await this.ready())) return;
    try {
      const r = await On.challenge(S.friendTc);
      if (!r || !r.ok) { toast('Could not make a link. Try again.'); return; }
      this.blank();
      this.code = r.code; this.seeking = true; this.invite = null;
      history.replaceState(null, '', location.pathname + '#friend');
      this.renderLink();
      this.linkLoop();
    } catch (e) { toast("Can't reach the internet right now."); }
  },

  linkUrl() { return location.origin + location.pathname + '?play=' + this.code; },

  renderLink() {
    if (G !== this) return;
    if (this.invite) {
      const f = this.invite;
      setPanel('Challenge', 'swords', `<div class="seekbox"><div class="spin"></div><b>Waiting for ${esc(f.name)} to say yes…</b>
        <span class="muted">${esc(tcLabel(f.tc))} · friendly game</span><span class="muted small">They need to have Crown Chess open to see your challenge.</span></div>`,
        `<button type="button" class="btn wide" id="linkStop">Cancel</button>`);
      $('linkStop').onclick = () => { this.seeking = false; clearTimeout(this.seekTimer); On.cancelSeek(); this.code = null; this.invite = null; location.hash = '#friends'; };
      return;
    }
    setPanel('Play a Friend', 'users', `<div class="seekbox"><div class="spin"></div><b>Waiting for your friend…</b><span class="muted">Send them this link:</span></div>
      <div class="linkbox"><input type="text" readonly value="${esc(this.linkUrl())}" id="linkIn"><button type="button" class="btn sm" id="linkCopy">Copy</button></div>`,
      `${navigator.share ? '<button type="button" class="btn green wide" id="linkShare"><svg><use href="#i-link"/></svg>Share link</button>' : ''}<button type="button" class="btn wide" id="linkStop">Cancel</button>`);
    $('linkCopy').onclick = () => { const i = $('linkIn'); i.select(); navigator.clipboard?.writeText(i.value).then(() => toast('Link copied!'), () => document.execCommand('copy')); };
    if ($('linkShare')) $('linkShare').onclick = () => navigator.share({ title: 'Play chess with me', text: 'Play a game of chess with me on Crown Chess!', url: this.linkUrl() }).catch(() => {});
    $('linkStop').onclick = () => { this.seeking = false; clearTimeout(this.seekTimer); On.cancelSeek(); this.code = null; this.renderSetup(); };
  },

  async linkLoop() {
    clearTimeout(this.seekTimer);
    if (!this.seeking || !this.code) return;
    try {
      const r = await On.joinCode(this.code);
      if (!this.seeking) return;
      if (r && r.ok && r.status === 'active') { this.seeking = false; this.open(r.game); return; }
      if (r && !r.ok && r.error !== 'auth') {
        const f = this.invite;
        this.seeking = false; this.code = null; this.invite = null;
        if (f) { toast(r.error === 'declined' ? `${f.name} said no this time.` : 'The challenge ended.', 2400); if (G === this) location.hash = '#friends'; return; }
        toast('That link stopped working. Make a new one.'); this.renderSetup(); return;
      }
    } catch (e) {}
    this.seekTimer = setTimeout(() => this.linkLoop(), 2500);
  },

  // challenge a friend from the Friends page
  async inviteFriend(f, tc) {
    SFX.unlock();
    if (this.row && this.row.status === 'active') { toast('Finish your game first!'); return; }
    if (!(await this.ready())) return;
    try {
      const r = await On.invite(f.id, tc);
      if (!r || !r.ok) { toast(r && r.error === 'notfriends' ? `You and ${f.name} are not friends yet.` : 'Could not send the challenge.'); return; }
      this.blank(f.name);
      this.code = r.code; this.seeking = true; this.invite = { ...f, tc };
      this.mode = 'friend';
      if (location.hash === '#friend') route(); else location.hash = '#friend';
      this.linkLoop();
    } catch (e) { toast("Can't reach the internet right now."); }
  },

  // someone opened ?play=CODE
  async joinLink(code) {
    G = this; this.mode = 'friend';
    show('game'); markNav('friends');
    this.line = new Line(); this.players = { w: meAsPlayer(), b: { name: 'Friend' } }; orient(); view = 0; showPosition(false);
    setPanel('Play a Friend', 'users', '<div class="seekbox"><div class="spin"></div><b>Joining the game…</b></div>', '');
    if (!(await this.ready())) { this.renderSetup(); return; }
    if (this.seeking) { this.seeking = false; clearTimeout(this.seekTimer); this.code = null; this.invite = null; }
    try {
      const r = await On.joinCode(code);
      if (r && r.ok && r.status === 'active') { this.open(r.game); return; }
      if (r && r.ok && r.status === 'waiting') { this.code = code; this.seeking = true; this.renderLink(); this.linkLoop(); return; }
      toast(r && r.error === 'taken' ? 'Someone else already joined that game.' : 'That game link is not open anymore.', 2600);
    } catch (e) { toast("Can't reach the internet right now."); }
    this.renderSetup();
  },

  async open(id) {
    this.stopWatch();
    let row = null;
    try { row = await On.getGame(id); } catch (e) {}
    if (!row) { toast('Could not load the game.'); return; }
    this.row = null; this.line = new Line(); this.showMoves = true; this.clocks = true; flipped = false; ADM.sq = null;
    this.my = row.white === On.net.me.id ? 'w' : 'b';
    this.mode = row.rated ? 'online' : 'friend';
    this.ended = 0;
    this.apply(row, true);
    SFX.start();
    this.watch = On.watchGame(id, r => this.apply(r));
    this.doneAt = 0;
    this.startChat(row);
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.ping(), 10000);
    this.ping();
    clearInterval(this.clockTimer);
    this.clockTimer = setInterval(() => this.tickClocks(), 100);
    if (G === this) { location.hash = this.mode === 'friend' ? '#friend' : '#online'; }
  },

  // an empty board while we wait for someone
  blank(name) {
    this.stopWatch(); gameChat.stop(); this.row = null; this.line = new Line(); this.my = 'w'; this.showMoves = false; this.clocks = false;
    this.players = { w: meAsPlayer(), b: name ? { name } : { name: 'Opponent', avStyle: 'background:#4b4844' } };
    if (G === this) { flipped = false; view = 0; orient(); showPosition(false); }
  },

  stopWatch() { if (this.watch) this.watch.stop(); this.watch = null; clearInterval(this.pingTimer); clearInterval(this.clockTimer); },

  async ping() {
    if (!this.row || this.row.status !== 'active') return;
    try { await On.ping(this.row.id); } catch (e) {}
  },

  apply(row, first) {
    if (!row) return;
    const prev = this.row;
    const nEdits = r => (r && Array.isArray(r.edits) ? r.edits.length : 0);
    if (prev && row.status === prev.status && (row.ply < prev.ply || (row.ply === prev.ply && nEdits(row) < nEdits(prev)))) return; // old news
    if (this.pending && row.status === 'active' && row.ply <= this.pending.ply && !first) { this.row = row; if (G === this) this.render(); return; }
    this.row = row;
    const p = c => ({ name: row[c + '_name'] || '?', rating: row.rated ? row[c + '_rating'] : null, verified: row[c + '_verified'], style: row[c + '_style'] || {} });
    this.players = { w: p('white'), b: p('black') };
    // rebuild the game from the server: moves plus admin changes
    const prevLen = this.line ? this.line.ply : 0;
    const L = new Line();
    const ms = row.moves ? row.moves.split(' ') : [];
    const edits = Array.isArray(row.edits) ? row.edits : [];
    let e = 0;
    const ed = n => { while (e < edits.length && edits[e].ply === n) { try { L.edit(edits[e].fen); } catch (err) {} e++; } };
    ed(0);
    for (let i = 0; i < ms.length; i++) {
      const u = ms[i];
      try { L.play({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch (err) { break; }
      ed(i + 1);
    }
    const wasLive = first || view >= prevLen;
    const last = !first && L.ply > prevLen ? L.moves[L.ply - 1] : null;
    const newEdit = !first && prev && nEdits(row) > nEdits(prev);
    this.line = L;
    if (this.pending && row.ply > this.pending.ply) this.pending = null;
    if (G === this) {
      if (first) { orient(); }
      if (wasLive) view = this.line.ply;
      if (last && (last.edit || last.color !== this.my)) moveSound(last, this.line.chess.inCheck());
      if (newEdit) toast('👑 Admin changed the board', 1800);
      if (!first && prev && !prev.assist && row.assist) toast('👑 Admin turned on best-move help', 2200);
      showPosition(!first);
      this.render();
    }
    if (row.status === 'done' && (!prev || prev.status !== 'done') && !first) this.finished();
    else if (row.status === 'done' && first) this.finished(true);
  },

  render() { this.renderPanel(); this.showChat(); },

  showChat() {
    const on = G === this && !!this.row && S.chat && $('v-game').classList.contains('on');
    $('chatBox').classList.toggle('hidden', !on);
  },

  startChat(row) {
    if (!S.chat || !On.net.me) return;
    const id = row.id;
    gameChat.start({
      key: 'g' + id, me: On.net.me.id, names: { [row.white]: row.white_name, [row.black]: row.black_name },
      fetch: after => On.chatGet(id, after), post: body => On.chatSend(id, null, body), every: 2500,
      alive: () => !!this.row && this.row.id === id && (this.row.status === 'active' || Date.now() - (this.doneAt || 0) < 180000),
      empty: 'No messages yet. Say hi!',
      onNew: () => { SFX.tick(); if (G !== this || !$('v-game').classList.contains('on')) notify(`💬 New message in your game`, () => { location.hash = this.mode === 'friend' ? '#friend' : '#online'; }); },
    });
    $('chatMute').classList.toggle('on', false);
  },

  renderPanel() {
    if (G !== this || !this.row) return;
    const r = this.row;
    const title = this.mode === 'friend' ? 'Friend game' : `${TCS.find(t => t[0] === r.tc)?.[1] || r.tc} ${TCS.find(t => t[0] === r.tc)?.[2] || ''}`;
    if (r.status !== 'active') {
      const tail = r.result ? `${r.result === '1/2-1/2' ? 'Draw' : (r.result === '1-0' ? 'White' : 'Black') + ' won'} ${REASON[r.reason] || ''}` : (REASON[r.reason] || 'Game over');
      setPanel(title, this.mode === 'friend' ? 'users' : 'bolt', `<div class="status">${esc(tail)}</div>`,
        `<div class="arow"><button type="button" class="btn green" id="netAgain">New game</button><button type="button" class="btn" id="netHome">Home</button></div>`);
      $('netAgain').onclick = () => { this.row = null; this.stopWatch(); this.setup(this.mode); };
      $('netHome').onclick = () => { this.row = null; this.stopWatch(); location.hash = '#home'; };
      return;
    }
    const opp = this.my === 'w' ? 'b' : 'w';
    let body = '';
    if (r.draw_offer && r.draw_offer !== this.my) {
      body += `<div class="offer"><span>${esc(this.players[opp].name)} offers a draw</span><button type="button" class="btn green sm" id="drYes">Accept</button><button type="button" class="btn sm" id="drNo">No</button></div>`;
    } else if (r.draw_offer === this.my) {
      body += '<div class="status info">You offered a draw</div>';
    }
    if (r.assist) body += '<div class="status info">👑 Admin best-move help is on. This game is not rated.</div>';
    if (r.ply < 2) {
      const who = r.ply === 0 ? 'White' : 'Black';
      body += `<div class="status info">${who} has 30 seconds to make the first move</div>`;
    }
    body += '<div id="claimBox"></div>';
    setPanel(title, this.mode === 'friend' ? 'users' : 'bolt', body,
      `<div class="arow">${r.ply < 2 ? '<button type="button" class="btn sm" id="netAbort"><svg><use href="#i-x"/></svg>Abort</button>'
        : `<button type="button" class="btn sm" id="netDraw"${r.draw_offer ? ' disabled' : ''}><svg><use href="#i-half"/></svg>Draw</button>`}
        <button type="button" class="btn sm" id="netRes"${r.ply < 2 ? ' disabled' : ''}><svg><use href="#i-flag"/></svg>Resign</button></div>`);
    if ($('drYes')) { $('drYes').onclick = () => On.draw(r.id, 'accept').then(() => this.watch?.refresh()); $('drNo').onclick = () => On.draw(r.id, 'decline').then(() => this.watch?.refresh()); }
    if ($('netAbort')) $('netAbort').onclick = () => On.resign(r.id).then(() => this.watch?.refresh());
    if ($('netDraw')) $('netDraw').onclick = () => On.draw(r.id, 'offer').then(x => { if (x && x.ok) toast('Draw offered'); this.watch?.refresh(); });
    $('netRes').onclick = () => confirmBox('Resign?', 'Give up this game?', 'Resign', () => On.resign(r.id).then(() => this.watch?.refresh()));
    this.tickClocks();
  },

  tickClocks() {
    if (G !== this || !this.row || !this.clocks) return;
    const r = this.row, now = On.serverNow();
    const turn = r.ply % 2 === 0 ? 'w' : 'b';
    const running = r.status === 'active' && r.ply >= 2;
    const left = c => {
      let ms = c === 'w' ? r.white_ms : r.black_ms;
      if (running && c === turn) ms -= now - parseTs(r.last_move_at);
      return ms;
    };
    const bottom = board.orientation;
    for (const [id, c] of [['pBot', bottom], ['pTop', bottom === 'w' ? 'b' : 'w']]) {
      const el = $(id).querySelector('.clock');
      const ms = left(c);
      el.textContent = fmtClock(ms);
      el.classList.toggle('run', running && c === turn);
      el.classList.toggle('mine', c === this.my);
      el.classList.toggle('low', ms < 20000 && r.status === 'active');
    }
    if (r.status !== 'active') return;
    // somebody's flag fell: ask the server to end it
    if (running && left(turn) <= 0 && Date.now() - (this.flagAsk || 0) > 2000) {
      this.flagAsk = Date.now();
      On.ping(r.id).then(() => this.watch?.refresh()).catch(() => {});
    }
    // opponent quiet for a long time: offer a claim
    const box = $('claimBox');
    if (box) {
      const quiet = turn !== this.my && now - parseTs(r.last_move_at) > (r.ply < 2 ? 31000 : 60000);
      if (quiet && !box.innerHTML) {
        box.innerHTML = `<div class="offer"><span>${r.ply < 2 ? 'Your opponent did not move.' : 'Did your opponent leave?'}</span><button type="button" class="btn green sm" id="claimBtn">${r.ply < 2 ? 'Abort' : 'Claim win'}</button></div>`;
        $('claimBtn').onclick = () => On.claim(r.id).then(x => {
          if (x && x.ok) this.watch?.refresh(); else toast('They are still here. Keep playing!');
        });
      } else if (!quiet && box.innerHTML) box.innerHTML = '';
    }
  },

  async userMove(from, to, promotion) {
    if (!this.canMove()) return;
    let mv;
    try { mv = this.line.play({ from, to, promotion }); } catch (e) { showPosition(false); return; }
    view = this.line.ply;
    moveSound(mv, this.line.chess.inCheck());
    const ply = this.row.ply, gid = this.row.id, uci = uciOf(mv);
    this.pending = { ply, uci };
    showPosition(true);
    // send the move; if the internet hiccups, try again (the server never saves a move twice)
    let r = null;
    for (let tryNo = 0; tryNo < 3 && !r; tryNo++) {
      if (tryNo) await sleep(800);
      try { r = await On.sendMove(gid, ply, uci); } catch (e) { r = null; }
    }
    this.pending = null;
    if (r && (r.ok || r.error === 'stale')) { this.watch?.refresh(); return; }
    if (!r) toast("Couldn't send your move. Please try it again.", 2400);
    else if (r.error === 'illegal') toast('That move is not allowed.');
    else if (r.error === 'flag') toast('Out of time!');
    else if (r.error === 'over') toast('This game is over.');
    try { const row = await On.getGame(gid); if (row && this.row && row.id === this.row.id) { this.line = new Line(); this.apply(row, false); showPosition(false); } } catch (e) {}
  },

  finished(quiet) {
    const r = this.row;
    this.doneAt = Date.now();
    if (G === this) { board.setMovable(null); this.render(); this.tickClocks(); }
    this.stopWatch();
    refreshStats();
    if (quiet || G !== this) return;
    const win = r.result === '1-0' ? 'w' : r.result === '0-1' ? 'b' : null;
    const youWon = win === this.my;
    if (youWon) SFX.win(); else SFX.end();
    const diff = this.my === 'w' ? r.white_diff : r.black_diff;
    const title = r.reason === 'aborted' ? 'Game aborted' : win ? (youWon ? 'You won!' : `${this.players[win].name} won`) : 'Draw';
    const coins = r.reason === 'aborted' || !r.result || r.ply < 2 ? 0 : youWon ? (r.code ? 6 : 10) : !win ? (r.code ? 3 : 4) : 0;
    showResult({ title, sub: r.reason === 'aborted' ? 'No one loses rating' : (REASON[r.reason] || ''), win, diff, coins,
      buttons: [['New game', () => { this.row = null; this.stopWatch(); this.setup(this.mode); if (this.mode === 'online') this.startSeek(); }, true], ['Home', () => { this.row = null; this.stopWatch(); location.hash = '#home'; }]] });
  },
};


/* ================= backup opponents: when nobody is online, you get a computer player ================= */
const GNAMES = ['Liam_K', 'Maya R', 'Noah07', 'ChessKing22', 'Zoe_plays', 'Ethan P', 'Sofia M', 'KnightRider', 'Aiden', 'pawnstorm', 'Ava_B', 'Mason J',
  'Leo', 'Emma W', 'Oliver_T', 'Isla', 'TheRookie', 'Jayden', 'Mia B', 'blitzboy', 'Elijah', 'Chloe', 'Daniel S', 'Ari', 'Grace', 'Ryan T', 'Kai', 'Nora',
  'Lucas7', 'Ella', 'Sam_R', 'Lily', 'Max', 'Jack_H', 'Ruby', 'Theo', 'Aria', 'Finn', 'Zara', 'Omar', 'Yusuf', 'Amir', 'Lena', 'Ivan_P', 'Mateo', 'Luca',
  'Nina', 'Hugo', 'Emir', 'Ali_K', 'Sara', 'Dylan', 'Owen', 'Caleb', 'Ben', 'Jonah', 'Eli_M', 'Ruben', 'Felix', 'Tom_B', 'Adam', 'Sami', 'Dani',
  'Rook_Master', 'queenbee', 'checkmate_kid', 'e4_e5', 'FastFingers', 'Bishop99', 'Castle_Jr', 'mr_pawn', 'KnightOwl', 'Gambit', 'Endgame', 'Ilya',
  'Mustafa', 'Hana', 'Kenji', 'Diego', 'Arjun', 'Priya', 'Chen', 'Lukas', 'Mila', 'Jonas', 'Leila', 'Tariq', 'Vera', 'Pablo', 'Anya'];
const ghostLevel = r => r >= 1350 ? { elo: Math.min(3000, r) }
  : { random: Math.max(0.04, Math.min(0.55, (1250 - r) / 1800)), skill: r < 600 ? 0 : r < 1000 ? 2 : 5, depth: r < 600 ? 1 : r < 1000 ? 3 : 6 };

const GHOST = {
  my: 'w', line: null, players: null, showMoves: true, clocks: true, over: true, thinking: false, token: 0, ms: null, since: 0, bot: null, timer: 0,
  canMove() { return !this.over && !this.thinking && live() && this.line.chess.turn() === this.my; },

  start(tc) {
    const [a, b] = tc.split('+');
    this.tc = tc; this.base = Number(a) * 60000; this.inc = Number(b || 0) * 1000;
    const r = Math.max(100, Math.round(stats.rating + Math.random() * 200 - 100));
    this.bot = { name: GNAMES[Math.floor(Math.random() * GNAMES.length)], rating: r };
    this.my = Math.random() < 0.5 ? 'w' : 'b';
    const op = this.my === 'w' ? 'b' : 'w';
    const avs = Object.keys(AV), cols = ['c_red', 'c_blue', 'c_green', 'c_purple', 'c_gold'];
    const st = { a: Math.random() < 0.45 ? avs[Math.floor(Math.random() * avs.length)] : null, c: Math.random() < 0.2 ? cols[Math.floor(Math.random() * cols.length)] : null };
    this.players = { [this.my]: meAsPlayer(), [op]: { name: this.bot.name, rating: r, style: st } };
    this.line = new Line(); this.over = false; this.thinking = false; this.token++; this.adminUsed = false; ADM.sq = null;
    this.ms = { w: this.base, b: this.base }; this.since = Date.now();
    G = this; view = 0; flipped = false; orient(); showPosition(false); this.render(); SFX.start();
    engine.start().then(() => engine.newGame()).catch(() => {});
    clearInterval(this.timer); this.timer = setInterval(() => this.tickClocks(), 100);
    if (this.my === 'b') this.botMove();
  },

  left(c) {
    const running = !this.over && this.line.ply >= 2 && this.line.chess.turn() === c;
    return this.ms[c] - (running ? Date.now() - this.since : 0);
  },
  clock(mover) {
    const now = Date.now();
    if (this.line.ply - 1 >= 2) this.ms[mover] += this.inc - (now - this.since);
    this.since = now;
  },

  render() {
    if (G !== this) return;
    if (this.over) { setPanel(tcLabel(this.tc), 'bolt', '<div class="status">Game over</div>', `<div class="arow"><button type="button" class="btn green" id="ghNew">New game</button><button type="button" class="btn" id="ghHome">Home</button></div>`);
      $('ghNew').onclick = () => { NET.setup('online'); NET.startSeek(); }; $('ghHome').onclick = () => { location.hash = '#home'; }; return; }
    const ply = this.line.ply;
    setPanel(tcLabel(this.tc), 'bolt', ply < 2 ? `<div class="status info">${ply === 0 ? 'White' : 'Black'} has 30 seconds to make the first move</div>` : '',
      `<div class="arow">${ply < 2 ? '<button type="button" class="btn sm" id="ghAbort"><svg><use href="#i-x"/></svg>Abort</button>'
        : '<button type="button" class="btn sm" id="ghDraw"><svg><use href="#i-half"/></svg>Draw</button>'}
        <button type="button" class="btn sm" id="ghRes"${ply < 2 ? ' disabled' : ''}><svg><use href="#i-flag"/></svg>Resign</button></div>`);
    if ($('ghAbort')) $('ghAbort').onclick = () => this.end(null, 'aborted');
    if ($('ghDraw')) $('ghDraw').onclick = () => this.offerDraw();
    $('ghRes').onclick = () => confirmBox('Resign?', 'Give up this game?', 'Resign', () => this.end(this.my === 'w' ? '0-1' : '1-0', 'resign'));
    this.tickClocks();
  },

  tickClocks() {
    if (this.over) return;
    const turn = this.line.chess.turn();
    if (G === this) {
      const bottom = board.orientation;
      for (const [id, c] of [['pBot', bottom], ['pTop', bottom === 'w' ? 'b' : 'w']]) {
        const el = $(id).querySelector('.clock'), ms = this.left(c);
        el.textContent = fmtClock(ms);
        el.classList.toggle('run', this.line.ply >= 2 && c === turn);
        el.classList.toggle('mine', c === this.my);
        el.classList.toggle('low', ms < 20000);
      }
    }
    if (this.line.ply < 2 && Date.now() - this.since > 30000) { this.end(null, 'aborted'); return; }
    if (this.left(turn) <= 0) this.end(turn === 'w' ? '0-1' : '1-0', 'timeout');
  },

  userMove(from, to, promotion) {
    if (!this.canMove()) return;
    const mover = this.line.chess.turn();
    let mv;
    try { mv = this.line.play({ from, to, promotion }); } catch (e) { showPosition(false); return; }
    this.clock(mover);
    view = this.line.ply; moveSound(mv, this.line.chess.inCheck());
    showPosition(true); this.render();
    if (!this.checkEnd()) this.botMove();
  },

  async botMove() {
    const tk = this.token; this.thinking = true;
    const c = this.line.chess, fen = c.fen(), legal = c.moves({ verbose: true }), lvl = ghostLevel(this.bot.rating), ply = this.line.ply;
    let think = ply < 8 ? 400 + Math.random() * 900 : 700 + Math.random() * (this.base >= 300000 ? 4500 : this.base >= 180000 ? 2600 : 1000);
    think = Math.min(think, Math.max(150, this.left(c.turn()) / 25));
    const t0 = Date.now();
    let uci = null, cp = null;
    if (lvl.random && Math.random() < lvl.random) uci = uciOf(legal[Math.floor(Math.random() * legal.length)]);
    else {
      try {
        const r = await engine.analyse(fen, lvl.elo ? { elo: lvl.elo, movetime: Math.min(700, think) } : { skill: lvl.skill, depth: lvl.depth });
        uci = r.best; cp = r.lines[0] && r.lines[0].cp !== undefined ? r.lines[0].cp : null;
      } catch (e) {}
      if (!uci) uci = uciOf(legal[Math.floor(Math.random() * legal.length)]);
    }
    const wait = think - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    if (tk !== this.token || this.over) { this.thinking = false; return; }
    if (cp !== null && cp < -700 && ply > 30 && Math.random() < 0.25) { this.thinking = false; this.end(this.my === 'w' ? '1-0' : '0-1', 'resign'); return; }
    const mover = c.turn();
    const mv = this.line.play({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    this.clock(mover); this.thinking = false;
    if (G === this) {
      if (view === this.line.ply - 1) { view = this.line.ply; moveSound(mv, this.line.chess.inCheck()); }
      showPosition(true); this.render();
    }
    this.checkEnd();
  },

  adminEdit(fen) {
    this.adminUsed = true; this.token++; this.thinking = false;
    this.line.edit(fen); view = this.line.ply; SFX.right(); showPosition(true);
    if (!this.checkEnd() && this.line.chess.turn() !== this.my) this.botMove();
  },

  offerDraw() {
    const c = this.line.chess, mat = captured(c.fen()).mat;
    if (this.line.ply > 40 && Math.abs(mat) <= 1 && Math.random() < 0.6) { this.end('1/2-1/2', 'agreement'); return; }
    toast(`${this.bot.name} said no to a draw`);
  },

  checkEnd() { return CPU.checkEnd.call(this); },

  async end(result, reason) {
    if (this.over) return;
    this.over = true; this.token++; engine.stop(); clearInterval(this.timer);
    if (G === this) board.setMovable(null);
    const win = result === '1-0' ? 'w' : result === '0-1' ? 'b' : null, youWon = win === this.my;
    let diff = null;
    if (reason !== 'aborted' && !this.adminUsed) {
      try { const r = await On.botResult(this.bot.rating, win ? (youWon ? 1 : 0) : 0.5, this.line.ply); if (r && r.ok && r.diff !== null && r.diff !== undefined) diff = r.diff; } catch (e) {}
    }
    refreshStats();
    if (G !== this) return;
    this.render();
    if (youWon) SFX.win(); else SFX.end();
    const title = reason === 'aborted' ? 'Game aborted' : win ? (youWon ? 'You won!' : `${this.bot.name} won`) : 'Draw';
    const coins = diff === null ? 0 : youWon ? 10 : !win ? 4 : 0;
    showResult({ title, sub: reason === 'aborted' ? 'No one loses rating' : (REASON[reason] || ''), win, diff, coins,
      buttons: [['New game', () => { NET.setup('online'); NET.startSeek(); }, true], ['Home', () => { location.hash = '#home'; }]] });
  },
};

/* ================= PUZZLES ================= */
const PZ = {
  my: 'w', line: null, players: null, showMoves: true, clocks: false, over: true, p: null, step: 0, failed: false, daily: false, busy: false,
  canMove() { return !this.over && !this.busy && live() && this.line.chess.turn() === this.my; },

  async setup(daily) {
    G = this; this.daily = daily;
    this.players = { w: { name: 'White' }, b: { name: 'Black' } };
    setPanel(daily ? 'Daily Puzzle' : 'Puzzles', daily ? 'cal' : 'puzzle', '<div class="seekbox"><div class="spin"></div></div>', '');
    try { await loadPuzzles(); } catch (e) { setPanel('Puzzles', 'puzzle', '<div class="status bad">Could not load puzzles.</div>', ''); return; }
    if (this.p && !this.over && this.daily === daily && this.line.ply > 0) {
      flipped = false; orient(); view = this.line.ply; showPosition(false); this.render();
      if (this.line.chess.turn() !== this.my && !this.busy) this.reply();
      return;
    }
    this.load(daily ? dailyPuzzle() : pickPuzzle(myPuzzleRating(), S.seen));
  },

  async load(p) {
    this.p = p; this.step = 1; this.failed = false; this.over = false; this.busy = true; this.hinted = false;
    this.line = new Line(p.fen);
    const first = p.moves[0];
    this.my = this.line.chess.turn() === 'w' ? 'b' : 'w';
    this.players = { [this.my]: meAsPlayer(), [this.my === 'w' ? 'b' : 'w']: { name: 'Puzzle', avStyle: `background-color:#4b4844;background-image:url(${pieceSrc(this.my === 'w' ? 'b' : 'w', 'k')})` } };
    this.players[this.my].rating = myPuzzleRating();
    view = 0; flipped = false; orient();
    showPosition(false);
    this.render();
    await sleep(600);
    if (this.p !== p) return;
    const mv = this.line.play({ from: first.slice(0, 2), to: first.slice(2, 4), promotion: first[4] });
    this.busy = false;
    if (G !== this) return;
    view = this.line.ply; moveSound(mv, this.line.chess.inCheck());
    showPosition(true);
    this.render();
  },

  // the puzzle's answer to your move
  async reply() {
    const p = this.p;
    this.busy = true;
    if (G === this) this.render();
    await sleep(500);
    if (this.p !== p) return;
    const u = p.moves[this.step];
    const rm = this.line.play({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    this.step++;
    this.busy = false;
    if (G !== this) return;
    view = this.line.ply; moveSound(rm, this.line.chess.inCheck());
    showPosition(true);
    this.render();
  },

  render() {
    if (G !== this || !this.p) return;
    const p = this.p, c = this.my === 'w' ? 'White' : 'Black';
    let status;
    if (this.over && !this.failed) status = `<div class="status good">Solved! ${this.daily ? 'Come back tomorrow for a new one.' : ''}</div>`;
    else if (this.over) status = '<div class="status bad">Here is the answer. Try another one!</div>';
    else if (this.wrong) status = '<div class="status bad">Not that one. Try again!</div>';
    else status = `<div class="pzturn"><span class="k" style="background-image:url(${pieceSrc(this.my, 'k')})"></span>Your turn: find the best move for ${c}</div>`;
    const themes = this.over ? `<p class="muted small" style="margin:0">${p.themes.map(themeName).join(' · ')}</p>` : '';
    const info = `<div class="pzinfo"><div><small>${this.daily ? 'Daily puzzle' : 'Puzzle'} rating</small><b>${p.rating}</b></div>
      ${this.daily ? '' : `<div style="text-align:right"><small>Your rating</small><b>${myPuzzleRating()}</b></div>`}</div>`;
    const streak = !this.daily && S.streak > 1 ? `<div class="streak center">🔥 ${S.streak} in a row</div>` : '';
    let acts;
    if (this.over) {
      acts = this.daily ? `<div class="arow"><button type="button" class="btn green" id="pzMore">More puzzles</button><button type="button" class="btn" id="pzRetry"><svg><use href="#i-retry"/></svg>Again</button></div>`
        : `<div class="arow"><button type="button" class="btn green" id="pzNext">Next puzzle</button><button type="button" class="btn" id="pzRetry"><svg><use href="#i-retry"/></svg>Again</button></div>`;
    } else {
      acts = `<div class="arow"><button type="button" class="btn sm" id="pzHint"><svg><use href="#i-bulb"/></svg>Hint</button><button type="button" class="btn sm" id="pzShow"><svg><use href="#i-eye"/></svg>Solution</button>${this.daily ? '' : '<button type="button" class="btn sm" id="pzSkip"><svg><use href="#i-next"/></svg>Skip</button>'}</div>`;
    }
    setPanel(this.daily ? 'Daily Puzzle' : 'Puzzles', this.daily ? 'cal' : 'puzzle', info + status + themes + streak, acts);
    if ($('pzNext')) $('pzNext').onclick = () => this.load(pickPuzzle(myPuzzleRating(), S.seen));
    if ($('pzMore')) $('pzMore').onclick = () => { location.hash = '#puzzles'; };
    if ($('pzRetry')) $('pzRetry').onclick = () => { const p = this.p; this.load(p); };
    if ($('pzHint')) $('pzHint').onclick = () => { const u = p.moves[this.step]; this.hinted = true; board.setHint([u.slice(0, 2)]); };
    if ($('pzShow')) $('pzShow').onclick = () => this.reveal();
    if ($('pzSkip')) $('pzSkip').onclick = () => { this.fail(); this.load(pickPuzzle(myPuzzleRating(), S.seen)); };
  },

  async userMove(from, to, promotion) {
    if (!this.canMove()) return;
    const want = this.p.moves[this.step];
    let mv;
    try { mv = this.line.play({ from, to, promotion }); } catch (e) { showPosition(false); return; }
    const ok = uciOf(mv) === want || (this.line.chess.isCheckmate());
    view = this.line.ply;
    if (!ok) {
      moveSound(mv, this.line.chess.inCheck());
      showPosition(true);
      this.busy = true; this.wrong = true;
      SFX.wrong();
      if (!this.failed) this.fail();
      this.render();
      await sleep(650);
      this.line.undo(); view = this.line.ply; this.busy = false;
      showPosition(true);
      return;
    }
    this.wrong = false;
    moveSound(mv, this.line.chess.inCheck());
    showPosition(true);
    this.step++;
    if (this.step >= this.p.moves.length || this.line.chess.isCheckmate()) { this.solved(); return; }
    SFX.right();
    this.reply();
  },

  solved() {
    this.over = true; board.setMovable(null); board.setHint([]);
    SFX.win();
    toast(this.failed ? 'Solved!' : 'Correct!', 1200);
    if (this.daily) { if (!this.failed) { S.daily = todayKey(); save(); } this.render(); refreshDaily(); return; }
    if (!this.failed) {
      if (this.hinted) { this.fail(); }
      else { S.streak++; S.best = Math.max(S.best, S.streak); this.record(true); }
    }
    this.render();
  },

  fail() {
    if (this.failed) return;
    this.failed = true;
    if (this.daily) return;
    S.streak = 0;
    this.record(false);
  },

  record(solved) {
    const p = this.p;
    if (!S.seen.includes(p.id)) S.seen.push(p.id);
    if (S.seen.length > 400) S.seen = S.seen.slice(-400);
    // local rating (also used when offline)
    const e = 1 / (1 + Math.pow(10, (p.rating - S.plocal) / 400));
    S.plocal = Math.max(100, Math.round(S.plocal + 24 * ((solved ? 1 : 0) - e)));
    save();
    if (On.net.me) {
      On.puzzleResult(p.id, p.rating, solved).then(r => {
        if (r && r.ok) { stats.puzzle_rating = r.rating; S.plocal = r.rating; save(); if (solved) { W.coins++; showCoins(); toast('+1 🪙', 900); } updateMe(); if (G === this) { this.players[this.my].rating = r.rating; renderBars(); this.render(); } }
      }).catch(() => {});
    }
    updateMe();
  },

  async reveal() {
    if (this.over) return;
    this.fail();
    this.over = true; this.busy = true; board.setMovable(null);
    this.render();
    const p = this.p;
    while (this.step < p.moves.length) {
      await sleep(550);
      if (this.p !== p) return;
      const u = p.moves[this.step++];
      const mv = this.line.play({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (G === this) { view = this.line.ply; moveSound(mv, this.line.chess.inCheck()); showPosition(true); }
    }
    this.busy = false;
  },
};

/* ================= me, ratings, leaderboard ================= */
const stats = { rating: 800, puzzle_rating: null, games: 0, verified: false, admin: false };
const myPuzzleRating = () => stats.puzzle_rating ?? S.plocal;
function meAsPlayer() {
  const m = On.net.me;
  return { name: m ? m.name : 'You', rating: stats.rating, verified: stats.verified, style: myStyle() };
}
function updateMe() {
  const m = On.net.me;
  const name = m ? m.name : (On.net.joinFailed ? 'Offline' : 'Joining…');
  for (const [a, b] of [['meAv', 'meName'], ['meAv2', 'meName2']]) {
    $(a).textContent = (W.avatar && AV[W.avatar]) || (m ? m.name : 'P').trim().charAt(0).toUpperCase();
    $(a).classList.toggle('emo', !!(W.avatar && AV[W.avatar]));
    $(a).classList.toggle('av-shadow', W.avatar === 'a_shadow');
    $(b).innerHTML = nameHTML(name, myStyle()) + (m && stats.verified ? VB : '');
  }
  $('meRating').textContent = `Rating ${stats.rating} · Puzzles ${myPuzzleRating()}`;
  $('stRating').textContent = stats.rating;
  $('stPuzzle').textContent = myPuzzleRating();
  $('stGames').textContent = stats.games;
  $('hiName').textContent = m && !On.isDefaultName(m.name) ? `Hi, ${m.name}!` : 'Welcome to Crown Chess';
  $('setName').textContent = m ? m.name : '…';
}
On.net.onChange(updateMe);

async function refreshStats() {
  if (!On.net.me) return;
  try {
    const p = await On.profile(On.net.me.id);
    if (p && p.ok) {
      stats.rating = p.rating; stats.games = p.games; stats.verified = !!p.verified;
      stats.puzzle_rating = p.puzzles > 0 ? p.puzzle_rating : null;
      if (p.puzzles > 0) { S.plocal = p.puzzle_rating; save(); }
    }
  } catch (e) {}
  updateMe();
  refreshRecent();
  loadWallet();
}

async function refreshRecent() {
  try {
    const rows = await On.recentGames(6);
    const box = $('recentCard');
    if (!rows.length) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const me = On.net.me.id;
    $('recentList').innerHTML = rows.map(g => {
      const c = g.white === me ? 'w' : 'b', o = c === 'w' ? 'black' : 'white';
      const res = g.result === '1/2-1/2' ? 'd' : !g.result ? 'd' : (g.result === '1-0') === (c === 'w') ? 'w' : 'l';
      const d = c === 'w' ? g.white_diff : g.black_diff;
      const label = !g.result ? '–' : res === 'w' ? 'W' : res === 'l' ? 'L' : '½';
      return `<li><span class="res ${res}">${label}</span><span class="vs">vs ${esc(g[o + '_name'])} <span class="muted">· ${esc(g.tc)}${g.rated ? '' : ' · friend'}</span></span>${d !== null && d !== undefined ? `<span class="df ${d >= 0 ? 'up' : 'dn'}">${d >= 0 ? '+' : ''}${d}</span>` : ''}</li>`;
    }).join('');
  } catch (e) {}
}

function openNameModal(first, done) {
  const m = On.net.me;
  openModal(`<h2>${first ? 'Pick your player name!' : 'Your player name'}</h2>
    <p class="muted center" style="margin:0">It's the same name in Powder Rush and Crown Racers.</p>
    <input type="text" id="nameIn" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Your name" value="${esc(m && !(first && On.isDefaultName(m.name)) ? m.name : '')}">
    <div class="msg" id="nameMsg"></div>
    <button type="button" class="btn green big" id="nameGo">Save</button>`, done);
  const inp = $('nameIn');
  setTimeout(() => inp.focus(), 60);
  const go = async () => {
    const msg = $('nameMsg'), btn = $('nameGo');
    if (btn.disabled) return;
    if (m && inp.value.trim() === m.name) { closeModal(); return; }
    btn.disabled = true; msg.style.color = ''; msg.textContent = 'Checking…';
    const r = await On.rename(inp.value);
    btn.disabled = false;
    if (!r.ok) { msg.textContent = On.NAME_MSG[r.error] || On.NAME_MSG.auth; msg.style.color = 'var(--red)'; SFX.illegal(); return; }
    msg.textContent = `Saved! You are ${r.name} now.`; msg.style.color = '#9be15d'; SFX.right();
    if (G && G.players && G.my && G.players[G.my] && G !== NET) { G.players[G.my].name = r.name; renderBars(); }
    setTimeout(() => { if (!$('modal').classList.contains('hidden')) closeModal(); }, 800);
  };
  $('nameGo').onclick = go;
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}
$('meChip').onclick = () => openNameModal(false);
$('meChip2').onclick = () => openNameModal(false);
$('setNameBtn').onclick = () => openNameModal(false);

let lbTab = 'rating', lbReq = 0;
async function loadBoard() {
  document.querySelectorAll('#lbTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === lbTab));
  const L = $('lbList'), M = $('lbMe'), req = ++lbReq, tab = lbTab;
  L.innerHTML = '<li class="msg">Loading…</li>'; M.textContent = '';
  let r = null;
  try { r = await On.board(tab, 50); } catch (e) {}
  if (req !== lbReq) return;
  if (!r || !r.rows) { L.innerHTML = `<li class="msg">${On.NAME_MSG.net}</li>`; return; }
  const me = On.net.me;
  L.innerHTML = r.rows.length ? r.rows.map(x => `<li class="${me && x.id === me.id ? 'me' : ''}" data-pid="${x.id}"><span class="rk">${x.rank}</span>${avHTML(x.name, x.style)}<span class="nm">${nameHTML(x.name, x.style)}${x.verified ? VB : ''}${titleHTML(x.style)}</span><span class="vl">${lbTab === 'coins' ? '🪙 ' : ''}${Number(x.value).toLocaleString()}</span></li>`).join('')
    : `<li class="msg">Nobody is here yet. ${tab === 'puzzles' ? 'Solve a puzzle' : tab === 'wins' ? 'Win an online game' : 'Play an online game'} to be the first!</li>`;
  if (me && r.me && r.me.rank) M.textContent = `You are #${r.me.rank} out of ${Number(r.total).toLocaleString()}`;
  const mine = L.querySelector('.me'); if (mine) mine.scrollIntoView({ block: 'nearest' });
}
document.querySelectorAll('#lbTabs button').forEach(b => b.onclick = () => { lbTab = b.dataset.t; SFX.click(); loadBoard(); });
$('lbList').addEventListener('click', e => { const li = e.target.closest('[data-pid]'); if (li) openProfile(Number(li.dataset.pid)); });


/* ================= friends ================= */
const tcLabel = tc => { const t = TCS.find(x => x[0] === tc); return t ? `${t[1]} ${t[2]}` : tc; };
let fcache = { friends: [], incoming: [], outgoing: [] };
const relationOf = id => {
  if (On.net.me && id === On.net.me.id) return 'me';
  if (fcache.friends.some(f => f.id === id)) return 'friends';
  if (fcache.outgoing.some(f => f.id === id)) return 'sent';
  if (fcache.incoming.some(f => f.id === id)) return 'received';
  return 'none';
};
const avOf = p => `<span class="av">${esc((p.name || '?').trim().charAt(0).toUpperCase())}</span>`;

function relButtons(p, rel) {
  if (rel === 'me') return '<span class="muted small">You</span>';
  if (rel === 'friends') return `<button type="button" class="btn green sm" data-act="challenge" data-id="${p.id}"><svg><use href="#i-swords"/></svg>Play</button>`;
  if (rel === 'sent') return '<button type="button" class="btn ghost sm" disabled>Requested</button>';
  if (rel === 'received') return `<button type="button" class="btn green sm" data-act="accept" data-id="${p.id}">Accept</button><button type="button" class="ib sm" data-act="decline" data-id="${p.id}" aria-label="Decline"><svg><use href="#i-x"/></svg></button>`;
  return `<button type="button" class="btn sm" data-act="add" data-id="${p.id}">Add friend</button>`;
}

function playerRow(p, rel, extra = '') {
  const sub = p.playing ? '<small class="on">Playing a game</small>' : p.online ? '<small class="on">Online now</small>' : (p.rating ? `<small>Rating ${esc(p.rating)}</small>` : '');
  return `<li data-pid="${p.id}"><span class="avw" data-act="profile" data-id="${p.id}">${avOf(p)}${p.online !== undefined ? `<i class="odot${p.online ? ' on' : ''}"></i>` : ''}</span>
    <span class="pi" data-act="profile" data-id="${p.id}"><b>${esc(p.name)}${p.verified ? VB : ''}</b>${sub}</span>
    <span class="pa">${relButtons(p, rel)}${extra}</span></li>`;
}

const known = new Map(); // id -> player info we have seen
const remember = list => { for (const p of list || []) known.set(p.id, { ...known.get(p.id), ...p }); };

async function loadFriends() {
  if (!(await On.ensureJoined())) return null;
  try {
    const r = await On.friendsList();
    if (r && r.ok) { fcache = r; remember(r.friends); remember(r.incoming); remember(r.outgoing); reqCount = r.incoming.length; setBadge(reqCount + [...unread.values()].reduce((a, b) => a + b, 0)); }
    return r;
  } catch (e) { return null; }
}

async function renderFriends() {
  const r = await loadFriends();
  if (!$('v-friends').classList.contains('on')) return;
  const list = $('fList');
  if (!r || !r.ok) { list.innerHTML = `<li class="msg">${On.NAME_MSG.net}</li>`; return; }
  const put = (el, html) => { if (el.innerHTML !== html) el.innerHTML = html; };
  $('fReqCard').classList.toggle('hidden', !r.incoming.length);
  put($('fReq'), r.incoming.map(p => playerRow(p, 'received')).join(''));
  $('fOutCard').classList.toggle('hidden', !r.outgoing.length);
  put($('fOut'), r.outgoing.map(p => playerRow(p, 'sent')).join(''));
  $('fCount').textContent = r.friends.length ? `${r.friends.length}` : '';
  put(list, r.friends.length ? r.friends.map(p => playerRow(p, 'friends', chatBtn(p.id) + `<button type="button" class="ib sm" data-act="remove" data-id="${p.id}" aria-label="Remove friend"><svg><use href="#i-x"/></svg></button>`)).join('')
    : '<li class="msg">No friends yet. Search for your friend\'s name above and tap "Add friend".</li>');
  if ($('fsIn').value.trim()) doSearch();
}

let searchT = 0, searchReq = 0;
async function doSearch() {
  const q = $('fsIn').value.trim(), L = $('fsList'), req = ++searchReq;
  if (!q) { L.innerHTML = ''; return; }
  let r = null;
  try { r = await On.search(q); } catch (e) {}
  if (req !== searchReq) return;
  if (!Array.isArray(r)) { L.innerHTML = `<li class="msg">${On.NAME_MSG.net}</li>`; return; }
  remember(r);
  const html = r.length ? r.map(p => playerRow(p, p.relation)).join('') : `<li class="msg">Nobody is called "${esc(q)}". Check the spelling!</li>`;
  if (L.innerHTML !== html) L.innerHTML = html;
}
$('fsIn').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(doSearch, 250); });

async function friendAction(act, id) {
  const p = known.get(id) || { id, name: 'Player' };
  if (act === 'profile') { openProfile(id); return; }
  if (act === 'challenge') { openChallenge(p); return; }
  if (act === 'chat') { openDM(p); return; }
  if (act === 'remove') { confirmBox('Remove friend?', `Remove ${p.name} from your friends?`, 'Remove', async () => { await On.friend(id, 'remove').catch(() => {}); renderFriends(); }); return; }
  if (!(await On.ensureJoined())) { toast("Can't reach the internet right now."); return; }
  try {
    const r = await On.friend(id, act);
    if (r && r.ok) {
      SFX.click();
      if (act === 'add') toast(r.relation === 'friends' ? `You and ${p.name} are friends now!` : `Friend request sent to ${p.name}`);
      if (act === 'accept') { toast(`You and ${p.name} are friends now!`); SFX.right(); }
    } else if (r && r.error === 'full') toast('You have too many friends!');
  } catch (e) { toast("Can't reach the internet right now."); }
  await renderFriends();
  if (!$('modal').classList.contains('hidden') && $('mbox').querySelector('.prof')) openProfile(id);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || !b.closest('#v-friends, #mbox')) return;
  if (b.closest('#mbox') && !b.closest('.prof')) return;
  friendAction(b.dataset.act, Number(b.dataset.id));
});

async function openProfile(id) {
  let p = null;
  try { [p] = await Promise.all([On.profile(id), loadFriends()]); } catch (e) {}
  if (!p || !p.ok) { toast(On.NAME_MSG.net); return; }
  remember([{ id, name: p.name, verified: p.verified, rating: p.rating, online: p.online }]);
  const rel = relationOf(id);
  openModal(`<div class="prof">${avHTML(p.name, p.style)}<h2>${nameHTML(p.name, p.style)}${p.verified ? VB : ''}${titleHTML(p.style)}</h2>
      <span class="muted small">${p.online ? '<span style="color:#7fdc6a">● Online now</span>' : 'Offline'}</span></div>
    <div class="pstats"><div><b>${p.rating}</b><small>Rating</small></div><div><b>${p.puzzle_rating}</b><small>Puzzles</small></div><div><b>${p.games}</b><small>Games</small></div>
      <div><b>${p.wins}</b><small>Wins</small></div><div><b>${p.losses}</b><small>Losses</small></div><div><b>${p.draws}</b><small>Draws</small></div></div>
    <div class="prof"><div class="arow">${relButtons(p, rel)}${rel === 'friends' && S.chat ? `<button type="button" class="btn sm" data-act="chat" data-id="${id}"><svg><use href="#i-chat"/></svg>Chat</button>` : ''}</div>${rel === 'friends' ? `<button type="button" class="btn ghost sm" data-act="remove" data-id="${id}">Remove friend</button>` : ''}</div>`);
}

function openChallenge(f) {
  openModal(`<div class="chal"><svg class="big"><use href="#i-swords"/></svg><h2>Play ${esc(f.name)}${f.verified ? VB : ''}</h2>
    <p class="muted" style="margin:0">Pick a time. ${esc(f.name)} gets your challenge right away${f.online === false ? ' when they open Crown Chess' : ''}.</p></div>
    <div class="tcs">${TCS.map(([k, a, b]) => `<button type="button" class="tc" data-tc="${k}">${a}<small>${b}</small></button>`).join('')}</div>`);
  $('mbox').querySelectorAll('[data-tc]').forEach(b => b.onclick = () => { closeModal(); NET.inviteFriend(f, b.dataset.tc); });
}

/* friend requests and challenges arrive here */
let unread = new Map(), lastDm = -1, openDMId = null, reqCount = 0;
const chatBtn = id => {
  if (!S.chat) return '';
  const n = unread.get(id) || 0;
  return `<button type="button" class="ib sm cbtn" data-act="chat" data-id="${id}" aria-label="Chat"><svg><use href="#i-chat"/></svg>${n ? `<span class="nbadge">${n > 9 ? '9+' : n}</span>` : ''}</button>`;
};

function openDM(f) {
  if (!On.net.me) return;
  openModal(`<div class="dhead">${avOf(f)}<div><b>${esc(f.name)}${f.verified ? VB : ''}</b><small class="${f.online ? 'on' : ''}">${f.online ? 'Online now' : 'Friend'}</small></div></div>
    <div class="cmsgs"></div><div class="cquick"></div>
    <form class="cform"><input type="text" maxlength="200" placeholder="Message ${esc(f.name)}…" autocomplete="off" enterkeyhint="send"><button type="submit" class="ib" aria-label="Send"><svg><use href="#i-send"/></svg></button></form>`,
    () => { v.stop(); openDMId = null; });
  $('mbox').classList.add('dm');
  const v = new ChatView($('mbox'));
  openDMId = f.id;
  unread.delete(f.id);
  v.start({ key: 'dm' + f.id, me: On.net.me.id, names: { [f.id]: f.name }, fetch: after => On.dmGet(f.id, after), post: body => On.chatSend(null, f.id, body),
    every: 2500, alive: () => openDMId === f.id, empty: `Say hi to ${f.name}!`, onNew: () => SFX.tick() });
  if (window.innerWidth > 760) setTimeout(() => $('mbox').querySelector('.cform input')?.focus(), 60);
}

function setBadge(n) {
  document.querySelectorAll('[data-badge]').forEach(el => { el.textContent = n > 9 ? '9+' : n; el.classList.toggle('hidden', !n); });
}
const seenChallenges = new Set();
let lastReq = -1, helloT = 0;
async function helloLoop() {
  clearTimeout(helloT);
  if (On.net.me && document.visibilityState !== 'hidden') {
    try {
      const r = await On.hello(myCountry());
      if (r && r.ok) {
        if (stats.verified !== !!r.verified) { stats.verified = !!r.verified; updateMe(); }
        $('makeCodeBtn').classList.toggle('hidden', !r.admin);
        document.querySelectorAll('.ownerlink').forEach(el => el.classList.toggle('hidden', !r.admin));
        $('banwall')?.remove();
        if (stats.admin !== !!r.admin) { stats.admin = !!r.admin; if (G && $('v-game').classList.contains('on')) setActionsAgain(); }
        reqCount = r.requests.length;
        const un = S.chat ? (r.unread || []) : [];
        const before = unread;
        unread = new Map(un.filter(u => u.id !== openDMId).map(u => [u.id, u.n]));
        setBadge(reqCount + [...unread.values()].reduce((a, b) => a + b, 0));
        for (const u of un) {
          remember([{ id: u.id, name: u.name }]);
          if (u.id !== openDMId && lastDm >= 0 && u.last > lastDm) { SFX.tick(); notify(`💬 ${u.name}: ${u.body}`, () => openDM(known.get(u.id) || { id: u.id, name: u.name })); }
        }
        lastDm = Math.max(lastDm, 0, ...un.map(u => u.last));
        if ([...unread].join() !== [...before].join() && $('v-friends').classList.contains('on')) renderFriends();
        if (r.requests.length !== lastReq) {
          if (lastReq >= 0 && r.requests.length > lastReq) { SFX.right(); notify(`👋 ${r.requests[r.requests.length - 1].name} wants to be your friend!`, () => { location.hash = '#friends'; }); }
          lastReq = r.requests.length;
        }
        if ($('v-friends').classList.contains('on')) renderFriends();
        for (const c of r.challenges) showChallenge(c);
      } else if (r && r.error === 'banned') showBanned(r);
      else if (r && r.error === 'auth') On.syncMe();
    } catch (e) {}
  }
  helloT = setTimeout(helloLoop, 8000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') helloLoop(); });

function showChallenge(c) {
  if (seenChallenges.has(c.game)) return;
  if (NET.row && NET.row.status === 'active') return;      // busy playing
  if (!$('modal').classList.contains('hidden')) return;    // try again next time
  seenChallenges.add(c.game);
  SFX.start();
  openModal(`<div class="chal">${avOf(c)}<h2>${esc(c.name)}${c.verified ? VB : ''}</h2><p class="muted" style="margin:0">wants to play you!</p>
      <b>${esc(tcLabel(c.tc))} · friendly game</b></div>
    <div class="arow"><button type="button" class="btn" id="chNo">No thanks</button><button type="button" class="btn green" id="chYes"><svg><use href="#i-swords"/></svg>Play</button></div>`);
  $('chNo').onclick = () => { closeModal(); On.decline(c.game).catch(() => {}); };
  $('chYes').onclick = () => { closeModal(); NET.joinLink(c.code); };
}


/* ================= coins & shop ================= */
const W = { coins: 0, owned: new Set(), avatar: null, color: null, title: null, loaded: false };
const AV = { a_frog: '🐸', a_lion: '🦁', a_tiger: '🐯', a_fox: '🦊', a_panda: '🐼', a_owl: '🦉', a_shark: '🦈', a_wolf: '🐺', a_eagle: '🦅',
  a_unicorn: '🦄', a_robot: '🤖', a_alien: '👽', a_fire: '🔥', a_dragon: '🐲', a_ninja: '🥷', a_crown: '👑', a_shadow: '🐉' };
const TITLES = { t_shadow: 'Shadow King', t_rookie: 'Rookie', t_tactician: 'Tactician', t_knight: 'Knight', t_speed: 'Speed Demon', t_master: 'Master', t_legend: 'Legend', t_king: 'King of Chess' };
const COLORS = { c_shadow: 'Shadow', c_red: 'Red', c_blue: 'Blue', c_green: 'Green', c_purple: 'Purple', c_pink: 'Pink', c_gold: 'Gold', c_rainbow: 'Rainbow' };
const SHOP = [
  { id: 'a_shadow', slot: 'avatar', e: '🐉', name: 'Shadow Dragon', vip: true },
  { id: 'c_shadow', slot: 'color', name: 'Shadow Glow name', vip: true },
  { id: 't_shadow', slot: 'title', name: 'Shadow King', vip: true },
  { id: 'b_shadow', slot: 'board', th: 'shadow', name: 'Shadow board', vip: true },
  { id: 'p_abyss', slot: 'pieces', pc: 'abyss', name: 'Abyss pieces', vip: true },
  { id: 'e_storm', slot: 'effect', fx: 'storm', e: '⚡', name: 'Shadow Storm win', vip: true },
  { id: 'ch_shadow', slot: 'chat', name: 'Shadow chat pack', vip: true, msgs: ['🐉 The dragon wins', '⚡ Too fast', '🌑 Lights out', '👑 Bow to the king'] },
  ...Object.entries(AV).filter(([id]) => id !== 'a_shadow').map(([id, e]) => ({ id, slot: 'avatar', e, name: { a_frog: 'Frog', a_lion: 'Lion', a_tiger: 'Tiger', a_fox: 'Fox', a_panda: 'Panda', a_owl: 'Owl', a_shark: 'Shark', a_wolf: 'Wolf', a_eagle: 'Eagle', a_unicorn: 'Unicorn', a_robot: 'Robot', a_alien: 'Alien', a_fire: 'Fire', a_dragon: 'Dragon', a_ninja: 'Ninja', a_crown: 'Crown' }[id] })),
  ...Object.entries(COLORS).filter(([id]) => id !== 'c_shadow').map(([id, n]) => ({ id, slot: 'color', name: n + ' name' })),
  ...Object.entries(TITLES).filter(([id]) => id !== 't_shadow').map(([id, n]) => ({ id, slot: 'title', name: n })),
  ...[['purple', 'Lavender'], ['coral', 'Coral'], ['night', 'Night'], ['ice', 'Ice'], ['candy', 'Candy'], ['ocean', 'Ocean'], ['lava', 'Lava'], ['royal', 'Royal Gold']].map(([th, n]) => ({ id: 'b_' + th, slot: 'board', th, name: n })),
  ...[['shadow', 'Shadow'], ['ice', 'Ice'], ['gold', 'Golden'], ['neon', 'Neon']].map(([pc, n]) => ({ id: 'p_' + pc, slot: 'pieces', pc, name: n + ' pieces' })),
  { id: 'e_confetti', slot: 'effect', fx: 'confetti', e: '🎉', name: 'Confetti win' },
  { id: 'e_crowns', slot: 'effect', fx: 'crowns', e: '👑', name: 'Crown rain win' },
  { id: 'e_fireworks', slot: 'effect', fx: 'fireworks', e: '🎆', name: 'Fireworks win' },
  { id: 'ch_fun', slot: 'chat', name: 'Fun chat pack', msgs: ['🔥 On fire!', '😎 Easy!', '😂 LOL', '🤯 Wow!', '🤝 Respect'] },
  { id: 'ch_pro', slot: 'chat', name: 'Pro chat pack', msgs: ['♟️ Nice trap!', '⏰ Time trouble!', '🧠 Big brain move', '🏆 GG WP'] },
];
const PRICES = { a_shadow: 100000, c_shadow: 100000, t_shadow: 100000, b_shadow: 100000, p_abyss: 100000, e_storm: 100000, ch_shadow: 100000, a_frog: 40, a_lion: 50, a_tiger: 50, a_fox: 50, a_panda: 60, a_owl: 60, a_shark: 80, a_wolf: 80, a_eagle: 80, a_unicorn: 100, a_robot: 100, a_alien: 120, a_fire: 120, a_dragon: 150, a_ninja: 150, a_crown: 300,
  c_red: 80, c_blue: 80, c_green: 80, c_purple: 100, c_pink: 100, c_gold: 150, c_rainbow: 400,
  t_rookie: 30, t_tactician: 100, t_knight: 150, t_speed: 200, t_master: 400, t_legend: 800, t_king: 1500,
  b_purple: 60, b_coral: 60, b_night: 80, b_ice: 100, b_candy: 120, b_ocean: 120, b_lava: 200, b_royal: 250,
  p_shadow: 150, p_ice: 150, p_gold: 200, p_neon: 250, e_confetti: 100, e_crowns: 200, e_fireworks: 300, ch_fun: 80, ch_pro: 120 };
const CATS = [['legend', '🐉 Legendary'], ['avatar', 'Avatars'], ['color', 'Name colors'], ['title', 'Titles'], ['board', 'Boards'], ['pieces', 'Pieces'], ['effect', 'Win effects'], ['chat', 'Chat packs']];
let shopCat = 'legend';

const myStyle = () => ({ a: W.avatar, c: W.color, t: W.title });
function nameHTML(name, st) { const c = st && st.c && COLORS[st.c] ? ` nc-${st.c.slice(2)}` : ''; return c ? `<span class="${c.trim()}">${esc(name)}</span>` : esc(name); }
function titleHTML(st) { return st && st.t && TITLES[st.t] ? `<i class="ttl${st.t === 't_shadow' ? ' t-shadow' : ''}">${esc(TITLES[st.t])}</i>` : ''; }
function avHTML(name, st) { const e = st && st.a && AV[st.a]; return `<span class="av${e ? ' emo' : ''}${st && st.a === 'a_shadow' ? ' av-shadow' : ''}">${e || esc((name || '?').trim().charAt(0).toUpperCase())}</span>`; }

function showCoins() { document.querySelectorAll('[data-coins]').forEach(el => { el.textContent = Number(W.coins).toLocaleString(); }); }
function setWallet(r) {
  if (!r || !r.ok) return;
  W.coins = r.coins; W.owned = new Set(r.owned || []); W.avatar = r.avatar; W.color = r.color; W.title = r.title; W.loaded = true;
  if (!themeOK(S.theme)) { S.theme = 'green'; save(); }
  applyTheme(); showCoins(); updateMe();
  $('makeCodeBtn').classList.toggle('hidden', !isAdmin());
}
async function loadWallet() {
  if (!On.net.me) return;
  try { setWallet(await On.wallet()); } catch (e) {}
}

function isOn(it) {
  if (it.slot === 'avatar') return W.avatar === it.id;
  if (it.slot === 'color') return W.color === it.id;
  if (it.slot === 'title') return W.title === it.id;
  if (it.slot === 'board') return S.theme === it.th;
  if (it.slot === 'pieces') return S.pieces === it.pc;
  if (it.slot === 'effect') return S.effect === it.fx;
  return W.owned.has(it.id);
}
function renderShop() {
  $('shopTabs').innerHTML = CATS.map(([k, n]) => `<button type="button" data-cat="${k}" class="${k === shopCat ? 'on' : ''}">${n}</button>`).join('');
  $('shopGrid').innerHTML = SHOP.filter(i => shopCat === 'legend' ? i.vip : i.slot === shopCat && !i.vip).map(it => {
    const own = W.owned.has(it.id), on = own && isOn(it), price = PRICES[it.id];
    let prev = '';
    if (it.slot === 'avatar') prev = `<span class="av emo${it.id === 'a_shadow' ? ' av-shadow' : ''}">${it.e}</span>`;
    else if (it.slot === 'color') prev = `<b class="nc-${it.id.slice(2)}" style="font-size:18px">${esc(On.net.me ? On.net.me.name : 'Your name')}</b>`;
    else if (it.slot === 'title') prev = `<span><b>${esc(On.net.me ? On.net.me.name : 'You')}</b> ${titleHTML({ t: it.id })}</span>`;
    else if (it.slot === 'board') { const [l, d] = THEMES[it.th]; prev = `<span class="mini4"><i style="background:${l}"></i><i style="background:${d}"></i><i style="background:${d}"></i><i style="background:${l}"></i></span>`; }
    else if (it.slot === 'pieces') prev = `<span class="pcimg ${it.pc}" style="background-image:url(${pieceSrc('w', 'n')})"></span>`;
    else if (it.slot === 'effect') prev = `<span class="emo">${it.e}</span>`;
    else if (it.slot === 'chat') prev = `<span class="chatp">${it.msgs.map(esc).join('<br>')}</span>`;
    const btn = !own ? `<button type="button" class="btn green sm" data-buy="${it.id}">🪙 ${price.toLocaleString()}</button>`
      : it.slot === 'chat' ? '<button type="button" class="btn sm owned" disabled>Owned ✓</button>'
      : on ? `<button type="button" class="btn sm gold on" data-off="${it.id}">Using ✓</button>`
      : `<button type="button" class="btn sm" data-use="${it.id}">Use</button>`;
    const tryBtn = it.slot === 'effect' ? `<button type="button" class="btn sm ghost" data-try="${it.fx}">Preview</button>` : '';
    return `<div class="sitem${on ? ' eq' : ''}${it.vip ? ' vip' : ''}">${it.vip ? '<span class="vtag">LEGENDARY</span>' : ''}<div class="prev">${prev}</div><b>${esc(it.name)}</b>${btn}${tryBtn}</div>`;
  }).join('');
}
$('shopTabs').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) { shopCat = b.dataset.cat; SFX.click(); renderShop(); } });
$('shopGrid').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.try) { playEffect(b.dataset.try); return; }
  const id = b.dataset.buy || b.dataset.use || b.dataset.off, it = SHOP.find(i => i.id === id);
  if (!it) return;
  if (!(await On.ensureJoined())) { toast("Can't reach the internet right now."); return; }
  b.disabled = true;
  try {
    if (b.dataset.buy) {
      if (W.coins < PRICES[id]) { notify(`You need ${PRICES[id] - W.coins} more 🪙. Win games to earn coins!`); b.disabled = false; return; }
      const r = await On.buy(id);
      if (r && r.ok) { setWallet(r); SFX.win(); notify(`🎉 You got ${it.name}!`); useItem(it); }
      else notify(r && r.error === 'poor' ? 'Not enough coins.' : "Couldn't buy that. Try again.");
    } else if (b.dataset.use) { await useItem(it); SFX.click(); }
    else if (b.dataset.off) { await useItem(it, true); SFX.click(); }
  } catch (err) { notify("Couldn't reach the shop. Try again."); }
  renderShop();
});
async function useItem(it, off) {
  if (it.slot === 'board') { S.theme = off ? 'green' : it.th; save(); applyTheme(); }
  else if (it.slot === 'pieces') { S.pieces = off ? '' : it.pc; save(); applyTheme(); }
  else if (it.slot === 'effect') { S.effect = off ? '' : it.fx; save(); }
  else if (['avatar', 'color', 'title'].includes(it.slot)) { const r = await On.equip(it.slot, off ? null : it.id); setWallet(r); }
  renderShop();
}

// win effects
function playEffect(kind) {
  kind = kind || (S.effect && W.owned.has('e_' + S.effect) ? S.effect : null);
  if (!kind) return;
  let cv = $('fx');
  if (!cv) { cv = document.createElement('canvas'); cv.id = 'fx'; document.body.appendChild(cv); }
  const w = cv.width = innerWidth, h = cv.height = innerHeight, ctx = cv.getContext('2d');
  const cols = ['#f5c542', '#7fb34a', '#3d9bff', '#ff5a7a', '#b48cff', '#fff'];
  const P = [];
  const burst = (x, y) => { for (let i = 0; i < 40; i++) { const a = Math.random() * 6.283, v = 2 + Math.random() * 5; P.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, c: cols[i % 6], s: 3, life: 70 + Math.random() * 30, g: 0.06 }); } };
  if (kind === 'confetti') for (let i = 0; i < 160; i++) P.push({ x: Math.random() * w, y: -20 - Math.random() * h * 0.6, vx: Math.random() * 2 - 1, vy: 2 + Math.random() * 3, c: cols[i % 6], s: 6 + Math.random() * 6, r: Math.random() * 6, life: 999, g: 0.02 });
  if (kind === 'crowns') for (let i = 0; i < 50; i++) P.push({ x: Math.random() * w, y: -40 - Math.random() * h * 0.7, vx: 0, vy: 2 + Math.random() * 3, e: '👑', s: 22 + Math.random() * 20, life: 999, g: 0.03 });
  const bolts = [];
  if (kind === 'storm') for (let i = 0; i < 90; i++) P.push({ x: Math.random() * w, y: -20 - Math.random() * h, vx: Math.random() - 0.5, vy: 3 + Math.random() * 4, c: i % 3 ? '#3d7bff' : '#9fc3ff', s: 2 + Math.random() * 2, life: 999, g: 0.02 });
  let t = 0;
  const step = () => {
    t++;
    if (kind === 'storm' && t % 22 === 1 && t < 140) { let x = w * (0.1 + Math.random() * 0.8), y = 0; const pts = [[x, y]]; while (y < h * 0.75) { x += Math.random() * 80 - 40; y += 30 + Math.random() * 40; pts.push([x, y]); } bolts.push({ pts, life: 12 }); }
    if (kind === 'fireworks' && t % 14 === 1 && t < 110) burst(w * (0.15 + Math.random() * 0.7), h * (0.15 + Math.random() * 0.4));
    ctx.clearRect(0, 0, w, h);
    if (kind === 'storm') {
      ctx.fillStyle = `rgba(3,6,20,${Math.min(0.55, t / 40) * (t > 140 ? Math.max(0, (170 - t) / 30) : 1)})`; ctx.fillRect(0, 0, w, h);
      for (const b of bolts) { if (b.life-- <= 0) continue; ctx.strokeStyle = '#bcd6ff'; ctx.lineWidth = 3; ctx.shadowColor = '#3d7bff'; ctx.shadowBlur = 25; ctx.beginPath(); b.pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke(); ctx.shadowBlur = 0; }
    }
    for (const p of P) {
      p.vy += p.g; p.x += p.vx; p.y += p.vy; p.life--;
      if (p.e) { ctx.font = `${p.s}px serif`; ctx.fillText(p.e, p.x, p.y); continue; }
      ctx.fillStyle = p.c;
      if (p.r !== undefined) { p.r += 0.1; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore(); }
      else { ctx.globalAlpha = Math.max(0, p.life / 100); ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 6.283); ctx.fill(); ctx.globalAlpha = 1; }
    }
    if (t < 170) requestAnimationFrame(step); else ctx.clearRect(0, 0, w, h);
  };
  step();
}


/* ================= redeem codes ================= */
$('redeemBtn').onclick = () => {
  openModal(`<h2>🎁 Redeem a code</h2><input type="text" id="rdIn" maxlength="20" placeholder="Type your code" autocomplete="off" spellcheck="false" style="text-transform:uppercase">
    <div class="msg" id="rdMsg"></div><button type="button" class="btn green big" id="rdGo">Redeem</button>`);
  const inp = $('rdIn'); setTimeout(() => inp.focus(), 60);
  const go = async () => {
    const msg = $('rdMsg'), v = inp.value.trim();
    if (!v) return;
    if (!(await On.ensureJoined())) { msg.textContent = On.NAME_MSG.net; return; }
    $('rdGo').disabled = true; msg.style.color = ''; msg.textContent = 'Checking…';
    let r = null; try { r = await On.redeem(v); } catch (e) {}
    $('rdGo').disabled = false;
    if (r && r.ok) {
      setWallet(r.wallet);
      const it = r.item && SHOP.find(i => i.id === r.item);
      const parts = [r.coins_added ? `${r.coins_added.toLocaleString()} 🪙` : '', it ? it.name : ''].filter(Boolean);
      msg.style.color = '#9be15d'; msg.textContent = `🎉 You got ${parts.join(' and ') || 'it'}!`; SFX.win(); playEffect('confetti');
      if ($('v-shop').classList.contains('on')) renderShop();
    } else {
      msg.style.color = 'var(--red)'; SFX.illegal();
      msg.textContent = { bad: "That code doesn't work.", used: 'You already used this code.', gone: 'This code has been used up.', slow: 'Wait a second and try again.' }[r && r.error] || "Couldn't check the code. Try again.";
    }
  };
  $('rdGo').onclick = go;
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
};

$('makeCodeBtn').onclick = async () => {
  const opts = SHOP.map(i => `<option value="${i.id}">${esc(i.name)}${i.vip ? ' (Legendary)' : ''}</option>`).join('');
  openModal(`<h2>➕ Make a code</h2>
    <label class="fl">Code (leave empty for a random one)<input type="text" id="mkCode" maxlength="16" placeholder="e.g. CROWN2026" autocomplete="off" style="text-transform:uppercase"></label>
    <label class="fl">Coins<input type="number" id="mkCoins" min="0" max="1000000" value="100"></label>
    <label class="fl">Item (optional)<select id="mkItem"><option value="">No item</option>${opts}</select></label>
    <label class="fl">How many players can use it<input type="number" id="mkUses" min="1" max="100000" value="10"></label>
    <div class="msg" id="mkMsg"></div>
    <button type="button" class="btn green big" id="mkGo">Make code</button>
    <h3>Your codes</h3><ul class="codes" id="mkList"><li><span>Loading…</span></li></ul>`);
  const list = async () => {
    let r = null; try { r = await On.codeList(); } catch (e) {}
    const L = $('mkList'); if (!L) return;
    if (!r || !r.ok) { L.innerHTML = '<li><span>Could not load codes.</span></li>'; return; }
    L.innerHTML = r.codes.length ? r.codes.map(c => `<li class="${c.active ? '' : 'off'}"><b>${esc(c.code)}</b><span>${c.coins ? c.coins.toLocaleString() + ' 🪙 ' : ''}${c.item ? esc((SHOP.find(i => i.id === c.item) || {}).name || c.item) : ''} · ${c.uses}/${c.max_uses} used</span>${c.active ? `<button type="button" class="ib sm" data-off="${esc(c.code)}" aria-label="Turn off"><svg><use href="#i-x"/></svg></button>` : ''}</li>`).join('')
      : '<li><span>No codes yet.</span></li>';
    L.querySelectorAll('[data-off]').forEach(b => b.onclick = async () => { await On.codeOff(b.dataset.off).catch(() => {}); list(); });
  };
  list();
  $('mkGo').onclick = async () => {
    const msg = $('mkMsg');
    $('mkGo').disabled = true; msg.style.color = ''; msg.textContent = 'Making…';
    let r = null;
    try { r = await On.codeMake($('mkCode').value.trim(), Number($('mkCoins').value) || 0, $('mkItem').value || null, Number($('mkUses').value) || 1); } catch (e) {}
    $('mkGo').disabled = false;
    if (r && r.ok) {
      msg.innerHTML = `<div class="bigcode">${esc(r.code)}</div><button type="button" class="btn sm" id="mkCopy" style="margin-top:8px">Copy code</button>`;
      $('mkCopy').onclick = () => navigator.clipboard?.writeText(r.code).then(() => toast('Copied!'), () => {});
      SFX.right(); list();
    } else {
      msg.style.color = 'var(--red)';
      msg.textContent = { taken: 'That code already exists. Pick another.', length: 'Codes need 4 to 16 letters or numbers.', empty: 'Give some coins or an item.', notadmin: 'Only the owner can make codes.' }[r && r.error] || "Couldn't make the code.";
    }
  };
};


/* ================= owner panel (only the owner; the server checks too) ================= */
const TZC = 'New_York:US,Chicago:US,Denver:US,Los_Angeles:US,Phoenix:US,Anchorage:US,Detroit:US,Boise:US,Honolulu:US,Toronto:CA,Vancouver:CA,Edmonton:CA,Winnipeg:CA,Halifax:CA,Mexico_City:MX,Sao_Paulo:BR,Buenos_Aires:AR,Bogota:CO,Lima:PE,Santiago:CL,Caracas:VE,London:GB,Dublin:IE,Paris:FR,Berlin:DE,Madrid:ES,Rome:IT,Amsterdam:NL,Brussels:BE,Vienna:AT,Zurich:CH,Stockholm:SE,Oslo:NO,Copenhagen:DK,Helsinki:FI,Warsaw:PL,Prague:CZ,Budapest:HU,Bucharest:RO,Athens:GR,Istanbul:TR,Kiev:UA,Kyiv:UA,Moscow:RU,Minsk:BY,Lisbon:PT,Belgrade:RS,Sofia:BG,Tashkent:UZ,Samarkand:UZ,Almaty:KZ,Bishkek:KG,Dushanbe:TJ,Ashgabat:TM,Baku:AZ,Tbilisi:GE,Yerevan:AM,Dubai:AE,Riyadh:SA,Tehran:IR,Baghdad:IQ,Kabul:AF,Karachi:PK,Kolkata:IN,Calcutta:IN,Dhaka:BD,Kathmandu:NP,Bangkok:TH,Jakarta:ID,Manila:PH,Singapore:SG,Kuala_Lumpur:MY,Ho_Chi_Minh:VN,Shanghai:CN,Hong_Kong:HK,Taipei:TW,Seoul:KR,Tokyo:JP,Sydney:AU,Melbourne:AU,Brisbane:AU,Perth:AU,Auckland:NZ,Cairo:EG,Lagos:NG,Nairobi:KE,Johannesburg:ZA,Casablanca:MA,Algiers:DZ,Tunis:TN,Jerusalem:IL,Amman:JO,Beirut:LB,Qatar:QA,Kuwait:KW';
const TZMAP = Object.fromEntries(TZC.split(',').map(x => x.split(':')));
function myCountry() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (/^America\/(Indiana|Kentucky|North_Dakota)\//.test(tz)) return 'US';
    const c = TZMAP[tz.split('/').pop()];
    if (c) return c;
    const m = (navigator.language || '').match(/-([A-Z]{2})$/);
    return m ? m[1] : null;
  } catch (e) { return null; }
}
const flag = c => c && /^[A-Z]{2}$/.test(c) ? String.fromCodePoint(...[...c].map(ch => 0x1F1A5 + ch.charCodeAt(0))) + ' ' + c : '–';
const ago = t => { if (!t) return '–'; const s = (Date.now() - parseTs(t)) / 1000; return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
const banText = b => !b ? '' : b.until ? `Suspended until ${new Date(parseTs(b.until)).toLocaleString()}` : 'Banned forever';

let oRows = [], oReq = 0, oT = 0;
async function loadOwner() {
  if (!isAdmin()) { $('oList').innerHTML = '<tr><td colspan="8">Owner only.</td></tr>'; return; }
  const req = ++oReq;
  let r = null;
  try { r = await On.adminPlayers($('oSearch').value.trim(), $('oSort').value); } catch (e) {}
  if (req !== oReq) return;
  if (!r || !r.ok) { $('oList').innerHTML = '<tr><td colspan="8">Could not load players.</td></tr>'; return; }
  const m = r.summary;
  $('oSum').innerHTML = [['Players', m.players], ['Online now', m.online], ['Active today', m.today], ['Playing now', m.playing], ['Games', m.games], ['Games today', m.games_today], ['Banned', m.banned]]
    .map(([k, v]) => `<div${k === 'Banned' ? ' data-banned style="cursor:pointer"' : ''}><b>${Number(v).toLocaleString()}</b><small>${k}${k === 'Banned' ? ' · show' : ''}</small></div>`).join('');
  oRows = r.players;
  $('oList').innerHTML = oRows.map(p => {
    const st = { a: p.avatar, c: p.name_color, t: p.title };
    return `<tr class="${p.ban ? 'ban' : ''}" data-op="${p.id}"><td><span class="pl">${avHTML(p.name, st)}${p.online ? '<i class="odot2"></i>' : ''}${nameHTML(p.name, st)}</span>${p.ban ? `<div class="bannote">⛔ ${esc(banText(p.ban))}</div>` : ''}</td>
      <td>${flag(p.country)}</td><td>${p.rating}</td><td>${p.wins} / ${p.losses} / ${p.draws}</td><td>${p.puzzles_solved}/${p.puzzles} · ${p.puzzle_rating}</td>
      <td>🪙 ${Number(p.coins).toLocaleString()}</td><td>${p.online ? 'Online' : ago(p.seen_at)}</td><td>${p.ban ? `<button type="button" class="btn sm green" data-unban="${p.id}">Unban</button> ` : ''}<button type="button" class="btn sm" data-op="${p.id}">Open</button></td></tr>`;
  }).join('') || '<tr><td colspan="8">No players found.</td></tr>';
}
$('oSearch').addEventListener('input', () => { clearTimeout(oT); oT = setTimeout(loadOwner, 300); });
$('oSort').addEventListener('change', loadOwner);
$('oSum').addEventListener('click', e => { if (e.target.closest('[data-banned]')) { $('oSort').value = 'banned'; loadOwner(); } });
$('oList').addEventListener('click', async e => {
  const u = e.target.closest('[data-unban]');
  if (u) { u.disabled = true; const r = await On.unban(Number(u.dataset.unban)).catch(() => null); toast(r && r.ok ? '✅ Unbanned' : "Couldn't unban."); loadOwner(); return; }
  const tr = e.target.closest('[data-op]'); if (tr) openOwnerPlayer(Number(tr.dataset.op));
});

function openOwnerPlayer(id) {
  const p = oRows.find(x => x.id === id); if (!p) return;
  const st = { a: p.avatar, c: p.name_color, t: p.title };
  const info = [['Player ID', p.id], ['Country', flag(p.country)], ['Rating', p.rating], ['Games', p.games], ['Wins', p.wins], ['Losses', p.losses], ['Draws', p.draws],
    ['Puzzles solved', `${p.puzzles_solved} of ${p.puzzles}`], ['Puzzle rating', p.puzzle_rating], ['Coins', '🪙 ' + Number(p.coins).toLocaleString()], ['Friends', p.friends],
    ['Joined', new Date(parseTs(p.created_at)).toLocaleDateString()], ['Last seen', p.online ? 'Online now' : ago(p.seen_at)]];
  openModal(`<div class="prof">${avHTML(p.name, st)}<h2>${nameHTML(p.name, st)}${titleHTML(st)}</h2>${p.ban ? `<span class="bannote">⛔ ${esc(banText(p.ban))}${p.ban.reason ? ' · ' + esc(p.ban.reason) : ''}</span>` : ''}</div>
    <div class="pinfo">${info.map(([k, v]) => `<div><small>${k}</small>${esc(v)}</div>`).join('')}</div>
    ${p.ban ? '<button type="button" class="btn green big" id="obUnban">Remove ban</button>' : `
    <label class="fl">Suspend for<select id="obTime"><option value="1">1 hour</option><option value="24">1 day</option><option value="72">3 days</option><option value="168" selected>7 days</option><option value="720">30 days</option><option value="forever">Forever (ban)</option></select></label>
    <label class="fl">Reason (they will see it)<input type="text" id="obWhy" maxlength="200" placeholder="e.g. Rude in chat"></label>
    <button type="button" class="btn red big" id="obBan">⛔ Suspend player</button>`}
    <div class="msg" id="obMsg"></div>`);
  if ($('obUnban')) $('obUnban').onclick = async () => { const r = await On.unban(id).catch(() => null); if (r && r.ok) { closeModal(); toast('Ban removed'); loadOwner(); } };
  if ($('obBan')) $('obBan').onclick = () => {
    const t = $('obTime').value, why = $('obWhy').value.trim();
    confirmBox('Suspend player?', `${p.name} won't be able to use Crown Chess ${t === 'forever' ? 'ever again' : 'until the time is up'}.`, 'Suspend', async () => {
      const r = await On.ban(id, t === 'forever' ? null : Number(t), why).catch(() => null);
      if (r && r.ok) { toast(`${p.name} is suspended`); loadOwner(); } else toast(r && r.error === 'owner' ? "You can't ban the owner." : "Couldn't suspend.");
    });
  };
}

// what a suspended player sees
function showBanned(r) {
  if ($('banwall')) return;
  NET.seeking = false; clearTimeout(NET.seekTimer);
  const d = document.createElement('div'); d.id = 'banwall'; d.className = 'banwall';
  d.innerHTML = `<div><span style="font-size:54px">⛔</span><h2>${r.until ? 'You are suspended' : 'You are banned'}</h2>
    <p class="muted" style="margin:0">${r.until ? `You can play again on <b>${esc(new Date(parseTs(r.until)).toLocaleString())}</b>.` : 'You can not use Crown Chess anymore.'}</p>
    ${r.reason ? `<p class="muted" style="margin:0">Reason: ${esc(r.reason)}</p>` : ''}</div>`;
  document.body.appendChild(d);
}

/* ================= settings ================= */
function renderSettings() {
  $('themes').innerHTML = Object.entries(THEMES).filter(([k]) => themeOK(k)).map(([k, [l, d]]) => `<button type="button" data-th="${k}" class="${S.theme === k ? 'on' : ''}" aria-label="${k} board"><i style="background:${l}"></i><i style="background:${d}"></i><i style="background:${d}"></i><i style="background:${l}"></i></button>`).join('');
  $('themes').querySelectorAll('[data-th]').forEach(b => b.onclick = () => { S.theme = b.dataset.th; save(); applyTheme(); renderSettings(); SFX.click(); });
  $('optSound').checked = S.sound; $('optDots').checked = S.dots; $('optCoords').checked = S.coords; $('optQueen').checked = S.queen; $('optChat').checked = S.chat;
  updateMe();
}
$('optSound').onchange = e => { S.sound = e.target.checked; setSound(S.sound); save(); SFX.click(); };
$('optDots').onchange = e => { S.dots = e.target.checked; board.showDots = S.dots; save(); };
$('optCoords').onchange = e => { S.coords = e.target.checked; board.setCoords(S.coords); save(); };
$('optQueen').onchange = e => { S.queen = e.target.checked; save(); };
$('optChat').onchange = e => { S.chat = e.target.checked; save(); if (!S.chat) { gameChat.stop(); unread.clear(); setBadge(reqCount); } else if (NET.row) NET.startChat(NET.row); };

/* ================= daily puzzle card ================= */
async function refreshDaily() {
  try {
    await loadPuzzles();
    const p = dailyPuzzle();
    const c = new Chess(p.fen);
    c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] });
    const my = c.turn();
    const rows = c.board();
    const order = my === 'w' ? rows : rows.slice().reverse().map(r => r.slice().reverse());
    let html = '';
    order.forEach((row, r) => row.forEach((sq, f) => {
      const dark = (r + f) % 2 === 1;
      html += `<i class="${dark ? 'd' : ''}"${sq ? ` style="background-image:url(${pieceSrc(sq.color, sq.type)})"` : ''}></i>`;
    }));
    $('dailyMini').innerHTML = html;
    $('dailyDate').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    $('dailyMsg').textContent = S.daily === todayKey() ? 'You solved today\'s puzzle! Come back tomorrow.' : `${my === 'w' ? 'White' : 'Black'} to move. Can you find the best move?`;
  } catch (e) {}
}

/* ================= board size ================= */
function sizeBoard() {
  const main = $('main');
  const phone = window.innerWidth <= 760;
  let s;
  if (phone) {
    s = Math.min(main.clientWidth, main.clientHeight - 2 * 40 - 60);
  } else {
    const panel = window.innerWidth <= 900 ? 330 : 390;
    s = Math.min(main.clientHeight - 36 - 2 * 44 - 14, main.clientWidth - 40 - panel - 18);
  }
  s = Math.max(240, Math.floor(s / 8) * 8);
  document.documentElement.style.setProperty('--bs', s + 'px');
}
window.addEventListener('resize', sizeBoard);

/* ================= routing ================= */
function show(v) {
  document.querySelectorAll('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
}
function markNav(n) { document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === n)); }

function route() {
  const h = (location.hash || '#home').slice(1);
  bubble(null); board.setHint([]);
  closeModalIfResult();
  switch (h) {
    case 'online': show('game'); markNav('online');
      if (GHOST.line && !GHOST.over) { G = GHOST; flipped = false; orient(); goLive(false); GHOST.render(); } else NET.setup('online');
      NET.showChat(); break;
    case 'friend': show('game'); markNav('friends'); NET.setup('friend'); NET.showChat(); break;
    case 'friends': show('friends'); markNav('friends'); renderFriends(); break;
    case 'computer': show('game'); markNav('computer');
      if (CPU.line && !CPU.over && CPU.bot) { G = CPU; flipped = false; orient(); goLive(false); CPU.panel(); if (!CPU.thinking && CPU.line.chess.turn() !== CPU.my) CPU.botMove(); }
      else CPU.setup();
      break;
    case 'puzzles': show('game'); markNav('puzzles'); PZ.setup(false); break;
    case 'daily': show('game'); markNav('puzzles'); PZ.setup(true); break;
    case 'owner': show('owner'); markNav('owner'); loadOwner(); break;
    case 'shop': show('shop'); markNav('shop'); renderShop(); loadWallet().then(renderShop); break;
    case 'leaderboard': show('leaderboard'); markNav('leaderboard'); loadBoard(); break;
    case 'settings': show('settings'); markNav('settings'); renderSettings(); break;
    default: show('home'); markNav('home'); refreshHome();
  }
  sizeBoard();
}
function closeModalIfResult() { if (!$('modal').classList.contains('hidden') && $('mbox').querySelector('.res-top')) closeModal(); }
window.addEventListener('hashchange', route);

async function refreshHome() {
  refreshDaily();
  const box = $('resume');
  if (NET.row && NET.row.status === 'active') {
    const opp = NET.my === 'w' ? 'b' : 'w';
    $('resumeTxt').textContent = `Your game vs ${NET.players[opp].name} is still going!`;
    box.classList.remove('hidden');
    $('resumeBtn').onclick = () => { location.hash = NET.mode === 'friend' ? '#friend' : '#online'; };
  } else if (GHOST.line && !GHOST.over) {
    $('resumeTxt').textContent = `Your game vs ${GHOST.bot.name} is still going!`;
    box.classList.remove('hidden');
    $('resumeBtn').onclick = () => { location.hash = '#online'; };
  } else if (CPU.line && !CPU.over && CPU.bot) {
    $('resumeTxt').textContent = `Your game vs ${CPU.bot.name} is waiting for you.`;
    box.classList.remove('hidden');
    $('resumeBtn').onclick = () => { location.hash = '#computer'; };
  } else box.classList.add('hidden');
}

/* ================= start ================= */
applyTheme();
setSound(S.sound);
updateMe();
sizeBoard();
document.addEventListener('pointerdown', () => SFX.unlock(), { once: true });

(async () => {
  const code = new URLSearchParams(location.search).get('play');
  if (code) {
    history.replaceState(null, '', location.pathname + '#friend');
    NET.joinLink(code.trim().toUpperCase());
  } else route();
  await On.syncMe();
  refreshStats();
  helloLoop();
  // jump back into a game that is still going
  try {
    const g = await On.activeGame();
    if (g && !NET.row && !NET.seeking) {
      await On.syncClock();
      await NET.open(g.id);
      if (G !== NET) refreshHome();
    }
  } catch (e) {}
})();
