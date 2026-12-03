/* paint.js — 筆: painting by finger, kept as strokes. Every stroke is stored
   (where the finger went, which way of painting, its size and strength), and
   the picture is painted again from them, so the faders under the picture
   (量, 伸び, 櫛の目, 乱れ, 太さ) change every stroke already made. While a
   stroke is being drawn only its new dabs are painted.
   Ways of painting:
   ぼかす  soften under the brush
   伸ばす  carry the colour along, like a finger through wet paint
   混ぜる  carry it and turn it, so colours swirl into each other
   櫛      many small teeth drag at once: regular parallel lines
   刻む    the drag catches and releases at a steady interval: dashes
   かすれ  a dry brush: the drag breaks into uneven fibres */
(() => {
'use strict';
const { clamp, hash } = E;
const PMODES = ['blur', 'smear', 'mix', 'comb', 'chop', 'dry'];
const PNAME = { blur: 'ぼかす', smear: '伸ばす', mix: '混ぜる', comb: '櫛', chop: '刻む', dry: 'かすれ' };
function vn(x, y, s) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (i, j) => hash(i * 7919 + s, j * 104729 + s * 31);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v;
}

/* one brush (or one tooth of the comb) with the paint it carries */
function brush(R) {
  const Rc = Math.max(1, Math.ceil(R)), n = 2 * Rc + 1;
  return { R, Rc, n, car: null };
}
function pickUp(b, buf, W, H, cx, cy) {
  const { Rc, n } = b, car = new Float32Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = clamp(cx + i - Rc, 0, W - 1), y = clamp(cy + j - Rc, 0, H - 1), p = (y * W + x) * 4, q = (j * n + i) * 4;
    car[q] = buf[p]; car[q + 1] = buf[p + 1]; car[q + 2] = buf[p + 2]; car[q + 3] = buf[p + 3];
  }
  b.car = car;
}
/* lay down what the brush carries and take up what is there */
function smearDab(b, buf, W, H, cx, cy, k, keep, mask) {
  if (!b.car) pickUp(b, buf, W, H, cx, cy);
  const { R, Rc, n, car } = b, R2 = R * R;
  for (let j = -Rc; j <= Rc; j++) {
    const y = cy + j; if (y < 0 || y >= H) continue;
    for (let i = -Rc; i <= Rc; i++) {
      const x = cx + i; if (x < 0 || x >= W) continue;
      const d2 = (i * i + j * j) / R2; if (d2 >= 1) continue;
      let w = (1 - d2) * (1 - d2) * k; if (mask) w *= mask(i, j); if (w <= 0) continue;
      if (w > 1) w = 1;
      const p = (y * W + x) * 4, q = ((j + Rc) * n + (i + Rc)) * 4;
      for (let c = 0; c < 4; c++) { const cv = buf[p + c], cr = car[q + c]; buf[p + c] = cv + (cr - cv) * w; car[q + c] = cr + (cv - cr) * (1 - keep); }
    }
  }
}
function turnCarried(b, ang, settle) {
  const { Rc, n, car } = b; if (!car) return;
  const out = new Float32Array(car.length), c = Math.cos(ang), s = Math.sin(ang), m = [0, 0, 0, 0];
  for (let q = 0; q < car.length; q += 4) for (let ch = 0; ch < 4; ch++) m[ch] += car[q + ch];
  for (let ch = 0; ch < 4; ch++) m[ch] /= car.length / 4;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i - Rc, y = j - Rc, sx = clamp(Math.round(c * x + s * y) + Rc, 0, n - 1), sy = clamp(Math.round(-s * x + c * y) + Rc, 0, n - 1), q = (j * n + i) * 4, r = (sy * n + sx) * 4;
    for (let ch = 0; ch < 4; ch++) out[q + ch] = car[r + ch] + (m[ch] - car[r + ch]) * settle;
  }
  b.car = out;
}
function blurDab(buf, W, H, cx, cy, R, k) {
  const Rc = Math.ceil(R), R2 = R * R, o = Math.max(1, Math.round(R * 0.14));
  for (let j = -Rc; j <= Rc; j++) {
    const y = cy + j; if (y < 0 || y >= H) continue;
    for (let i = -Rc; i <= Rc; i++) {
      const x = cx + i; if (x < 0 || x >= W) continue;
      const d2 = (i * i + j * j) / R2; if (d2 >= 1) continue;
      const w = Math.min(1, (1 - d2) * (1 - d2) * k * 0.85), p = (y * W + x) * 4;
      const xa = Math.max(0, x - o), xb = Math.min(W - 1, x + o), ya = Math.max(0, y - o), yb = Math.min(H - 1, y + o);
      const P = [p, (y * W + xa) * 4, (y * W + xb) * 4, (ya * W + x) * 4, (yb * W + x) * 4, (ya * W + xa) * 4, (ya * W + xb) * 4, (yb * W + xa) * 4, (yb * W + xb) * 4];
      for (let c = 0; c < 4; c++) { let s = 0; for (const t of P) s += buf[t + c]; buf[p + c] += (s / 9 - buf[p + c]) * w; }
    }
  }
}

