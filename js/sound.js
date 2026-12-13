// Small sound effects made with Web Audio (no sound files needed).
let ctx = null;
let on = true;
export const setSound = v => { on = v; };

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// a short wooden "knock"
function knock(t0, freq, gain, len) {
  const a = ac(); if (!a) return;
  const n = Math.floor(a.sampleRate * len);
  const buf = a.createBuffer(1, n, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 6);
  const src = a.createBufferSource(); src.buffer = buf;
  const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 3.5;
  const g = a.createGain(); g.gain.value = gain;
  src.connect(bp).connect(g).connect(a.destination);
  src.start(a.currentTime + t0);
  // a little body to the knock
  const o = a.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(freq / 4, a.currentTime + t0);
  o.frequency.exponentialRampToValueAtTime(freq / 8, a.currentTime + t0 + len);
  const og = a.createGain(); og.gain.setValueAtTime(gain * 0.5, a.currentTime + t0);
  og.gain.exponentialRampToValueAtTime(0.001, a.currentTime + t0 + len);
  o.connect(og).connect(a.destination); o.start(a.currentTime + t0); o.stop(a.currentTime + t0 + len + 0.02);
}

function tone(t0, freq, len, gain = 0.12, type = 'sine') {
  const a = ac(); if (!a) return;
  const o = a.createOscillator(); o.type = type; o.frequency.value = freq;
  const g = a.createGain();
  const t = a.currentTime + t0;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + len + 0.05);
}

export const SFX = {
  move() { if (on) knock(0, 1400, 0.9, 0.07); },
  capture() { if (on) { knock(0, 1100, 1.2, 0.09); knock(0.035, 1700, 0.6, 0.06); } },
  castle() { if (on) { knock(0, 1400, 0.8, 0.07); knock(0.1, 1300, 0.8, 0.07); } },
  check() { if (on) { knock(0, 1500, 0.9, 0.07); tone(0.02, 880, 0.18, 0.07, 'triangle'); } },
  start() { if (on) { tone(0, 523, 0.18); tone(0.12, 784, 0.28); } },
  end() { if (on) { tone(0, 784, 0.2); tone(0.15, 659, 0.2); tone(0.3, 523, 0.4); } },
  win() { if (on) { tone(0, 523, 0.15); tone(0.12, 659, 0.15); tone(0.24, 784, 0.15); tone(0.36, 1047, 0.45); } },
  right() { if (on) { tone(0, 880, 0.12, 0.1); tone(0.09, 1319, 0.3, 0.1); } },
  wrong() { if (on) { tone(0, 220, 0.25, 0.12, 'square'); } },
  illegal() { if (on) tone(0, 160, 0.12, 0.08, 'square'); },
  tick() { if (on) tone(0, 1200, 0.05, 0.05); },
  click() { if (on) knock(0, 2200, 0.35, 0.03); },
  unlock() { ac(); },
};

// pick the right sound for a chess.js move object
export function moveSound(mv, inCheck) {
  if (mv && mv.edit) return SFX.right();
  if (inCheck) return SFX.check();
  if (mv.flags && (mv.flags.includes('k') || mv.flags.includes('q'))) return SFX.castle();
  if (mv.captured) return SFX.capture();
  SFX.move();
}
