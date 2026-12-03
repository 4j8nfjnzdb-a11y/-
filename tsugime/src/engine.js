/* engine.js — photographs, layers, the five effects, and rendering.
   A layer is a piece cut from one photograph and placed on the ground; it
   runs through its own chain of effects and is only then laid over the
   others, so layers keep their own grain instead of being mixed into one
   surface and processed together.
   Buffers are premultiplied RGBA (Uint8ClampedArray) the size of the ground
   at the current scale. Everything is deterministic: the same values give
   the same picture. */
const E = (() => {
'use strict';
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/* ---------------- photographs ---------------- */
const sources = [];
let srcSeq = 0;
const MAXSRC = 2400; // larger photographs are drawn down on loading: memory is the phone's limit
function addSource(img, name) {
  const iw = img.naturalWidth || img.videoWidth || img.width, ih = img.naturalHeight || img.videoHeight || img.height;
  const k = Math.min(1, MAXSRC / Math.max(iw, ih));
  const w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
  const cv = mk(w, h), g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, w, h);
  sources.push({ name: name || ('写真' + (sources.length + 1)), cv, w, h, id: ++srcSeq });
  return sources.length - 1;
}

/* ---------------- effects: definitions ----------------
   [key, label, min, max, default, {log, int, unit}] */
const FX = {
  drag: { name: '引きずり', note: '画像の上を指でなぞって画素を引きずる。量で、引きずった分を縮めたり強めたりする。',
    params: [['amt', '量', 0, 2, 1]] },
  refl: { name: '映り込み', note: '線を水面にして、層を向こう側へ映す。遠くほど揺れが大きく細かくなる。',
    params: [['pos', '位置', 0, 1, 0.56], ['ang', '角度', 0, 360, 90, { int: 1, unit: '°' }], ['amp', '揺れ', 0, 1, 0.3], ['frq', '細かさ', 0, 1, 0.35], ['fade', '減衰', 0, 1, 0.35]] },
  shift: { name: '段ずれ', note: '行（または列）を段ごとにずらし、ずれた後ろへ縁の画素を引き伸ばす。明暗を上げると、段の明るさがずれ方を決める。',
    params: [['amt', 'ずれ', 0, 1, 0.18], ['band', '段', 0, 1, 0.3], ['lum', '明暗', 0, 1, 0.7], ['tail', '伸ばし', 0, 1, 0.35]], opts: { dir: 'h' } },
  cuts: { name: '切れ目', note: '平行な線で層を帯に切り、帯を滑らせる。本数を増やすと、どこかで継ぎ目が肌理に変わる。揃いを下げると、切れ目は画像の変わり目に寄る。',
    params: [['n', '本数', 1, 240, 3, { log: 1, int: 1 }], ['ang', '角度', 0, 180, 90, { int: 1, unit: '°' }], ['off', 'ずれ', 0, 1, 0.3], ['even', '揃い', 0, 1, 0]] },
  tone: { name: '色寄せ', note: '層の明暗を一つの色域に写す。',
    params: [['hue', '色相', 0, 360, 222, { int: 1, unit: '°' }], ['amt', '寄せ', 0, 1, 0.85], ['chr', '深さ', 0, 1, 0.45], ['gam', '明暗', 0, 1, 0.5]] },
};
const FX_ORDER = ['drag', 'refl', 'shift', 'cuts', 'tone'];
for (const t of FX_ORDER) FX[t].group = 'form';
/* more devices (streams.js) add themselves here */
function register(t, def, fn) { FX[t] = def; RUN[t] = fn; if (!FX_ORDER.includes(t)) FX_ORDER.push(t); }
function newFx(t, srcCount) {
  const d = FX[t], p = {};
  for (const s of d.params) p[s[0]] = s[4];
  const fx = { t, on: true, p };
  if (d.opts) fx.o = Object.assign({}, d.opts);
  const n = srcCount || sources.length;
  if (fx.o && 'src' in fx.o && fx.o.src < 0) fx.o.src = Math.max(0, n - 1);
  if (fx.o && 'srcs' in fx.o) fx.o.srcs = [-1, n > 1 ? 1 : 0, n > 2 ? 2 : n > 1 ? 1 : 0].slice(0, d.opts.srcs.length);
  if (t === 'drag' || d.modes) fx.strokes = [];
  fx.__v = 0;
  return fx;
}

/* ---------------- layers ---------------- */
function newLayer(src, first) {
  return {
    src, crop: first ? [0.5, 0.5, 1, 1] : [0.5, 0.5, 0.5, 0.5],
    mask: { k: 'rect', th: 0.5, soft: 0.08, inv: false },
    pos: [0.5, 0.5], rot: 0, scale: first ? 1 : 0.9,
    blend: 'source-over', op: 1, vis: true, fx: [],
    clips: [], // scissor cuts: polygons in the piece's own 0..1 coordinates, intersected
  };
}
const BLENDS = [['source-over', '通常'], ['lighten', '比較明'], ['darken', '比較暗'], ['multiply', '乗算'], ['screen', 'スクリーン'], ['overlay', 'オーバーレイ'], ['difference', '差']];

/* crop rectangle in source pixels, kept inside the photograph */
function cropRect(L, s) {
  const cw = Math.max(2, L.crop[2] * s.w), ch = Math.max(2, L.crop[3] * s.h);
  const cx = clamp(L.crop[0] * s.w, cw / 2, s.w - cw / 2), cy = clamp(L.crop[1] * s.h, ch / 2, s.h - ch / 2);
  return [cx - cw / 2, cy - ch / 2, cw, ch];
}

/* the cut piece of the photograph, with its key applied (cached) */
const pieceCache = new Map();
function piece(L) {
  const s = sources[L.src];
  if (!s) return null;
  const m = L.mask;
  const key = [s.id, L.crop.map((v) => v.toFixed(4)), m.k, m.k === 'luma' ? [m.th, m.soft, m.inv] : ''].join('|');
  const hit = pieceCache.get(key);
  if (hit) return hit;
  const [x, y, cw, ch] = cropRect(L, s);
  const k = Math.min(1, 2048 / Math.max(cw, ch));
  const w = Math.max(1, Math.round(cw * k)), h = Math.max(1, Math.round(ch * k));
  const cv = mk(w, h), g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(s.cv, x, y, cw, ch, 0, 0, w, h);
  if (m.k === 'luma') {
    const id = g.getImageData(0, 0, w, h), d = id.data;
    const lo = m.th - m.soft, hi = m.th + m.soft + 1e-4;
    for (let i = 0; i < d.length; i += 4) {
      const Y = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      let t = clamp((Y - lo) / (hi - lo), 0, 1); t = t * t * (3 - 2 * t);
      if (m.inv) t = 1 - t;
      d[i + 3] = Math.round(d[i + 3] * t);
    }
    g.putImageData(id, 0, 0);
  }
  if (pieceCache.size > 6) pieceCache.delete(pieceCache.keys().next().value);
  const out = { cv, cw, ch };
  pieceCache.set(key, out);
  return out;
}

/* ---------------- pixel helpers ---------------- */
function premul(d) { for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a < 255) { d[i] = d[i] * a / 255; d[i + 1] = d[i + 1] * a / 255; d[i + 2] = d[i + 2] * a / 255; } } return d; }
function unpremul(src, dst) {
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3];
    if (a === 0) { dst[i] = dst[i + 1] = dst[i + 2] = dst[i + 3] = 0; continue; }
    if (a === 255) { dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = 255; continue; }
    const k = 255 / a; dst[i] = src[i] * k; dst[i + 1] = src[i + 1] * k; dst[i + 2] = src[i + 2] * k; dst[i + 3] = a;
  }
}
/* bilinear sample of a premultiplied buffer; outside is transparent */
function bil(s, W, H, x, y, o, oi) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  let r = 0, g = 0, b = 0, a = 0;
  const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
  if (y0 >= 0 && y0 < H) {
    if (x0 >= 0 && x0 < W) { const i = (y0 * W + x0) * 4; r += s[i] * w00; g += s[i + 1] * w00; b += s[i + 2] * w00; a += s[i + 3] * w00; }
    if (x0 + 1 >= 0 && x0 + 1 < W) { const i = (y0 * W + x0 + 1) * 4; r += s[i] * w10; g += s[i + 1] * w10; b += s[i + 2] * w10; a += s[i + 3] * w10; }
  }
  if (y0 + 1 >= 0 && y0 + 1 < H) {
    if (x0 >= 0 && x0 < W) { const i = ((y0 + 1) * W + x0) * 4; r += s[i] * w01; g += s[i + 1] * w01; b += s[i + 2] * w01; a += s[i + 3] * w01; }
    if (x0 + 1 >= 0 && x0 + 1 < W) { const i = ((y0 + 1) * W + x0 + 1) * 4; r += s[i] * w11; g += s[i + 1] * w11; b += s[i + 2] * w11; a += s[i + 3] * w11; }
  }
  o[oi] = r; o[oi + 1] = g; o[oi + 2] = b; o[oi + 3] = a;
}
const lumOf = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

