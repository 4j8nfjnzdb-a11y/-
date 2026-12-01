/* macro.js — the board's plan: how three layers move together. A throw of
   the die (its number n) fixes, for each of the three layers, which way it
   breaks up (溶け, ぼかし, 線, 粒) and along which curve, and how it moves
   (ずれ, 大きさ, 回転). The finger on the board then reads all of them at
   once: across is 動き (where on the curves), up is 振れ幅 (how far). The
   same throw always gives the same plan; throwing again glides to the next. */
(() => {
'use strict';
const { hash } = E;
const BEH = ['melt', 'blur', 'line', 'grain'], TR = ['dx', 'dy', 'scale', 'rot'];
const NAME = { melt: '溶け', blur: 'ぼかし', line: '線', grain: '粒', dx: '横ずれ', dy: '縦ずれ', scale: '大きさ', rot: '回転' };
const ARCH = ['交差', '波', '段', '同調', '追いかけ', '反転'];
const SYM = { up: '↗', down: '↘', peak: '⌒', wave: '∿', step: '⎍' };
function plan(n) {
  const H = (k) => hash(n * 31 + 7, k);
  const arche = Math.floor(H(1) * ARCH.length);
  const perm = BEH.slice().sort((a, b) => H(10 + BEH.indexOf(a)) - H(10 + BEH.indexOf(b)));
  const L = [0, 1, 2].map((li) => {
    const p = { curves: [], ang: H(20 + li) * Math.PI, seed: H(30 + li) * 10 };
    let k = 'up', c = 0.5, f = 1;
    if (arche === 0) k = ['up', 'down', 'peak'][li];
    else if (arche === 1) { k = 'wave'; f = li + 1; c = H(41 + li); }
    else if (arche === 2) { k = 'step'; c = [0.3, 0.5, 0.7][li]; }
    else if (arche === 3) k = 'up';
    else if (arche === 4) { k = 'peak'; c = [0.25, 0.5, 0.75][li]; }
    else k = ['up', 'down', 'wave'][li];
    p.curves.push({ d: perm[li], k, a: 0.8 + 0.2 * H(50 + li), c, f });
    const kinds = ['wave', 'up', 'down', 'peak'];
    p.curves.push({ d: TR[Math.floor(H(40 + li) * 4)], k: kinds[Math.floor(H(60 + li) * 4)], a: 0.3 + 0.5 * H(70 + li), c: 0.2 + 0.6 * H(90 + li), f: 1 + Math.floor(H(80 + li) * 3) });
    if (H(100 + li) < 0.6) p.curves.push({ d: perm[3], k: kinds[Math.floor(H(110 + li) * 4)], a: 0.25 + 0.3 * H(120 + li), c: 0.2 + 0.6 * H(130 + li), f: 1 + Math.floor(H(140 + li) * 2) });
    return p;
  });
  return { n, arche, L };
}
function shape(cu, x) {
  if (cu.k === 'up') return x;
  if (cu.k === 'down') return 1 - x;
  if (cu.k === 'peak') return Math.exp(-(((x - cu.c) / 0.2) ** 2));
  if (cu.k === 'wave') return 0.5 + 0.5 * Math.sin(2 * Math.PI * (cu.f * x + cu.c));
  const t = Math.min(1, Math.max(0, (x - cu.c + 0.015) / 0.03)); return t * t * (3 - 2 * t);
}
/* the values each of the three layers gets at (x, y) */
function values(P, x, y) {
  return P.L.map((p) => {
    const v = { melt: 0, blur: 0, line: 0, grain: 0, dx: 0, dy: 0, scale: 1, rot: 0, fade: 0, ang: p.ang, seed: p.seed };
    for (const cu of p.curves) {
      const s = shape(cu, x), a = y * cu.a;
      if (cu.d === 'dx' || cu.d === 'dy') v[cu.d] += a * (2 * s - 1) * 0.14;
      else if (cu.d === 'scale') v.scale *= 1 + a * (2 * s - 1) * 0.45;
      else if (cu.d === 'rot') v.rot += a * (2 * s - 1) * 0.7;
      else v[cu.d] = Math.min(1, v[cu.d] + a * s);
    }
    v.ang += x * 0.6 * y;
    return v;
  });
}
function mixValues(A, B, t) {
  return A.map((a, i) => { const b = B[i], o = {}; for (const k in a) o[k] = a[k] + (b[k] - a[k]) * t; return o; });
}
function describe(P) {
  return { arche: ARCH[P.arche], layers: P.L.map((p) => p.curves.map((cu) => NAME[cu.d] + ' ' + SYM[cu.k]).join('・')) };
}
Object.assign(E, { macroPlan: plan, macroValues: values, macroMix: mixValues, macroDescribe: describe });
})();