/* the state of the stroke being painted: brushes, position along it */
function startStroke(s, p, Lb, si) {
  const R = Math.max(1.2, s.r * p.width * Lb);
  const st = { s, R, si, t: 0, lx: null, ly: null, rest: 0, brushes: [], dir: [1, 0], step: Math.max(1, R * 0.2) };
  if (s.m === 'comb') {
    // the teeth must be laid closer than they are wide, or the lines break into dots
    const n = Math.round(3 + p.teeth * 21), rt = Math.max(1.6, R / n * 0.55);
    st.step = Math.max(0.7, rt * 0.45);
    for (let q = 0; q < n; q++) { const b = brush(rt); b.off = ((q + 0.5) / n - 0.5) * 2 * R; b.skip = hash(si * 64 + q, 301) < p.jit * 0.35; b.wob = hash(si * 64 + q, 302); st.brushes.push(b); }
  } else st.brushes.push(brush(R));
  return st;
}
function dab(st, buf, W, H, x, y, p) {
  const s = st.s, R = st.R, k = Math.min(1.4, s.k * p.amt), keep = clamp(0.5 + 0.24 * p.len, 0, 0.985);
  // 乱れ: the path wanders and the pressure wavers
  const j1 = (vn(st.t * 0.05, 0.5, st.si) - 0.5) * 2, j2 = vn(st.t * 0.11, 3.5, st.si);
  const px = -st.dir[1], py = st.dir[0];
  x += px * j1 * R * 0.6 * p.jit; y += py * j1 * R * 0.6 * p.jit;
  const kk = k * (1 - p.jit * 0.6 * j2);
  const cx = Math.round(x), cy = Math.round(y);
  if (s.m === 'blur') blurDab(buf, W, H, cx, cy, R, kk);
  else if (s.m === 'smear') smearDab(st.brushes[0], buf, W, H, cx, cy, kk, keep);
  else if (s.m === 'mix') { const b = st.brushes[0]; smearDab(b, buf, W, H, cx, cy, kk, keep * 0.92); turnCarried(b, 0.22 * kk * (st.si % 2 ? 1 : -1), 0.03); }
  else if (s.m === 'comb') {
    for (const b of st.brushes) {
      if (b.skip) continue;
      const w = (b.wob - 0.5) * p.jit * R * 0.25 * Math.sin(st.t * 0.07 + b.wob * 6);
      smearDab(b, buf, W, H, Math.round(x + px * (b.off + w)), Math.round(y + py * (b.off + w)), Math.min(1.5, kk * 1.5), Math.min(0.99, 0.88 + 0.05 * p.len));
    }
  } else if (s.m === 'chop') {
    // catch and release: a dash, then a gap, at a steady beat (櫛の目 sets it)
    const period = R * (0.8 + (1 - p.teeth) * 3), ph = (st.t % period) / period, b = st.brushes[0];
    if (ph < 0.55 - p.jit * 0.25 * j2) smearDab(b, buf, W, H, cx, cy, Math.min(1.4, kk * 1.3), keep);
    else b.car = null;
  } else if (s.m === 'dry') {
    const al = st.t, sd = st.si * 13 + 5, thr = 0.44 - 0.25 * kk + p.jit * 0.15;
    const mask = (i, jj) => { const a = al + i * st.dir[0] + jj * st.dir[1], c = i * px + jj * py; const v = vn(a * 0.012, c * 0.42, sd) * 0.75 + vn(a * 0.05, c * 1.3, sd + 1) * 0.25; return clamp((v - thr) * 8, 0, 1); };
    smearDab(st.brushes[0], buf, W, H, cx, cy, Math.min(1.5, kk * 1.5), Math.min(0.99, keep + 0.12), mask);
  }
}
/* paint the points from index i of stroke s, dabs every R/5 along the way */
function advance(st, buf, W, H, p, Lb, from) {
  const P = st.s.pts, step = st.step;
  for (let i = from; i < P.length; i += 2) {
    const x = P[i] * Lb, y = P[i + 1] * Lb;
    if (st.lx === null) { st.lx = x; st.ly = y; if (st.s.m === 'blur') dab(st, buf, W, H, x, y, p); continue; }
    let dx = x - st.lx, dy = y - st.ly, D = Math.hypot(dx, dy);
    if (D < 1e-6) { if (st.s.m === 'blur' || st.s.m === 'mix') dab(st, buf, W, H, x, y, p); continue; }
    dx /= D; dy /= D; st.dir = [dx, dy];
    let t = step - st.rest;
    while (t <= D) { st.t += step; dab(st, buf, W, H, st.lx + dx * t, st.ly + dy * t, p); t += step; }
    st.rest = D - (t - step);
    st.lx = x; st.ly = y;
  }
  return P.length;
}

E.register('paint', {
  name: '筆', group: 'form', from: '指で描く',
  note: '「筆」の道具で絵をなぞると、選んだ塗り方でぼかし・伸ばし・混ぜ・櫛・刻み・かすれが入ります。なぞった跡は残してあるので、下のフェーダーを動かすと、もう描いた筆跡ぜんぶが一緒に変わります。',
  params: [['amt', '量', 0, 2, 1], ['len', '伸び', 0, 2, 1], ['teeth', '櫛の目', 0, 1, 0.4], ['jit', '乱れ', 0, 1, 0.25], ['width', '太さ', 0.3, 3, 1, { log: 1 }]],
  modes: PMODES,
}, (fx, src, W, H) => {
  if (!fx.strokes.length || fx.p.amt <= 0) return src;
  const p = fx.p, Lb = Math.max(W, H), key = W + 'x' + H + JSON.stringify(p) + ':' + (fx.__reset || 0);
  let S = fx.__P;
  if (!S || S.src !== src || S.key !== key) S = fx.__P = { src, key, buf: new Uint8ClampedArray(src), si: 0, pi: 0, st: null };
  const strokes = fx.strokes;
  while (S.si < strokes.length) {
    const s = strokes[S.si];
    if (!S.st) S.st = startStroke(s, p, Lb, S.si);
    S.pi = advance(S.st, S.buf, W, H, p, Lb, S.pi);
    if (S.si === strokes.length - 1) break;
    S.si++; S.pi = 0; S.st = null;
  }
  return new Uint8ClampedArray(S.buf);
});
Object.assign(E, { PMODES, PNAME });
})();