/* ---------------- 引きずり: a displacement field painted by hand ----------------
   The field lives on a grid over the ground, in units of the ground's long
   side. Each stroke step composes a small backward map S with the field:
   d'(p) = S(p) - p + d(S(p)), so repeated pushes carry the picture along. */
const GRID = 256;
const MODES = ['push', 'twl', 'twr', 'pin', 'blo'];
function fieldFor(fx, doc) {
  const Lr = Math.max(doc[0], doc[1]);
  const gw = Math.round(GRID * doc[0] / Lr) + 1, gh = Math.round(GRID * doc[1] / Lr) + 1;
  let F = fx.__F;
  // strokes are only ever appended to (or the last one grows); undo, clear
  // and loading bump __reset, which rebuilds the field from scratch
  if (!F || F.gw !== gw || F.gh !== gh || F.reset !== (fx.__reset || 0)) {
    F = fx.__F = { gw, gh, dx: new Float32Array(gw * gh), dy: new Float32Array(gw * gh), si: 0, pi: 0, reset: fx.__reset || 0, any: false };
  }
  const st = fx.strokes;
  while (F.si < st.length) {
    const s = st[F.si];
    while (F.pi < s.pts.length) { applyPoint(F, s, F.pi); F.pi += 2; }
    if (F.si === st.length - 1) break;
    F.si++; F.pi = 0;
  }
  return F;
}
/* grid units: 1 cell = 1/GRID of the long side */
function applyPoint(F, s, i) {
  const cx = s.pts[i] * GRID, cy = s.pts[i + 1] * GRID, R = Math.max(1.5, s.r * GRID), k = s.k;
  if (s.m === 'push') {
    if (i < 2) return;
    const px = s.pts[i - 2] * GRID, py = s.pts[i - 1] * GRID;
    const ddx = cx - px, ddy = cy - py, D = Math.hypot(ddx, ddy);
    if (D < 1e-6) return;
    const n = Math.max(1, Math.ceil(D / (R * 0.2)));
    for (let j = 1; j <= n; j++) step(F, 'push', px + ddx * j / n, py + ddy * j / n, ddx / n, ddy / n, R, k);
  } else step(F, s.m, cx, cy, 0, 0, R, k);
  F.any = true;
}
function sampleField(F, x, y, out) {
  x = clamp(x, 0, F.gw - 1.001); y = clamp(y, 0, F.gh - 1.001);
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * F.gw + x0;
  const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy;
  out[0] = F.dx[i] * a + F.dx[i + 1] * b + F.dx[i + F.gw] * c + F.dx[i + F.gw + 1] * d;
  out[1] = F.dy[i] * a + F.dy[i + 1] * b + F.dy[i + F.gw] * c + F.dy[i + F.gw + 1] * d;
}
const _f = [0, 0];
function step(F, m, cx, cy, ddx, ddy, R, k) {
  const x0 = Math.max(0, Math.floor(cx - R - 1)), x1 = Math.min(F.gw - 1, Math.ceil(cx + R + 1));
  const y0 = Math.max(0, Math.floor(cy - R - 1)), y1 = Math.min(F.gh - 1, Math.ceil(cy + R + 1));
  if (x1 < x0 || y1 < y0) return;
  const bw = x1 - x0 + 1, nx = new Float32Array(bw * (y1 - y0 + 1)), ny = new Float32Array(nx.length), touched = new Uint8Array(nx.length);
  const R2 = R * R;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const rx = x - cx, ry = y - cy, d2 = (rx * rx + ry * ry) / R2;
    if (d2 >= 1) continue;
    const w = (1 - d2) * (1 - d2) * k;
    let sx, sy;
    if (m === 'push') { sx = x - w * ddx; sy = y - w * ddy; }
    else if (m === 'twl' || m === 'twr') { const a = (m === 'twl' ? -1 : 1) * 0.16 * w, c = Math.cos(a), s = Math.sin(a); sx = cx + c * rx - s * ry; sy = cy + s * rx + c * ry; }
    else { const f = 1 + (m === 'pin' ? 0.085 : -0.085) * w; sx = cx + rx * f; sy = cy + ry * f; }
    sampleField(F, sx, sy, _f);
    const j = (y - y0) * bw + (x - x0);
    nx[j] = (sx - x) / GRID + _f[0]; ny[j] = (sy - y) / GRID + _f[1]; touched[j] = 1;
  }
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const j = (y - y0) * bw + (x - x0);
    if (touched[j]) { const i = y * F.gw + x; F.dx[i] = nx[j]; F.dy[i] = ny[j]; }
  }
}
function fxDrag(fx, src, W, H, info) {
  if (!fx.strokes.length || fx.p.amt === 0) return src;
  const F = fieldFor(fx, info.doc);
  if (!F.any) return src;
  const dst = new Uint8ClampedArray(src.length), Lb = Math.max(W, H), amt = fx.p.amt * Lb;
  const gx = GRID / Lb; // grid units per buffer pixel
  const f = [0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    sampleField(F, (x + 0.5) * gx, (y + 0.5) * gx, f);
    if (f[0] === 0 && f[1] === 0) { const i = (y * W + x) * 4; dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = src[i + 3]; continue; }
    bil(src, W, H, clamp(x + f[0] * amt, 0, W - 1), clamp(y + f[1] * amt, 0, H - 1), dst, (y * W + x) * 4);
  }
  return dst;
}

