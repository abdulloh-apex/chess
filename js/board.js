// Crown Chess board: drawing, dragging, clicking, animations, promotion picker.
const FILES = 'abcdefgh';
const NAMES = { p: 'P', n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K' };

export const pieceSrc = (color, type) => `img/pieces/${color}${NAMES[type]}.svg`;

function parseFen(fen) {
  const map = new Map();
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += Number(ch); continue; }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      map.set(FILES[f] + (8 - r), { color, type: ch.toLowerCase() });
      f++;
    }
  });
  return map;
}

export class Board {
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;           // { onMove(from,to,promo), legalMoves(sq) -> [{to, promotion}], onSound }
    this.orientation = 'w';
    this.movable = null;        // 'w' | 'b' | null : which color the user may move
    this.pieces = new Map();    // square -> element
    this.selected = null;
    this.marks = new Set();     // right-click red squares
    this.lastMove = null;
    this.checkSq = null;
    this.hintSqs = [];
    this.adminSq = null;
    this.showDots = true;
    this.showCoords = true;
    this.animMs = 170;
    this.build();
  }

  build() {
    this.el.classList.add('board');
    this.el.innerHTML = '<div class="sqs"></div><div class="pcs"></div><div class="promo hidden"></div>';
    this.sqLayer = this.el.querySelector('.sqs');
    this.pcLayer = this.el.querySelector('.pcs');
    this.promoEl = this.el.querySelector('.promo');
    this.squares = new Map();
    for (let i = 0; i < 64; i++) {
      const d = document.createElement('div');
      d.className = 'sq';
      this.sqLayer.appendChild(d);
    }
    this.layout();
    this.el.addEventListener('pointerdown', e => this.down(e));
    this.el.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('pointermove', e => this.moveDrag(e), { passive: false });
    window.addEventListener('pointerup', e => this.up(e));
    window.addEventListener('pointercancel', () => this.cancelDrag());
  }

  // square name for grid index (0 = top-left as shown)
  sqAt(i) {
    const r = Math.floor(i / 8), c = i % 8;
    return this.orientation === 'w' ? FILES[c] + (8 - r) : FILES[7 - c] + (r + 1);
  }
  xy(sq) {
    const f = FILES.indexOf(sq[0]), rk = Number(sq[1]);
    return this.orientation === 'w' ? [f, 8 - rk] : [7 - f, rk - 1];
  }

  layout() {
    this.squares.clear();
    [...this.sqLayer.children].forEach((d, i) => {
      const sq = this.sqAt(i);
      const f = FILES.indexOf(sq[0]), rk = Number(sq[1]);
      d.className = 'sq ' + ((f + rk) % 2 === 0 ? 'dk' : 'lt');
      d.dataset.sq = sq;
      let html = '';
      if (this.showCoords) {
        const r = Math.floor(i / 8), c = i % 8;
        if (c === 0) html += `<span class="co rk">${sq[1]}</span>`;
        if (r === 7) html += `<span class="co fl">${sq[0]}</span>`;
      }
      d.innerHTML = html;
      this.squares.set(sq, d);
    });
    for (const [sq, p] of this.pieces) this.place(p, sq);
    this.paint();
  }

  setOrientation(c) { if (c !== this.orientation) { this.orientation = c; this.layout(); } }
  flip() { this.setOrientation(this.orientation === 'w' ? 'b' : 'w'); }
  setCoords(on) { this.showCoords = on; this.layout(); }

  place(p, sq) {
    const [x, y] = this.xy(sq);
    p.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  // show a position. opts: { lastMove:[from,to], check:sq, animate:bool }
  setPosition(fen, opts = {}) {
    const want = parseFen(fen);
    const animate = opts.animate !== false && this.pieces.size > 0;
    const old = new Map(this.pieces);
    const next = new Map();
    // 1. keep pieces that did not move
    for (const [sq, pc] of want) {
      const el = old.get(sq);
      if (el && el.dataset.pc === pc.color + pc.type) { next.set(sq, el); old.delete(sq); want.delete(sq); }
    }
    // 2. move pieces: prefer the last move's from-square, then the nearest piece of the same kind
    const from = opts.lastMove ? opts.lastMove[0] : null;
    for (const [sq, pc] of want) {
      const key = pc.color + pc.type;
      let best = null, bestD = 99;
      for (const [osq, el] of old) {
        if (el.dataset.pc !== key) continue;
        const d = osq === from ? -1 : Math.abs(FILES.indexOf(osq[0]) - FILES.indexOf(sq[0])) + Math.abs(osq[1] - sq[1]);
        if (d < bestD) { bestD = d; best = osq; }
      }
      if (best !== null && animate) {
        const el = old.get(best); old.delete(best);
        el.classList.toggle('anim', true);
        el.style.transitionDuration = this.animMs + 'ms';
        this.place(el, sq);
        next.set(sq, el); want.delete(sq);
      }
    }
    // promotion: a pawn that went away becomes the new piece — handled by fade below
    // 3. new pieces
    for (const [sq, pc] of want) {
      const el = document.createElement('div');
      el.className = 'pc';
      el.dataset.pc = pc.color + pc.type;
      el.style.backgroundImage = `url(${pieceSrc(pc.color, pc.type)})`;
      this.place(el, sq);
      this.pcLayer.appendChild(el);
      next.set(sq, el);
    }
    // 4. captured / gone pieces
    for (const [, el] of old) {
      if (animate) { el.classList.add('gone'); setTimeout(() => el.remove(), this.animMs + 40); }
      else el.remove();
    }
    this.pieces = next;
    this.lastMove = opts.lastMove || null;
    this.checkSq = opts.check || null;
    this.selected = null;
    this.hintSqs = [];
    this.paint();
  }

  setMovable(color) { this.movable = color; if (!color) this.deselect(); this.paint(); }
  setHint(sqs) { this.hintSqs = sqs || []; this.paint(); }
  setAdminSq(sq) { if (this.adminSq !== sq) { this.adminSq = sq; this.paint(); } }
  clearMarks() { if (this.marks.size) { this.marks.clear(); this.paint(); } }

  paint() {
    const dots = this.selected && this.showDots ? (this.opts.legalMoves ? this.opts.legalMoves(this.selected) : []) : [];
    const dotSet = new Map(dots.map(m => [m.to, true]));
    for (const [sq, d] of this.squares) {
      d.classList.toggle('last', !!this.lastMove && (this.lastMove[0] === sq || this.lastMove[1] === sq));
      d.classList.toggle('sel', this.selected === sq);
      d.classList.toggle('chk', this.checkSq === sq);
      d.classList.toggle('mark', this.marks.has(sq));
      d.classList.toggle('hint', this.hintSqs.includes(sq));
      d.classList.toggle('adm', this.adminSq === sq);
      const has = dotSet.has(sq);
      d.classList.toggle('dot', has && !this.pieces.has(sq));
      d.classList.toggle('cap', has && this.pieces.has(sq));
    }
  }

  sqFromPoint(x, y) {
    const r = this.el.getBoundingClientRect();
    const c = Math.floor((x - r.left) / (r.width / 8)), rw = Math.floor((y - r.top) / (r.height / 8));
    if (c < 0 || c > 7 || rw < 0 || rw > 7) return null;
    return this.sqAt(rw * 8 + c);
  }

  ownPiece(sq) {
    const el = this.pieces.get(sq);
    return el && this.movable && el.dataset.pc[0] === this.movable;
  }

  down(e) {
    if (!this.promoEl.classList.contains('hidden')) return;
    const sq = this.sqFromPoint(e.clientX, e.clientY);
    if (!sq) return;
    if (e.button === 0 && this.opts.adminClick && this.opts.adminClick(sq)) { e.preventDefault(); return; }
    if (e.button === 2) { // right click: mark a square red
      if (this.marks.has(sq)) this.marks.delete(sq); else this.marks.add(sq);
      this.paint(); return;
    }
    if (e.button !== 0) return;
    this.clearMarks();
    if (this.selected && this.selected !== sq && !this.ownPiece(sq)) {
      this.tryMove(this.selected, sq); return;
    }
    if (!this.ownPiece(sq)) { this.deselect(); return; }
    e.preventDefault();
    const wasSelected = this.selected === sq;
    this.selected = sq;
    this.paint();
    // start dragging
    const el = this.pieces.get(sq);
    const r = this.el.getBoundingClientRect();
    this.drag = { sq, el, startX: e.clientX, startY: e.clientY, moved: false, wasSelected, size: r.width / 8, rect: r };
    el.classList.remove('anim');
    el.classList.add('drag');
    this.dragTo(e.clientX, e.clientY);
    try { this.el.setPointerCapture(e.pointerId); } catch (err) {}
  }

  dragTo(x, y) {
    const d = this.drag; if (!d) return;
    const px = x - d.rect.left - d.size / 2, py = y - d.rect.top - d.size / 2;
    d.el.style.transform = `translate(${px}px, ${py}px)`;
    const over = this.sqFromPoint(x, y);
    for (const [s, el] of this.squares) el.classList.toggle('over', s === over && s !== d.sq);
  }

  moveDrag(e) {
    const d = this.drag; if (!d) return;
    if (Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 4) d.moved = true;
    e.preventDefault();
    this.dragTo(e.clientX, e.clientY);
  }

  up(e) {
    const d = this.drag; if (!d) return;
    this.drag = null;
    d.el.classList.remove('drag');
    for (const [, el] of this.squares) el.classList.remove('over');
    const to = this.sqFromPoint(e.clientX, e.clientY);
    if (to && to !== d.sq && d.moved) {
      this.place(d.el, d.sq);
      this.tryMove(d.sq, to, true);
      return;
    }
    this.place(d.el, d.sq);
    if (to === d.sq && d.wasSelected && !d.moved) this.deselect();
  }

  cancelDrag() {
    const d = this.drag; if (!d) return;
    this.drag = null; d.el.classList.remove('drag'); this.place(d.el, d.sq);
  }

  deselect() { if (this.selected) { this.selected = null; this.paint(); } }

  tryMove(from, to, dragged) {
    const legal = this.opts.legalMoves ? this.opts.legalMoves(from) : [];
    const moves = legal.filter(m => m.to === to);
    if (!moves.length) {
      if (this.ownPiece(to)) { this.selected = to; this.paint(); return; }
      if (dragged) this.opts.onIllegal?.();
      this.deselect(); return;
    }
    if (moves.some(m => m.promotion)) {
      if (this.opts.autoQueen && this.opts.autoQueen()) { this.finishMove(from, to, 'q', dragged); return; }
      this.askPromotion(from, to, dragged); return;
    }
    this.finishMove(from, to, undefined, dragged);
  }

  finishMove(from, to, promo, dragged) {
    this.selected = null;
    // move the piece right away so it feels instant
    const el = this.pieces.get(from);
    if (el) {
      const cap = this.pieces.get(to);
      if (cap && cap !== el) { cap.remove(); }
      this.pieces.delete(from);
      this.pieces.set(to, el);
      el.classList.toggle('anim', !dragged);
      el.style.transitionDuration = this.animMs + 'ms';
      this.place(el, to);
    }
    this.paint();
    this.opts.onMove?.(from, to, promo);
  }

  askPromotion(from, to, dragged) {
    const color = this.pieces.get(from).dataset.pc[0];
    const [x, y] = this.xy(to);
    const down = y === 0; // list grows downwards from the top edge
    this.promoEl.innerHTML = '';
    this.promoEl.style.left = (x * 12.5) + '%';
    this.promoEl.style.top = down ? '0' : 'auto';
    this.promoEl.style.bottom = down ? 'auto' : '0';
    this.promoEl.classList.toggle('up', !down);
    for (const t of ['q', 'n', 'r', 'b']) {
      const b = document.createElement('button');
      b.className = 'pp';
      b.style.backgroundImage = `url(${pieceSrc(color, t)})`;
      b.setAttribute('aria-label', { q: 'Queen', n: 'Knight', r: 'Rook', b: 'Bishop' }[t]);
      b.onpointerdown = ev => { ev.stopPropagation(); this.closePromotion(); this.finishMove(from, to, t, dragged); };
      this.promoEl.appendChild(b);
    }
    const x2 = document.createElement('button');
    x2.className = 'pp px'; x2.textContent = '✕'; x2.setAttribute('aria-label', 'Cancel');
    x2.onpointerdown = ev => { ev.stopPropagation(); this.closePromotion(); this.deselect(); };
    this.promoEl.appendChild(x2);
    this.promoEl.classList.remove('hidden');
    this.el.classList.add('promoting');
  }

  closePromotion() { this.promoEl.classList.add('hidden'); this.el.classList.remove('promoting'); }
}
