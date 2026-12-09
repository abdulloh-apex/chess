// Puzzles: each one is { id, fen, moves:[uci...], rating, themes }.
// moves[0] is the opponent's move that sets up the puzzle; then you and the opponent take turns.
let list = null;

export async function loadPuzzles() {
  if (list) return list;
  const r = await fetch('data/puzzles.json');
  const raw = await r.json();
  list = raw.map((p, i) => ({ id: p[0], fen: p[1], moves: p[2].split(' '), rating: p[3], themes: p[4] ? p[4].split(' ') : [] }));
  return list;
}

// a puzzle close to your rating that you have not seen lately
export function pickPuzzle(rating, seen) {
  const recent = new Set(seen.slice(-Math.min(seen.length, Math.max(0, list.length - 10))));
  let pool = [];
  for (let w = 100; w <= 2000 && pool.length < 6; w += 100) {
    pool = list.filter(p => !recent.has(p.id) && Math.abs(p.rating - rating) <= w);
  }
  if (!pool.length) pool = list.filter(p => !recent.has(p.id));
  if (!pool.length) pool = list;
  return pool[Math.floor(Math.random() * pool.length)];
}

const dayNumber = d => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
export const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

// everyone gets the same puzzle on the same day
export function dailyPuzzle() {
  const pool = list.filter(p => p.rating >= 900 && p.rating <= 1700);
  const use = pool.length ? pool : list;
  const n = dayNumber(new Date());
  return use[(n * 7919) % use.length];
}

export function themeName(t) {
  return ({ mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', mateIn4: 'Mate in 4', mateIn5: 'Mate in 5',
    advantage: 'Win material', oneMove: 'One move', mate: 'Checkmate' })[t] || t;
}