/* ---------------- 映り込み ---------------- */
function fxRefl(fx, src, W, H) {
  const p = fx.p, Lb = Math.max(W, H);
  const a = p.ang * Math.PI / 180, nx = Math.cos(a), ny = Math.sin(a), tx = -ny, ty = nx;
  const ext = Math.abs(W * nx) + Math.abs(H * ny);
  const ax = W / 2 + (p.pos - 0.5) * ext * nx, ay = H / 2 + (p.pos - 0.5) * ext * ny;
  const amp = p.amp * 0.05 * Lb, k = 3 + p.frq * p.frq * 150;
  const reach = 0.02 + (1 - p.fade) * 1.4;
  const dst = new Uint8ClampedArray(src), t = [0, 0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const rx = x - ax, ry = y - ay, s = rx * nx + ry * ny;
    if (s <= 0) continue;
    const sn = s / Lb, un = (rx * tx + ry * ty) / Lb;
    let w = p.fade <= 0 ? 1 : clamp(1 - sn / reach, 0, 1);
    if (w <= 0) continue;
    w = w * w * (3 - 2 * w);
    const gr = amp * (0.2 + 2.2 * sn);
    const ph = TAU * k * sn * (1 + 1.5 * sn) + 1.3 * Math.sin(TAU * k * 0.11 * un + 0.7);
    const dT = gr * Math.sin(ph), dN = gr * 0.35 * Math.sin(ph * 1.37 + 2.1 * Math.cos(TAU * k * 0.05 * un));
    // clamp at the ground's edge so the ripple never bites into the border
    bil(src, W, H, clamp(x - 2 * s * nx + dT * tx + dN * nx, 0, W - 1), clamp(y - 2 * s * ny + dT * ty + dN * ny, 0, H - 1), t, 0);
    const i = (y * W + x) * 4;
    dst[i] = src[i] + (t[0] - src[i]) * w; dst[i + 1] = src[i + 1] + (t[1] - src[i + 1]) * w;
    dst[i + 2] = src[i + 2] + (t[2] - src[i + 2]) * w; dst[i + 3] = src[i + 3] + (t[3] - src[i + 3]) * w;
  }
  return dst;
}

