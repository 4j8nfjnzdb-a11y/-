/* streams.js — behaviours from the sound apps (Tategoto, Mebuki), moved onto
   pictures. Sound is one line in time; a picture is not. So most devices here
   first decide what "time" is for the picture: the layer is divided into cells,
   the cells are read in an order (rows, snake, columns, a Hilbert curve, or by
   brightness), the sound process runs along that line, and the cells are
   written back where they came from. Cells move whole, so the photograph's
   grain inside them stays sharp, and because the grid is counted in cells
   rather than pixels the preview and the full-size export behave alike.
   Nothing here uses random numbers: every "chance" is a hash of the segment's
   index, so the same values give the same picture. */
(() => {
'use strict';
const { clamp } = E;
const TAU = Math.PI * 2;
function hash(a, b) {
  let x = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

/* ---------------- cells and reading orders ---------------- */
const ORDERS = [['row', '行'], ['snake', '蛇行'], ['col', '列'], ['hil', 'ヒルベルト'], ['lum', '明るさ順']];
function grid(W, H, R) {
  const Lb = Math.max(W, H);
  const Rw = clamp(Math.round(R * W / Lb), 1, W), Rh = clamp(Math.round(R * H / Lb), 1, H);
  const xs = new Int32Array(Rw + 1), ys = new Int32Array(Rh + 1);
  for (let i = 0; i <= Rw; i++) xs[i] = Math.floor(i * W / Rw);
  for (let i = 0; i <= Rh; i++) ys[i] = Math.floor(i * H / Rh);
  return { Rw, Rh, C: Rw * Rh, xs, ys };
}
const ordCache = new Map();
function geomOrder(kind, g) {
  const key = kind + g.Rw + 'x' + g.Rh;
  let o = ordCache.get(key);
  if (o) return o;
  const { Rw, Rh, C } = g;
  o = new Int32Array(C);
  if (kind === 'snake') { let k = 0; for (let y = 0; y < Rh; y++) for (let x = 0; x < Rw; x++) o[k++] = y * Rw + (y & 1 ? Rw - 1 - x : x); }
  else if (kind === 'col') { let k = 0; for (let x = 0; x < Rw; x++) for (let y = 0; y < Rh; y++) o[k++] = y * Rw + x; }
  else if (kind === 'hil') {
    let n = 1; while (n < Math.max(Rw, Rh)) n <<= 1;
    let k = 0;
    for (let d = 0; d < n * n && k < C; d++) {
      let x = 0, y = 0, t = d;
      for (let s = 1; s < n; s <<= 1) {
        const rx = 1 & (t >> 1), ry = 1 & (t ^ rx);
        if (ry === 0) { if (rx === 1) { x = s - 1 - x; y = s - 1 - y; } const q = x; x = y; y = q; }
        x += s * rx; y += s * ry; t >>= 2;
      }
      if (x < Rw && y < Rh) o[k++] = y * Rw + x;
    }
  } else for (let i = 0; i < C; i++) o[i] = i;
  if (ordCache.size > 12) ordCache.delete(ordCache.keys().next().value);
  ordCache.set(key, o);
  return o;
}
/* brightness of each cell, sampled on a small lattice inside it */
function cellLum(src, W, g) {
  const out = new Uint8Array(g.C);
  for (let cy = 0; cy < g.Rh; cy++) for (let cx = 0; cx < g.Rw; cx++) {
    const x0 = g.xs[cx], x1 = g.xs[cx + 1], y0 = g.ys[cy], y1 = g.ys[cy + 1];
    let s = 0, n = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const x = x0 + (((x1 - x0) * (2 * i + 1)) / 6 | 0), y = y0 + (((y1 - y0) * (2 * j + 1)) / 6 | 0), p = (y * W + x) * 4;
      s += lum(src, p); n++;
    }
    out[cy * g.Rw + cx] = Math.round(s / n);
  }
  return out;
}
function orderFor(kind, g, src, W) {
  if (kind !== 'lum') return geomOrder(kind, g);
  const L = cellLum(src, W, g), cnt = new Int32Array(257);
  for (let i = 0; i < g.C; i++) cnt[L[i] + 1]++;
  for (let v = 0; v < 256; v++) cnt[v + 1] += cnt[v];
  const o = new Int32Array(g.C);
  for (let i = 0; i < g.C; i++) o[cnt[L[i]]++] = i;
  return o;
}
/* copy cell sc of src into cell tc of dst (nearest, optionally mirrored) */
function copyCell(src, dst, W, g, sc, tc, flip, vert) {
  const sx0 = g.xs[sc % g.Rw], sx1 = g.xs[sc % g.Rw + 1], sy0 = g.ys[(sc / g.Rw) | 0], sy1 = g.ys[((sc / g.Rw) | 0) + 1];
  const tx0 = g.xs[tc % g.Rw], tx1 = g.xs[tc % g.Rw + 1], ty0 = g.ys[(tc / g.Rw) | 0], ty1 = g.ys[((tc / g.Rw) | 0) + 1];
  const sw = sx1 - sx0, sh = sy1 - sy0, tw = tx1 - tx0, th = ty1 - ty0;
  for (let y = ty0; y < ty1; y++) {
    let v = ((y - ty0) * sh / th) | 0; if (flip && vert) v = sh - 1 - v;
    const sr = (sy0 + v) * W;
    for (let x = tx0; x < tx1; x++) {
      let u = ((x - tx0) * sw / tw) | 0; if (flip && !vert) u = sw - 1 - u;
      const s = (sr + sx0 + u) * 4, d = (y * W + x) * 4;
      dst[d] = src[s]; dst[d + 1] = src[s + 1]; dst[d + 2] = src[s + 2]; dst[d + 3] = src[s + 3];
    }
  }
}
/* write cells back: map[i] is the reading position whose cell lands at
   reading position i (-1 leaves it empty) */
function clearCell(dst, W, g, tc) {
  const x0 = g.xs[tc % g.Rw], x1 = g.xs[tc % g.Rw + 1], y0 = g.ys[(tc / g.Rw) | 0], y1 = g.ys[((tc / g.Rw) | 0) + 1];
  for (let y = y0; y < y1; y++) dst.fill(0, (y * W + x0) * 4, (y * W + x1) * 4);
}
function remap(src, W, H, c) {
  const dst = new Uint8ClampedArray(src), { g, ord, map, flip, vert } = c;
  for (let i = 0; i < c.C; i++) { const s = map[i]; if (s >= 0) copyCell(src, dst, W, g, ord[s], ord[i], flip[i], vert); else clearCell(dst, W, g, ord[i]); }
  return dst;
}
const wrapC = (s, C) => ((s % C) + C) % C;
/* the device works only on the stretch [from, to) of the reading line, like
   the dragged range in Tategoto: with 明るさ順 that is a band of tones, with
   ヒルベルト one region of the picture, with 行 a band of rows */
const ctx = (fx, src, W, H) => {
  const g = grid(W, H, fx.p.R), kind = (fx.o && fx.o.ord) || 'row', full = orderFor(kind, g, src, W);
  let a = Math.round(clamp(Math.min(fx.p.from, fx.p.to), 0, 1) * g.C), b = Math.round(clamp(Math.max(fx.p.from, fx.p.to), 0, 1) * g.C);
  if (b - a < 1) { b = Math.min(g.C, a + 1); a = b - 1; }
  const ord = full.subarray(a, b), C = b - a;
  return { g, C, ord, vert: kind === 'col', map: new Int32Array(C), flip: new Uint8Array(C) };
};
const RES = ['R', '粗さ', 16, 1024, 160, { log: 1, int: 1 }];
const RANGE = [['from', '範囲の始め', 0, 1, 0], ['to', '範囲の終わり', 0, 1, 1]];

/* ---------------- 撹乱 ← Tategoto: Perturbation ---------------- */
E.register('perturb', {
  name: '撹乱', from: 'Tategoto「撹乱」から', group: 'sound',
  note: '一列に読んだマスを断片ごとに区切り、断片ごとに別の場所へ跳びます。跳ぶたびに読む速さ（音程）と向きも変わります。',
  params: [RES, ...RANGE, ['seg', '断片', 1, 8192, 48, { log: 1, int: 1 }], ['jump', '跳ぶ', 0, 1, 0.2], ['range', '距離', 0, 1, 0.12], ['pitch', '音程', 0, 24, 4, { unit: 'st' }], ['rev', '逆向き', 0, 1, 0.2]],
  opts: { ord: 'lum' },
}, (fx, src, W, H) => {
  const p = fx.p, c = ctx(fx, src, W, H), C = c.C;
  let i = 0, k = 0, hp = 0, rr = 1;
  while (i < C) {
    const L = Math.max(1, Math.round(p.seg * (0.5 + hash(k, 1))));
    let r = Math.abs(rr) || 1;
    if (hash(k, 2) < p.jump) { hp = i + (hash(k, 3) * 2 - 1) * p.range * C; r = Math.pow(2, (hash(k, 4) * 2 - 1) * p.pitch / 12); }
    rr = hash(k, 5) < p.rev ? -r : r;
    for (let j = 0; j < L && i < C; j++, i++) { c.map[i] = wrapC(Math.floor(hp), C); c.flip[i] = rr < 0 ? 1 : 0; hp += rr; }
    k++;
  }
  return remap(src, W, H, c);
});

/* ---------------- 解体と蘇生 ← Tategoto: Eviscerator Reanimator ---------------- */
E.register('evisc', {
  name: '解体と蘇生', from: 'Tategoto「解体と蘇生」から', group: 'sound',
  note: '一列に読んだ層を等分に切り分け、順番を入れ替え、逆さにし、同じ切片を繰り返して組み直します。ヒルベルトで 4・16・64 に切ると、正方形の区画ごとに組み替わります。',
  params: [RES, ...RANGE, ['n', '切片', 2, 1024, 16, { log: 1, int: 1 }], ['chaos', '撹拌', 0, 1, 0.3], ['rev', '逆さ', 0, 1, 0.2], ['stut', '反復', 0, 1, 0.15]],
  opts: { ord: 'hil' },
}, (fx, src, W, H) => {
  const p = fx.p, c = ctx(fx, src, W, H), C = c.C, ns = clamp(Math.round(p.n), 2, C), sl = C / ns;
  let last = -1;
  for (let j = 0; j < ns; j++) {
    let k;
    if (j === 0) k = 0; else if (hash(j, 1) < p.stut) k = last; else if (hash(j, 2) < p.chaos) k = Math.floor(hash(j, 3) * ns); else k = (last + 1) % ns;
    last = k;
    const rv = hash(j, 4) < p.rev, o0 = Math.round(j * sl), o1 = Math.round((j + 1) * sl), s0 = Math.round(k * sl), s1 = Math.round((k + 1) * sl), sn = Math.max(1, s1 - s0);
    for (let i = o0; i < o1; i++) { const u = Math.floor((i - o0) * sn / (o1 - o0)); c.map[i] = rv ? s1 - 1 - u : s0 + u; c.flip[i] = rv ? 1 : 0; }
  }
  return remap(src, W, H, c);
});

/* ---------------- 太陽を呑み込む蛇 ← Tategoto: Ouroboros ----------------
   Two read heads cross the recent past backwards; whole stretches of the line
   are replaced by what they read, and what was written is what is read next
   (呑み込み). Nothing is averaged, so feeding it back makes it break up, not
   blur. */
E.register('ouro', {
  name: '太陽を呑み込む蛇', from: 'Tategoto「太陽を呑み込む蛇」から', group: 'sound',
  note: '一列に読んだ層の、少し前の部分を逆向きに読み返し、ひと続きの区間ごとにそれで置き換えます。呑み込みを上げると、置き換えた結果がまた読み返され、過去が折り重なっていきます。',
  params: [RES, ...RANGE, ['cyc', '周期', 2, 20000, 600, { log: 1, int: 1 }], ['pitch', '逆行の音程', -24, 12, 0, { int: 1, unit: 'st' }], ['fb', '呑み込み', 0, 1, 0.5], ['mix', '置き換え', 0, 1, 0.45]],
  opts: { ord: 'snake' },
}, (fx, src, W, H) => {
  const p = fx.p, c = ctx(fx, src, W, H), C = c.C;
  const cyc = Math.max(2, p.cyc), D = Math.min(cyc * (1 + Math.pow(2, p.pitch / 12)), Math.max(1, C - 2));
  const run = Math.max(1, Math.round(cyc * 0.25)), run2 = Math.max(1, Math.round(cyc * 0.37));
  // reading position each cell takes (or -1 = keep its own), and whether the
  // cell it reads had itself been replaced (then it reads that replacement)
  const take = new Int32Array(C).fill(-1);
  let ph = 0;
  for (let i = 0; i < C; i++) {
    ph += 1 / cyc; if (ph >= 1) ph -= 1;
    if (hash((i / run) | 0, 31) >= p.mix) continue;
    const q0 = ph, q1 = (ph + 0.5) % 1, q = Math.abs(q0 - 0.5) < Math.abs(q1 - 0.5) ? q0 : q1;
    let r = Math.round(i - 1 - q * D);
    if (r < 0) continue;
    // 呑み込み: follow what was written there, stretch by stretch
    if (take[r] >= 0 && hash((r / run2) | 0, 37) < p.fb) r = take[r];
    take[i] = r; c.map[i] = r; c.flip[i] = 1;
  }
  for (let i = 0; i < C; i++) if (take[i] < 0) { c.map[i] = i; c.flip[i] = 0; }
  return remap(src, W, H, c);
});

/* ---------------- さまよう再生 ← Tategoto: Qyr ---------------- */
E.register('qyr', {
  name: 'さまよう再生', from: 'Tategoto「Qyr」から', group: 'sound',
  note: '読む速さそのものがさまよいます。急に速まり、止まり、逆走し、また走り出します。止まったところでは同じマスが続き、引き伸ばされます。',
  params: [RES, ...RANGE, ['speed', '速さ', -4, 4, 1], ['wander', 'さまよい', 0, 1, 0.15], ['inertia', '慣性', 0, 1, 0.7], ['brake', '止まる', 0, 1, 0.12]],
  opts: { ord: 'hil' },
}, (fx, src, W, H) => {
  const p = fx.p, c = ctx(fx, src, W, H), C = c.C;
  const M = Math.max(2, Math.round(4 + p.inertia * p.inertia * 900)), a = 1 / (1 + p.inertia * 80);
  let pos = 0, v = p.speed, target = p.speed;
  for (let i = 0; i < C; i++) {
    if (i % M === 0) { const k = (i / M) | 0; target = hash(k, 7) < p.brake ? 0 : p.speed + (hash(k, 8) * 2 - 1) * p.wander * 4; }
    v += (target - v) * a;
    c.map[i] = wrapC(Math.floor(pos), C); c.flip[i] = v < 0 ? 1 : 0; pos += v;
  }
  return remap(src, W, H, c);
});

/* ---------------- 鳩のように素朴な粒 ← Tategoto: Granular symple as dowues ---------------- */
E.register('stutter', {
  name: '鳩のように素朴な粒', from: 'Tategoto「鳩のように素朴な粒」から', group: 'sound',
  note: 'ひと粒を切り出して何度か繰り返し、ときどき逆さにしてから先へ跳びます。間を広げると、つまずくような歩みになり、空いたところは透けます。',
  params: [RES, ...RANGE, ['size', '粒', 1, 8192, 256, { log: 1, int: 1 }], ['rep', '繰り返し', 1, 8, 2, { int: 1 }], ['rev', '逆さ', 0, 1, 0.4], ['gap', '間', 0, 2, 0]],
  opts: { ord: 'hil' },
}, (fx, src, W, H) => {
  const p = fx.p, c = ctx(fx, src, W, H), C = c.C, size = Math.max(1, Math.round(p.size)), reps = Math.max(1, Math.round(p.rep));
  let i = 0, k = 0;
  while (i < C) {
    const base = i;
    for (let r = 0; r < reps && i < C; r++, k++) {
      const rv = hash(k, 9) < p.rev;
      for (let j = 0; j < size && i < C; j++, i++) { c.map[i] = Math.min(C - 1, rv ? base + size - 1 - j : base + j); c.flip[i] = rv ? 1 : 0; }
      const gap = Math.round(size * p.gap);
      for (let j = 0; j < gap && i < C; j++, i++) c.map[i] = -1;
    }
  }
  return remap(src, W, H, c);
});

/* ---------------- きつく縛る ← Tategoto: 緊縛美 ---------------- */
function smallLum(src, W, H, n) {
  const Lb = Math.max(W, H), lw = Math.max(4, Math.round(n * W / Lb)), lh = Math.max(4, Math.round(n * H / Lb));
  const v = new Float32Array(lw * lh), a = new Float32Array(lw * lh);
  const sx = W / lw, sy = H / lh;
  for (let j = 0; j < lh; j++) for (let i = 0; i < lw; i++) {
    let s = 0, al = 0;
    for (let q = 0; q < 2; q++) for (let r = 0; r < 2; r++) {
      const x = Math.min(W - 1, ((i + (r + 0.5) / 2) * sx) | 0), y = Math.min(H - 1, ((j + (q + 0.5) / 2) * sy) | 0), o = (y * W + x) * 4;
      s += lum(src, o); al += src[o + 3];
    }
    v[j * lw + i] = al > 0 ? s / al : 0; a[j * lw + i] = al / 4 / 255;
  }
  return { v, a, lw, lh };
}
function boxBlur(v, w, h, r) {
  if (r < 1) return v;
  const t = new Float32Array(v.length), o = new Float32Array(v.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += v[y * w + xx]; n++; } } t[y * w + x] = s / n; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += t[yy * w + x]; n++; } } o[y * w + x] = s / n; }
  return o;
}
const sampleSmall = (m, lw, lh, fx, fy) => {
  const x = clamp(fx * lw - 0.5, 0, lw - 1.001), y = clamp(fy * lh - 0.5, 0, lh - 1.001), x0 = x | 0, y0 = y | 0, ax = x - x0, ay = y - y0, i = y0 * lw + x0;
  const x1 = Math.min(lw - 1, x0 + 1) - x0, y1 = (Math.min(lh - 1, y0 + 1) - y0) * lw;
  return (m[i] * (1 - ax) + m[i + x1] * ax) * (1 - ay) + (m[i + y1] * (1 - ax) + m[i + y1 + x1] * ax) * ay;
};
E.register('bind', {
  name: 'きつく縛る', from: 'Tategoto「緊縛美」から', group: 'sound',
  note: '明暗を周りに対して強く締め上げ（暗部の細部まで前に出ます）、色を折り返して等高線のような帯にし、読む順に沿ってマスを間引きます。',
  params: [RES, ...RANGE, ['drive', '締め付け', 0, 1, 0.6], ['rel', '緩み', 0, 1, 0.35], ['fold', '折り返し', 0, 1, 0.45], ['knots', '間引き', 1, 64, 1, { log: 1, int: 1 }]],
  opts: { ord: 'hil' },
}, (fx, src, W, H) => {
  const p = fx.p, sm = smallLum(src, W, H, 96);
  const r = Math.round(1 + p.rel * 10), mean = boxBlur(sm.v, sm.lw, sm.lh, r);
  const dev0 = new Float32Array(sm.v.length); for (let i = 0; i < dev0.length; i++) dev0[i] = Math.abs(sm.v[i] - mean[i]);
  const dev = boxBlur(dev0, sm.lw, sm.lh, r);
  let dst = new Uint8ClampedArray(src.length);
  const k = 1 + p.fold * 6;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, A = src[o + 3];
    if (!A) continue;
    const fx_ = (x + 0.5) / W, fy = (y + 0.5) / H, m = sampleSmall(mean, sm.lw, sm.lh, fx_, fy), d = sampleSmall(dev, sm.lw, sm.lh, fx_, fy);
    const ia = 255 / A; let R = src[o] * ia / 255, G = src[o + 1] * ia / 255, Bl = src[o + 2] * ia / 255;
    const L = 0.2126 * R + 0.7152 * G + 0.0722 * Bl;
    const tgt = clamp(0.5 + (L - m) * 0.22 / (d + 0.015), 0, 1), L2 = L + (tgt - L) * p.drive, gnn = L2 / Math.max(L, 0.02);
    R = clamp(R * gnn, 0, 1); G = clamp(G * gnn, 0, 1); Bl = clamp(Bl * gnn, 0, 1);
    if (p.fold > 0) {
      // fold the brightness, not each colour: contour bands, hue kept
      const L3 = 0.2126 * R + 0.7152 * G + 0.0722 * Bl, Lf = L3 + (0.5 + 0.5 * Math.sin(Math.PI * k * (L3 - 0.5)) - L3) * p.fold, gf = Lf / Math.max(L3, 0.02);
      R = clamp(R * gf, 0, 1); G = clamp(G * gf, 0, 1); Bl = clamp(Bl * gf, 0, 1);
    }
    const q = A / 255 * 255; dst[o] = R * q; dst[o + 1] = G * q; dst[o + 2] = Bl * q; dst[o + 3] = A;
  }
  const kn = Math.round(p.knots);
  if (kn > 1) {
    const c = ctx(fx, dst, W, H);
    for (let i = 0; i < c.C; i++) c.map[i] = i - (i % kn);
    dst = remap(dst, W, H, c);
  }
  return dst;
});

