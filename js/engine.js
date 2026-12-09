// Stockfish (runs in a Web Worker) for the computer opponents and hints.
export class Engine {
  constructor() {
    this.ready = null;
    this.worker = null;
    this.listeners = [];
    this.busy = Promise.resolve();
  }

  start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      try {
        this.worker = new Worker('vendor/stockfish/stockfish-19-lite-single.js');
      } catch (e) { reject(e); return; }
      this.worker.onmessage = ev => {
        const line = typeof ev.data === 'string' ? ev.data : String(ev.data);
        for (const l of [...this.listeners]) l(line);
      };
      this.worker.onerror = e => reject(e);
      this.wait(l => l === 'uciok').then(() => { this.send('setoption name Hash value 16'); return this.isReady(); }).then(resolve, reject);
      this.send('uci');
    });
    return this.ready;
  }

  send(cmd) { this.worker.postMessage(cmd); }
  wait(pred) {
    return new Promise(res => {
      const lines = [];
      const f = line => { lines.push(line); if (pred(line)) { this.listeners = this.listeners.filter(x => x !== f); res(lines); } };
      this.listeners.push(f);
    });
  }
  isReady() { const p = this.wait(l => l === 'readyok'); this.send('isready'); return p; }

  newGame() { return this.run(async () => { this.send('ucinewgame'); await this.isReady(); }); }

  // run engine jobs one at a time
  run(job) {
    const p = this.busy.then(() => this.start()).then(job);
    this.busy = p.catch(() => {});
    return p;
  }

  // opts: { skill (0-20), elo, depth, movetime, multipv }
  // returns { best, lines: [{ pv, cp, mate }] }
  analyse(fen, opts = {}) {
    return this.run(async () => {
      const set = (k, v) => this.send(`setoption name ${k} value ${v}`);
      set('MultiPV', opts.multipv || 1);
      if (opts.elo) { set('UCI_LimitStrength', 'true'); set('UCI_Elo', opts.elo); }
      else { set('UCI_LimitStrength', 'false'); }
      set('Skill Level', opts.skill ?? 20);
      await this.isReady();
      this.send('position fen ' + fen);
      let go = 'go';
      if (opts.depth) go += ' depth ' + opts.depth;
      if (opts.movetime) go += ' movetime ' + opts.movetime;
      if (!opts.depth && !opts.movetime) go += ' depth 12';
      const done = this.wait(l => l.startsWith('bestmove'));
      this.send(go);
      const lines = await done;
      const byPv = {};
      for (const l of lines) {
        if (!l.startsWith('info') || !l.includes(' pv ')) continue;
        const k = Number((l.match(/ multipv (\d+)/) || [0, 1])[1]);
        const m = l.match(/ score (cp|mate) (-?\d+)/);
        if (!m) continue;
        byPv[k] = { pv: l.split(' pv ')[1].trim().split(/\s+/), [m[1]]: Number(m[2]) };
      }
      const best = lines[lines.length - 1].split(' ')[1];
      return { best: best && best !== '(none)' ? best : null, lines: Object.keys(byPv).sort().map(k => byPv[k]) };
    });
  }

  stop() { if (this.worker) this.send('stop'); }
}