/* ---------------- 段ずれ ---------------- */
function fxShift(fx, src, W, H) {
  const p = fx.p, horiz = !fx.o || fx.o.dir !== 'v';
  const along = horiz ? W : H, across = horiz ? H : W, Lb = Math.max(W, H);
  const bandPx = Math.max(1, Math.round(1 + p.band * p.band * 0.16 * Lb));
  const maxS = p.amt * 0.5 * Lb, tail = p.tail * 0.6 * Lb;
  const dst = new Uint8ClampedArray(src.length);
  const at = horiz ? (a, r) => (r * W + a) * 4 : (a, r) => (a * W + r) * 4;
  const stA = Math.max(1, Math.floor(along / 256)), stR = Math.max(1, Math.floor(bandPx / 4));
  for (let b0 = 0; b0 < across; b0 += bandPx) {
    const b1 = Math.min(across, b0 + bandPx);
    let sl = 0, sa = 0;
    for (let r = b0; r < b1; r += stR) for (let a = 0; a < along; a += stA) { const i = at(a, r), A = src[i + 3]; if (A) { sl += lumOf(src, i); sa += A; } }
    const Lm = sa > 0 ? sl / sa : 0.5;
    const yc = (b0 + b1) / 2 / across;
    const wave = Math.sin(TAU * yc * 1.7 + 0.6 * Math.sin(TAU * yc * 5.3));
    const drv = lerp(wave, clamp((Lm - 0.5) * 2.6, -1, 1), p.lum);
    const s = Math.round(maxS * drv);
    for (let r = b0; r < b1; r++) {
      for (let a = 0; a < along; a++) {
        const q = a - s;
        if (q < 0 || q >= along) continue;
        const i = at(a, r), j = at(q, r);
        dst[i] = src[j]; dst[i + 1] = src[j + 1]; dst[i + 2] = src[j + 2]; dst[i + 3] = src[j + 3];
      }
      if (tail < 1 || s === 0) continue;
      let live = false, dist = 0, lr = 0, lg = 0, lb = 0, la = 0;
      for (let k = 0; k < along; k++) {
        const a = s > 0 ? along - 1 - k : k, i = at(a, r);
        if (dst[i + 3] > 200) { lr = dst[i]; lg = dst[i + 1]; lb = dst[i + 2]; la = dst[i + 3]; dist = 0; live = true; continue; }
        if (!live) continue;
        dist++;
        if (dist > tail) { live = false; continue; }
        const f = (1 - Math.pow(dist / tail, 6)) * (1 - dst[i + 3] / 255);
        dst[i] += lr * f; dst[i + 1] += lg * f; dst[i + 2] += lb * f; dst[i + 3] += la * f;
      }
    }
  }
  return dst;
}