/* ---------------- 芽吹き ← Mebuki: granular morph between two photographs ---------------- */
const coverCache = new Map();
function coverOf(s, W, H) {
  const key = s.id + ':' + W + 'x' + H;
  let c = coverCache.get(key);
  if (c) return c;
  const cv = E.mk(W, H), g = cv.getContext('2d'), k = Math.max(W / s.w, H / s.h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(s.cv, (W - s.w * k) / 2, (H - s.h * k) / 2, s.w * k, s.h * k);
  const d = g.getImageData(0, 0, W, H).data;
  c = { d, sm: smallLum(d, W, H, 128) };
  if (coverCache.size > 4) coverCache.delete(coverCache.keys().next().value);
  coverCache.set(key, c);
  return c;
}
E.register('mebuki', {
  name: '芽吹き', from: 'Mebuki（二つの音のグラニュラー・モーフィング）から', group: 'sound',
  note: 'この層を小さな粒に分け、粒ごとに、この層か相手の写真のどちらかから取ってきます。合わせを上げると、相手の粒はこの層の明るさに合う場所から選ばれ、相手の肌理でこの層の光が描き直されます。',
  params: [['mix', '混ざり', 0, 1, 0.5], ['size', '粒', 0.004, 0.25, 0.06, { log: 1 }], ['spray', '散らばり', 0, 1, 0.12], ['match', '合わせ', 0, 1, 0.8], ['dens', '重なり', 0.6, 4, 2.2]],
  opts: { src: -1 },
}, (fx, src, W, H) => {
  const p = fx.p, Lb = Math.max(W, H), S = E.sources;
  let bi = fx.o && fx.o.src >= 0 ? fx.o.src : -1;
  if (!(bi >= 0 && S[bi])) bi = S.length > 1 ? (S.length - 1) : -1;
  const B = bi >= 0 ? coverOf(S[bi], W, H) : null;
  const A = smallLum(src, W, H, 128);
  const s = Math.max(2, p.size * Lb), sp = s / p.dens, nx = Math.ceil(W / sp) + 1, ny = Math.ceil(H / sp) + 1, half = s / 2;
  const dst = new Uint8ClampedArray(src.length);
  for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
    const k = gy * nx + gx, cx = (gx + (hash(k, 11) - 0.5) * 0.7) * sp, cy = (gy + (hash(k, 12) - 0.5) * 0.7) * sp;
    const ci = (clamp(cy | 0, 0, H - 1) * W + clamp(cx | 0, 0, W - 1)) * 4;
    if (src[ci + 3] < 8) continue;
    const fromB = B && hash(k, 13) < p.mix, base = fromB ? B.d : src;
    const ang = hash(k, 14) * TAU, rad = p.spray * 0.25 * Lb * hash(k, 15);
    let sx = cx + Math.cos(ang) * rad, sy = cy + Math.sin(ang) * rad;
    if (fromB && p.match > 0) {
      const la = sampleSmall(A.v, A.lw, A.lh, cx / W, cy / H), R = (p.spray * 0.25 + p.match * 0.4) * Lb;
      let best = Math.abs(sampleSmall(B.sm.v, B.sm.lw, B.sm.lh, sx / W, sy / H) - la) + (1 - p.match) * 0.3 * rad / Lb;
      for (let c = 0; c < 12; c++) {
        const a2 = hash(k, 20 + c) * TAU, r2 = R * Math.sqrt(hash(k, 40 + c)), x2 = clamp(cx + Math.cos(a2) * r2, 0, W - 1), y2 = clamp(cy + Math.sin(a2) * r2, 0, H - 1);
        const sc = Math.abs(sampleSmall(B.sm.v, B.sm.lw, B.sm.lh, x2 / W, y2 / H) - la) + (1 - p.match) * 0.3 * r2 / Lb;
        if (sc < best) { best = sc; sx = x2; sy = y2; }
      }
    }
    const x0 = Math.max(0, Math.floor(cx - half)), x1 = Math.min(W, Math.ceil(cx + half)), y0 = Math.max(0, Math.floor(cy - half)), y1 = Math.min(H, Math.ceil(cy + half));
    const ox = Math.round(sx - cx), oy = Math.round(sy - cy);
    for (let y = y0; y < y1; y++) {
      const dy = (y + 0.5 - cy) / half, yy = clamp(y + oy, 0, H - 1);
      for (let x = x0; x < x1; x++) {
        const d = (y * W + x) * 4, mask = src[d + 3] / 255;
        if (!mask) continue;
        const dx = (x + 0.5 - cx) / half, rr = Math.sqrt(dx * dx + dy * dy);
        if (rr >= 1) continue;
        const e = clamp((1 - rr) / 0.45, 0, 1), w = e * e * (3 - 2 * e) * mask, xx = clamp(x + ox, 0, W - 1), o = (yy * W + xx) * 4;
        const a = base[o + 3] * w, keep = 1 - a / 255;
        dst[d] = base[o] * w + dst[d] * keep; dst[d + 1] = base[o + 1] * w + dst[d + 1] * keep; dst[d + 2] = base[o + 2] * w + dst[d + 2] * keep; dst[d + 3] = a + dst[d + 3] * keep;
      }
    }
  }
  return dst;
});