/* ---------------- 切れ目 ---------------- */
function fxCuts(fx, src, W, H) {
  const p = fx.p, n = Math.max(1, Math.round(p.n)), Lb = Math.max(W, H);
  const a = p.ang * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), tx = -dy, ty = dx;
  const qs = [0, W * dx, H * dy, W * dx + H * dy], qmin = Math.min(...qs), qmax = Math.max(...qs), qr = qmax - qmin || 1;
  const NB = 512, ls = new Float64Array(NB), as = new Float64Array(NB);
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    const i = (y * W + x) * 4, A = src[i + 3];
    if (!A) continue;
    const b = Math.min(NB - 1, Math.floor((x * dx + y * dy - qmin) / qr * NB));
    ls[b] += lumOf(src, i); as[b] += A;
  }
  const prof = new Float64Array(NB);
  let last = -1, tot = 0, totA = 0;
  for (let b = 0; b < NB; b++) { if (as[b] > 0) { prof[b] = ls[b] / as[b]; last = prof[b]; tot += ls[b]; totA += as[b]; } else prof[b] = last; }
  let first = -1; for (let b = 0; b < NB; b++) if (prof[b] >= 0) { first = prof[b]; break; }
  for (let b = 0; b < NB && prof[b] < 0; b++) prof[b] = first < 0 ? 0.5 : first;
  const M = totA > 0 ? tot / totA : 0.5;
  // activity: where the picture changes along the cut direction
  const cum = new Float64Array(NB + 1);
  for (let b = 0; b < NB; b++) {
    const d = b > 0 ? Math.abs(prof[b] - prof[b - 1]) : 0;
    cum[b + 1] = cum[b] + d + 0.0015 + (as[b] > 0 ? 0 : -0.001);
  }
  const C = cum[NB];
  const cuts = new Float64Array(n);
  for (let i = 1; i <= n; i++) {
    const u = i / (n + 1);
    let lo = 0, hi = NB;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] < u * C) lo = mid; else hi = mid; }
    const fb = lo + (u * C - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
    cuts[i - 1] = lerp(qmin + fb / NB * qr, qmin + u * qr, p.even);
  }
  cuts.sort();
  // each strip slides along the cuts: alternating, pushed by its own brightness
  const sh = new Float64Array(n + 1), maxO = p.off * 0.25 * Lb;
  for (let j = 0; j <= n; j++) {
    const q0 = j === 0 ? qmin : cuts[j - 1], q1 = j === n ? qmax : cuts[j];
    const b0 = clamp(Math.floor((q0 - qmin) / qr * NB), 0, NB - 1), b1 = clamp(Math.ceil((q1 - qmin) / qr * NB), b0 + 1, NB);
    let sl = 0, sa = 0; for (let b = b0; b < b1; b++) { sl += ls[b]; sa += as[b]; }
    const m = sa > 0 ? sl / sa : M;
    sh[j] = maxO * (0.5 * (j % 2 ? 1 : -1) + 0.5 * clamp((m - M) * 4, -1, 1));
  }
  const dst = new Uint8ClampedArray(src.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = x * dx + y * dy;
    let lo = 0, hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cuts[mid] <= q) lo = mid + 1; else hi = mid; }
    const s = sh[lo];
    bil(src, W, H, x - s * tx, y - s * ty, dst, (y * W + x) * 4);
  }
  return dst;
}

/* ---------------- 色寄せ ---------------- */
function oklch(L, C, hDeg) {
  const h = hDeg * Math.PI / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
  return lin.map((v) => { v = clamp(v, 0, 1); return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); });
}
function toneLut(p) {
  const lut = new Float32Array(256 * 3), g = Math.pow(2, (0.5 - p.gam) * 2);
  for (let i = 0; i < 256; i++) {
    const l = Math.pow(i / 255, g);
    const C = p.chr * 0.17 * Math.pow(Math.sin(Math.PI * Math.min(1, l * 1.04)), 0.7);
    const c = oklch(0.015 + 0.95 * l, C, p.hue + (l - 0.5) * 24);
    lut[i * 3] = c[0]; lut[i * 3 + 1] = c[1]; lut[i * 3 + 2] = c[2];
  }
  return lut;
}
function fxTone(fx, src) {
  const p = fx.p, lut = toneLut(p), t = p.amt, dst = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i += 4) {
    const A = src[i + 3];
    if (!A) continue;
    const k = 255 / A, r = src[i] * k, g = src[i + 1] * k, b = src[i + 2] * k;
    const Y = clamp(Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b), 0, 255) * 3;
    const q = A / 255;
    dst[i] = (r + (lut[Y] - r) * t) * q; dst[i + 1] = (g + (lut[Y + 1] - g) * t) * q; dst[i + 2] = (b + (lut[Y + 2] - b) * t) * q; dst[i + 3] = A;
  }
  return dst;
}

const RUN = { drag: fxDrag, refl: fxRefl, shift: fxShift, cuts: fxCuts, tone: fxTone };

/* ---------------- rendering with per-stage caches ---------------- */
const caches = new WeakMap();
let outSeq = 0; // every new layer picture gets a number no other picture had
const r4 = (v) => Math.round(v * 1e4) / 1e4;
function fxKey(fx) { return JSON.stringify([fx.t, fx.on, fx.p, fx.o || 0, fx.strokes ? [fx.__v, fx.__reset || 0] : 0, fx.reg && fx.reg.pts.length >= 6 ? fx.reg : 0]); }
/* 領域: a polygon drawn on the picture limits a device to inside (or outside) it */
const maskCache = new Map();
function regionMask(reg, W, H) {
  const key = W + 'x' + H + (reg.inv ? 'i' : '') + reg.pts.join(',');
  let m = maskCache.get(key);
  if (m) return m;
  const cv = mk(W, H), g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.beginPath();
  for (let i = 0; i < reg.pts.length; i += 2) g[i ? 'lineTo' : 'moveTo'](reg.pts[i] * W, reg.pts[i + 1] * H);
  g.closePath(); g.fill();
  const d = g.getImageData(0, 0, W, H).data;
  m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = reg.inv ? 255 - d[i * 4 + 3] : d[i * 4 + 3];
  if (maskCache.size > 8) maskCache.delete(maskCache.keys().next().value);
  maskCache.set(key, m);
  return m;
}
function runFx(fx, buf, W, H, info) {
  const o = RUN[fx.t](fx, buf, W, H, info);
  if (!fx.reg || fx.reg.pts.length < 6 || o === buf) return o;
  const m = regionMask(fx.reg, W, H), d = new Uint8ClampedArray(o.length);
  for (let q = 0; q < m.length; q++) {
    const a = m[q], i = q * 4;
    if (a === 255) { d[i] = o[i]; d[i + 1] = o[i + 1]; d[i + 2] = o[i + 2]; d[i + 3] = o[i + 3]; }
    else if (a === 0) { d[i] = buf[i]; d[i + 1] = buf[i + 1]; d[i + 2] = buf[i + 2]; d[i + 3] = buf[i + 3]; }
    else { const t = a / 255; for (let c = 0; c < 4; c++) d[i + c] = buf[i + c] + (o[i + c] - buf[i + c]) * t; }
  }
  return d;
}

/* per layer, stage caches for up to two sizes (the preview and one other);
   keep=false (export) computes straight through and keeps nothing */
function layerStages(L, doc, W, H, keep = true) {
  let holder = caches.get(L);
  if (!holder) caches.set(L, (holder = new Map()));
  const sk = W + 'x' + H;
  let c = keep ? holder.get(sk) : null;
  if (!c) {
    c = { W, H, keys: [], bufs: [], outKey: '', out: null };
    if (keep) { holder.set(sk, c); if (holder.size > 2) holder.delete(holder.keys().next().value); }
  }
  const s = sources[L.src];
  const baseKey = JSON.stringify([s ? s.id : -1, L.crop.map(r4), L.mask, L.pos.map(r4), r4(L.rot), r4(L.scale), doc, L.clips || 0]);
  let key = baseKey, i = 0;
  if (c.keys[0] !== key) {
    c.keys.length = 0; c.bufs.length = 0;
    c.keys[0] = key; c.bufs[0] = placeLayer(L, doc, W, H);
  }
  const info = { doc };
  for (const fx of L.fx) {
    i++;
    key = key + '|' + fxKey(fx);
    if (c.keys[i] === key) continue;
    c.keys.length = i; c.bufs.length = i;
    const prev = c.bufs[i - 1];
    c.keys[i] = key;
    c.bufs[i] = fx.on && prev ? runFx(fx, prev, W, H, info) : prev;
  }
  c.keys.length = i + 1; c.bufs.length = i + 1;
  let last = c.bufs[i];
  // 繰り返し: feed the chain's output back through the chain, gen times.
  // Going up one generation costs one more pass; going down starts over.
  const gens = Math.max(0, Math.round(L.gen || 0));
  if (gens > 0 && last && L.fx.some((f) => f.on)) {
    if (c.gKey !== key || !(c.gN <= gens)) { c.gKey = key; c.gN = 0; c.gBuf = last; }
    while (c.gN < gens) { let b = c.gBuf; for (const fx of L.fx) if (fx.on) b = runFx(fx, b, W, H, info); c.gBuf = b; c.gN++; }
    last = c.gBuf;
  }
  key = key + '#' + gens;
  if (c.outKey !== key) {
    if (!c.out) c.out = mk(W, H);
    const g = c.out.getContext('2d');
    if (last) { const id = g.createImageData(W, H); unpremul(last, id.data); g.putImageData(id, 0, 0); }
    else g.clearRect(0, 0, W, H);
    c.outKey = key; c.out.__ver = ++outSeq;
  }
  return c.out;
}
function placeLayer(L, doc, W, H) {
  const s = sources[L.src], pc = piece(L);
  if (!s || !pc) return null;
  const cv = mk(W, H), g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  const f = L.scale * Math.min(doc[0] / s.w, doc[1] / s.h) * (W / doc[0]);
  const dw = pc.cw * f, dh = pc.ch * f;
  g.translate(L.pos[0] * W, L.pos[1] * H);
  g.rotate(L.rot * Math.PI / 180);
  for (const poly of L.clips || []) {
    g.beginPath();
    for (let i = 0; i < poly.length; i += 2) g[i ? 'lineTo' : 'moveTo']((poly[i] - 0.5) * dw, (poly[i + 1] - 0.5) * dh);
    g.closePath(); g.clip();
  }
  g.drawImage(pc.cv, -dw / 2, -dh / 2, dw, dh);
  return premul(g.getImageData(0, 0, W, H).data);
}