/* ---------------- 浸食 ← Tategoto: Erosive Deformation ---------------- */
function vnoise(x, y, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (i, j) => hash(i * 7919 + seed, j * 104729 + seed * 31);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v;
}
E.register('erode', {
  name: '浸食', from: 'Tategoto「浸食による変形」から', group: 'sound',
  note: '弱いところ（変化の少ない平らな面）から削り取り、虫食いの穴をあけ、残った色を段々に風化させます。層がレースのように透けていきます。',
  params: [['amt', '侵食', 0, 1, 0.45], ['rag', '虫食い', 0, 1, 0.25], ['scale', '穴の大きさ', 0.005, 0.2, 0.04, { log: 1 }], ['weath', '風化', 0, 1, 0.2]],
}, (fx, src, W, H) => {
  const p = fx.p, Lb = Math.max(W, H), sm = smallLum(src, W, H, 200), { lw, lh } = sm;
  const gm = new Float32Array(lw * lh);
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    const i = y * lw + x, l = sm.v[i], a = sm.v[y * lw + Math.max(0, x - 1)], b = sm.v[y * lw + Math.min(lw - 1, x + 1)], c = sm.v[Math.max(0, y - 1) * lw + x], d = sm.v[Math.min(lh - 1, y + 1) * lw + x];
    gm[i] = Math.abs(b - a) + Math.abs(d - c) + 0.25 * Math.abs(l - (a + b + c + d) / 4);
  }
  const con = boxBlur(gm, lw, lh, 1);
  const vals = []; for (let i = 0; i < con.length; i++) if (sm.a[i] > 0.05) vals.push(con[i]);
  vals.sort((a, b) => a - b);
  const thr = vals.length ? vals[Math.min(vals.length - 1, Math.floor(p.amt * vals.length))] : 0;
  const levels = Math.round(2 + (1 - p.weath) * 40), ns = 1 / (p.scale * Lb);
  const dst = new Uint8ClampedArray(src.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, A = src[o + 3];
    if (!A) continue;
    const n = 0.6 * vnoise(x * ns, y * ns, 3) + 0.3 * vnoise(x * ns * 2.3, y * ns * 2.3, 5) + 0.1 * vnoise(x * ns * 5.1, y * ns * 5.1, 7);
    const c = sampleSmall(con, lw, lh, (x + 0.5) / W, (y + 0.5) / H);
    let keep = 1;
    if (p.amt > 0) { const t = thr * (1 + (n - 0.5) * 2.4 * p.rag); keep = clamp((c - t) / (thr * 0.15 + 1e-3), 0, 1); }
    if (p.rag > 0) keep *= clamp((n - p.rag * 0.6) * 14, 0, 1);
    if (keep <= 0) continue;
    const ia = 255 / A;
    for (let ch = 0; ch < 3; ch++) {
      let v = src[o + ch] * ia / 255;
      if (p.weath > 0) { const qv = Math.round(v * (levels - 1)) / (levels - 1); v = v + (qv - v) * Math.min(1, p.weath * 2); }
      dst[o + ch] = v * A * keep;
    }
    dst[o + 3] = A * keep;
  }
  return dst;
});

Object.assign(E, { ORDERS, hash, grid, orderFor, copyCell, smallLum, sampleSmall, coverOf, boxBlur });
})();