/* draw the whole picture into ctx (W×H). ghost: {layer, m:[a,b,c,d,e,f]} draws
   that layer's last result moved by a matrix instead of recomputing it. */
function render(S, ctx, W, H, ghost, keep = true) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.fillStyle = S.bg; ctx.fillRect(0, 0, W, H);
  for (const L of S.layers) {
    if (!L.vis || !sources[L.src]) continue;
    let out;
    if (ghost && ghost.layer === L) { const h = caches.get(L), c = h && h.get(W + 'x' + H); out = c && c.out ? c.out : layerStages(L, S.doc, W, H); }
    else out = layerStages(L, S.doc, W, H, keep);
    ctx.globalCompositeOperation = L.blend; ctx.globalAlpha = L.op;
    if (ghost && ghost.layer === L) { ctx.setTransform(...ghost.m); ctx.drawImage(out, 0, 0); ctx.setTransform(1, 0, 0, 1, 0, 0); }
    else ctx.drawImage(out, 0, 0);
  }
  ctx.restore();
}
function dropCaches(L) { caches.delete(L); }

/* ---------------- state as text ---------------- */
const R = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
function serialize(S) {
  return {
    tsugime: 1, doc: S.doc.slice(), bg: S.bg,
    srcs: sources.map((s) => s.name),
    layers: S.layers.map((L) => {
      const o = { src: L.src, crop: L.crop.map((v) => R(v)), pos: L.pos.map((v) => R(v)), rot: R(L.rot, 1), scale: R(L.scale), blend: L.blend, op: R(L.op, 2) };
      if (L.mask.k === 'luma') o.key = [R(L.mask.th), R(L.mask.soft), L.mask.inv ? 1 : 0];
      if (!L.vis) o.hidden = 1;
      if (L.gen) o.gen = Math.round(L.gen);
      if (L.clips && L.clips.length) o.clips = L.clips.map((poly) => poly.map((v) => R(v, 4)));
      o.fx = L.fx.map((fx) => {
        const p = {}; for (const k in fx.p) p[k] = R(fx.p[k]);
        const e = [fx.t, p];
        if (fx.o) e.push(fx.o);
        if (fx.strokes) { const ML = FX[fx.t].modes || MODES; e.push(fx.strokes.map((s) => [ML.indexOf(s.m), R(s.r, 4), R(s.k, 2), ...s.pts.map((v) => R(v, 4))])); }
        if (fx.reg && fx.reg.pts.length >= 6) e.push(['reg', fx.reg.inv ? 1 : 0, ...fx.reg.pts.map((v) => R(v, 4))]);
        if (!fx.on) e.push('off');
        return e;
      });
      return o;
    }),
  };
}
/* round the live state to the precision the text carries, so that pasting
   the text back gives exactly the same picture (called on every commit) */
function quantize(S) {
  for (const L of S.layers) {
    L.crop = L.crop.map((v) => R(v)); L.pos = L.pos.map((v) => R(v)); L.rot = R(L.rot, 1); L.scale = R(L.scale); L.op = R(L.op, 2);
    L.mask.th = R(L.mask.th); L.mask.soft = R(L.mask.soft);
    if (L.clips) L.clips = L.clips.map((poly) => poly.map((v) => R(v, 4)));
    for (const fx of L.fx) {
      for (const k in fx.p) fx.p[k] = R(fx.p[k]);
      if (L.gen) L.gen = Math.round(L.gen);
      if (fx.reg) fx.reg.pts = fx.reg.pts.map((v) => R(v, 4));
      if (!fx.strokes) continue;
      let ch = false;
      for (const s of fx.strokes) {
        const r = R(s.r, 4), k = R(s.k, 2), pts = s.pts.map((v) => R(v, 4));
        if (r !== s.r || k !== s.k || pts.some((v, i) => v !== s.pts[i])) { s.r = r; s.k = k; s.pts = pts; ch = true; }
      }
      if (ch) { fx.__reset = (fx.__reset || 0) + 1; fx.__v++; }
    }
  }
}
const E_FORMS = () => (typeof E !== 'undefined' && E.FORMS ? E.FORMS.map((f) => f[0]) : []);
/* the finished layer as last drawn at W×H (for picking a layer by tapping it) */
function layerOut(L, W, H) { const h = caches.get(L), c = h && h.get(W + 'x' + H); return c && c.out; }
function deserialize(o) {
  if (!o || o.tsugime !== 1 || !Array.isArray(o.layers)) throw new Error('継目の状態ではありません');
  const num = (v, d, a, b) => (typeof v === 'number' && isFinite(v) ? clamp(v, a, b) : d);
  const doc = Array.isArray(o.doc) ? [num(o.doc[0], 1600, 64, 6000) | 0, num(o.doc[1], 1600, 64, 6000) | 0] : [1600, 1600];
  const bg = typeof o.bg === 'string' && /^#[0-9a-f]{6}$/i.test(o.bg) ? o.bg : '#000000';
  const layers = o.layers.map((l) => {
    const L = newLayer(num(l.src, 0, 0, 999) | 0, true);
    if (Array.isArray(l.crop) && l.crop.length === 4) L.crop = l.crop.map((v, i) => num(v, i < 2 ? 0.5 : 1, i < 2 ? 0 : 0.02, 1));
    if (Array.isArray(l.pos)) L.pos = [num(l.pos[0], 0.5, -2, 3), num(l.pos[1], 0.5, -2, 3)];
    L.rot = num(l.rot, 0, -360, 360); L.scale = num(l.scale, 1, 0.02, 20);
    L.blend = BLENDS.some((b) => b[0] === l.blend) ? l.blend : 'source-over';
    L.op = num(l.op, 1, 0, 1); L.vis = !l.hidden; L.gen = num(l.gen, 0, 0, 400) | 0;
    if (Array.isArray(l.clips)) L.clips = l.clips.filter((q) => Array.isArray(q) && q.length >= 6).map((q) => q.map((v) => num(v, 0.5, -20, 20)));
    if (Array.isArray(l.key)) L.mask = { k: 'luma', th: num(l.key[0], 0.5, 0, 1), soft: num(l.key[1], 0.08, 0, 0.5), inv: !!l.key[2] };
    L.fx = (Array.isArray(l.fx) ? l.fx : []).filter((e) => Array.isArray(e) && FX[e[0]]).map((e) => {
      const fx = newFx(e[0]);
      for (const s of FX[e[0]].params) if (e[1] && typeof e[1][s[0]] === 'number') fx.p[s[0]] = clamp(e[1][s[0]], s[2], s[3]);
      let k = 2;
      if (fx.o && e[k] && typeof e[k] === 'object' && !Array.isArray(e[k])) {
        const o = e[k];
        if ('dir' in fx.o) fx.o.dir = o.dir === 'v' ? 'v' : 'h';
        if ('ord' in fx.o && ['row', 'snake', 'col', 'hil', 'lum'].includes(o.ord)) fx.o.ord = o.ord;
        if ('src' in fx.o && typeof o.src === 'number') fx.o.src = clamp(o.src | 0, 0, 999);
        if ('srcs' in fx.o && Array.isArray(o.srcs) && o.srcs.length === 3) fx.o.srcs = o.srcs.map((v) => (typeof v === 'number' ? clamp(v | 0, -1, 999) : -1));
        if ('link' in fx.o) fx.o.link = !!o.link;
        for (const key of ['f1', 'f2']) if (key in fx.o && E_FORMS().includes(o[key])) fx.o[key] = o[key];
        for (const key of ['base', 'cyc']) if (key in fx.o) fx.o[key] = !!o[key];
        if ('srcs' in fx.o && fx.o.srcs.length === 2 && Array.isArray(o.srcs) && o.srcs.length === 2) fx.o.srcs = o.srcs.map((v) => (typeof v === 'number' ? clamp(v | 0, -1, 999) : -1));
        k++;
      }
      const rg = e.find((x) => Array.isArray(x) && x[0] === 'reg');
      if (rg && rg.length >= 8) fx.reg = { inv: !!rg[1], pts: rg.slice(2).map((v) => num(v, 0.5, -1, 2)) };
      if (fx.strokes && Array.isArray(e[k])) {
        const ML = FX[fx.t].modes || MODES;
        fx.strokes = e[k].filter((s) => Array.isArray(s) && s.length >= 5).map((s) => ({ m: ML[s[0]] || ML[0], r: num(s[1], 0.05, 0.002, 1), k: num(s[2], 0.5, 0, 1), pts: s.slice(3).map((v) => num(v, 0, -1, 3)) }));
        k++;
      }
      if (e[k] === 'off' || e.includes('off')) fx.on = false;
      return fx;
    });
    return L;
  });
  return { doc, bg, layers };
}

return { sources, addSource, FX, FX_ORDER, register, newFx, newLayer, BLENDS, MODES, render, layerStages, layerOut, runFx, premul, dropCaches, serialize, deserialize, quantize, cropRect, fieldFor, clamp, mk };
})();
