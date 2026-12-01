/* trio.js — devices that take three pictures at once. The three corners are
   this layer (what reaches the device) and/or photographs. A point in a
   triangle sets how much of each is present, so one gesture moves all three;
   each corner also has its own amount of breaking (ずれ, 跳ぶ, 散らばり,
   勢い), so the breaking can fall on all three, on each differently, or on
   one alone. The result stays inside this layer's shape. */
(() => {
'use strict';
const { clamp, hash, grid, orderFor, copyCell, smallLum, sampleSmall, coverOf } = E;
const TAU = Math.PI * 2;
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const wrap = (s, C) => ((s % C) + C) % C;

/* corners: -1 = this layer (the device's input), k = photograph k */
function corners(fx, src, W, H) {
  return fx.o.srcs.map((k) => (k >= 0 && E.sources[k] ? coverOf(E.sources[k], W, H).d : src));
}
function cornerLum(fx, src, W, H) {
  return fx.o.srcs.map((k) => (k >= 0 && E.sources[k] ? coverOf(E.sources[k], W, H).sm : smallLum(src, W, H, 128)));
}
function weights(p) {
  const a = Math.max(0, p.wa), b = Math.max(0, p.wb), c = Math.max(0, 1 - p.wa - p.wb), s = a + b + c || 1;
  return [a / s, b / s, c / s];
}
const pick = (h, w) => (h < w[0] ? 0 : h < w[0] + w[1] ? 1 : 2);
function keepShape(src, dst) {
  for (let i = 0; i < dst.length; i += 4) {
    const a = src[i + 3]; if (a === 255) continue;
    const k = a / 255; dst[i] *= k; dst[i + 1] *= k; dst[i + 2] *= k; dst[i + 3] *= k;
  }
  return dst;
}
const PAD = [['wa', 'A', 0, 1, 1 / 3, { pad: 1 }], ['wb', 'B', 0, 1, 1 / 3, { pad: 1 }]];
const per = (label, def) => [['ka', label, 0, 1, def, { trio: 0 }], ['kb', label, 0, 1, def, { trio: 1 }], ['kc', label, 0, 1, def, { trio: 2 }]];
const RES = ['R', '粗さ', 16, 1024, 160, { log: 1, int: 1 }];
const TRIO = { srcs: [-1, 1, 2], link: false };

/* ---------------- 綴れ織り: three pictures woven along the reading line ---------------- */
E.register('weave', {
  name: '綴れ織り', group: 'trio', from: '三つから · 分解',
  note: '一列に読んだマスを区間に切り、区間ごとに三つのどれかから取って織ります。はじめは明るさ順・揃い 1・断片 1 で、暗い所・中間・明るい所が三つの絵に分かれています。三角の点で境目が動き、断片と揃いを下げると細かく織り交ざり、ずれを上げた絵だけが元の場所から外れて崩れます。',
  params: [RES, ['seg', '断片', 0.00005, 1, 1, { log: 1 }], ['even', '揃い', 0, 1, 1], ...PAD, ...per('ずれ', 0)],
  opts: Object.assign({ ord: 'lum' }, TRIO),
}, (fx, src, W, H) => {
  const p = fx.p, w = weights(p), g = grid(W, H, p.R), ord = orderFor(fx.o.ord, g, src, W), C = g.C, B = corners(fx, src, W, H), ks = [p.ka, p.kb, p.kc], vert = fx.o.ord === 'col';
  // 断片 is a share of the whole line: in a regular round A, B, C take
  // their parts of it by the triangle; otherwise each stretch picks one
  const dst = new Uint8ClampedArray(src.length), seg = Math.max(1, p.seg * C);
  let i = 0, j = 0, acc = 0;
  while (i < C) {
    let s, L;
    if (hash(j, 52) < p.even) { s = j % 3; const e = acc + seg * w[s]; L = Math.round(e) - Math.round(acc); acc = e; }
    else { s = pick(hash(j, 51), w); L = Math.max(1, Math.round(seg * (0.5 + hash(j, 53)))); acc += L; }
    j++;
    if (L < 1) continue;
    const k = ks[s], off = k > 0 ? Math.round((hash(j, 54) * 2 - 1) * k * 0.5 * C) : 0, fl = k > 0 && hash(j, 55) < k * 0.35, i0 = i;
    for (let t = 0; t < L && i < C; t++, i++) copyCell(B[s], dst, W, g, ord[wrap((fl ? i0 + L - 1 - t : i) + off, C)], ord[i], fl, vert);
  }
  return keepShape(src, dst);
});

/* ---------------- 跳び移り: one reading head wandering across three pictures ---------------- */
E.register('hop', {
  name: '跳び移り', group: 'trio', from: '三つから · Tategoto「撹乱」を三つに',
  note: '読み手は一つで、区間ごとに三つの絵を渡り歩きます。いま読んでいる絵の「跳ぶ」が高いと、読み手が別の場所へ跳び、その後の三つ全部の読む位置がずれます。一つだけ跳ばせると、その絵が全体を崩します。',
  params: [RES, ['seg', '断片', 1, 8192, 64, { log: 1, int: 1 }], ['range', '距離', 0, 1, 0.2], ['pitch', '音程', 0, 24, 3, { unit: 'st' }], ...PAD, ...per('跳ぶ', 0.25)],
  opts: Object.assign({ ord: 'hil' }, TRIO),
}, (fx, src, W, H) => {
  const p = fx.p, w = weights(p), g = grid(W, H, p.R), ord = orderFor(fx.o.ord, g, src, W), C = g.C, B = corners(fx, src, W, H), ks = [p.ka, p.kb, p.kc], vert = fx.o.ord === 'col';
  const dst = new Uint8ClampedArray(src.length);
  let i = 0, k = 0, hp = 0, rr = 1;
  while (i < C) {
    const L = Math.max(1, Math.round(p.seg * (0.5 + hash(k, 62)))), s = pick(hash(k, 64), w);
    if (k > 0 && hash(k, 63) < ks[s]) {
      hp = i + (hash(k, 65) * 2 - 1) * p.range * C;
      rr = Math.pow(2, (hash(k, 66) * 2 - 1) * p.pitch / 12) * (hash(k, 67) < 0.2 ? -1 : 1);
    }
    for (let t = 0; t < L && i < C; t++, i++) { copyCell(B[s], dst, W, g, ord[wrap(Math.floor(hp), C)], ord[i], rr < 0, vert); hp += rr; }
    k++;
  }
  return keepShape(src, dst);
});

/* ---------------- 三つの粒: grains from three pictures (Mebuki with three) ---------------- */
E.register('grains3', {
  name: '三つの粒', group: 'trio', from: '三つから · Mebuki を三つに',
  note: '層を丸い粒に分け、粒ごとに三つのどれかから取ってきます。散らばりを上げた絵だけ、粒が元の場所から離れたところから来ます。合わせを上げると、粒はこの層の明るさに合う場所から選ばれます。',
  params: [['size', '粒', 0.004, 0.25, 0.05, { log: 1 }], ['dens', '重なり', 0.6, 4, 2], ['match', '合わせ', 0, 1, 0.6], ...PAD, ...per('散らばり', 0.08)],
  opts: Object.assign({}, TRIO),
}, (fx, src, W, H) => {
  const p = fx.p, w = weights(p), Lb = Math.max(W, H), B = corners(fx, src, W, H), SM = cornerLum(fx, src, W, H), ks = [p.ka, p.kb, p.kc];
  const A = smallLum(src, W, H, 128);
  const s = Math.max(2, p.size * Lb), sp = s / p.dens, nx = Math.ceil(W / sp) + 1, ny = Math.ceil(H / sp) + 1, half = s / 2;
  const dst = new Uint8ClampedArray(src.length);
  for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
    const k = gy * nx + gx, cx = (gx + (hash(k, 81) - 0.5) * 0.7) * sp, cy = (gy + (hash(k, 82) - 0.5) * 0.7) * sp;
    const ci = (clamp(cy | 0, 0, H - 1) * W + clamp(cx | 0, 0, W - 1)) * 4;
    if (src[ci + 3] < 8) continue;
    const c = pick(hash(k, 83), w), base = B[c], sm = SM[c];
    const ang = hash(k, 84) * TAU, rad = ks[c] * 0.3 * Lb * hash(k, 85);
    let sx = cx + Math.cos(ang) * rad, sy = cy + Math.sin(ang) * rad;
    if (p.match > 0) {
      const la = sampleSmall(A.v, A.lw, A.lh, cx / W, cy / H), R = (ks[c] * 0.3 + p.match * 0.4) * Lb;
      let best = Math.abs(sampleSmall(sm.v, sm.lw, sm.lh, sx / W, sy / H) - la) + (1 - p.match) * 0.3 * rad / Lb;
      for (let q = 0; q < 12; q++) {
        const a2 = hash(k, 90 + q) * TAU, r2 = R * Math.sqrt(hash(k, 110 + q)), x2 = clamp(cx + Math.cos(a2) * r2, 0, W - 1), y2 = clamp(cy + Math.sin(a2) * r2, 0, H - 1);
        const sc = Math.abs(sampleSmall(sm.v, sm.lw, sm.lh, x2 / W, y2 / H) - la) + (1 - p.match) * 0.3 * r2 / Lb;
        if (sc < best) { best = sc; sx = x2; sy = y2; }
      }
    }
    const x0 = Math.max(0, Math.floor(cx - half)), x1 = Math.min(W, Math.ceil(cx + half)), y0 = Math.max(0, Math.floor(cy - half)), y1 = Math.min(H, Math.ceil(cy + half));
    const ox = Math.round(sx - cx), oy = Math.round(sy - cy);
    for (let y = y0; y < y1; y++) {
      const dy = (y + 0.5 - cy) / half, yy = clamp(y + oy, 0, H - 1);
      for (let x = x0; x < x1; x++) {
        const d = (y * W + x) * 4;
        const dx = (x + 0.5 - cx) / half, rr = Math.sqrt(dx * dx + dy * dy);
        if (rr >= 1) continue;
        const e = clamp((1 - rr) / 0.45, 0, 1), ww = e * e * (3 - 2 * e), o = (yy * W + clamp(x + ox, 0, W - 1)) * 4;
        const a = base[o + 3] * ww, keep = 1 - a / 255;
        dst[d] = base[o] * ww + dst[d] * keep; dst[d + 1] = base[o + 1] * ww + dst[d + 1] * keep; dst[d + 2] = base[o + 2] * ww + dst[d + 2] * keep; dst[d + 3] = a + dst[d + 3] * keep;
      }
    }
  }
  return keepShape(src, dst);
});

/* ---------------- 陣地: three pictures grow territories ----------------
   Each cell starts with one of the three (by the triangle), then, step by
   step, takes whatever its neighbours hold, pulled toward the picture that
   has the most detail there and pushed by each picture's 勢い. Borders
   settle along where the pictures' textures are. */
function detail(buf, W, g) {
  const out = new Float32Array(g.C);
  for (let cy = 0; cy < g.Rh; cy++) for (let cx = 0; cx < g.Rw; cx++) {
    const x0 = g.xs[cx], x1 = g.xs[cx + 1] - 1, y0 = g.ys[cy], y1 = g.ys[cy + 1] - 1;
    let mn = 1e9, mx = -1e9;
    for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) >> 1, (y0 + y1) >> 1]]) { const v = lum(buf, (y * W + x) * 4); if (v < mn) mn = v; if (v > mx) mx = v; }
    out[cy * g.Rw + cx] = mx - mn;
  }
  let m = 0; for (let i = 0; i < out.length; i++) m += out[i];
  m = m / out.length + 1e-3;
  for (let i = 0; i < out.length; i++) out[i] = Math.min(3, out[i] / m);
  return out;
}
E.register('territory', {
  name: '陣地', group: 'trio', from: '三つから · 生成',
  note: '三つの絵がマスの陣地を取り合います。歩みを進めるごとに、隣と同じ絵に揃い、細かい模様のある絵がその場所を取りやすくなります。勢いを上げた絵は広がり、下げた絵は追い出されます。',
  params: [['R', '粗さ', 16, 512, 200, { log: 1, int: 1 }], ['steps', '歩み', 0, 80, 14, { int: 1 }], ['pref', '細かさへの好み', 0, 1, 0.5], ...PAD, ...per('勢い', 0.5)],
  opts: Object.assign({}, TRIO),
}, (fx, src, W, H) => {
  const p = fx.p, w = weights(p), g = grid(W, H, p.R), { Rw, Rh, C } = g, B = corners(fx, src, W, H), ks = [p.ka, p.kb, p.kc];
  const D = B.map((b) => detail(b, W, g));
  let lab = new Uint8Array(C), nxt = new Uint8Array(C);
  for (let c = 0; c < C; c++) lab[c] = pick(hash(c, 71), w);
  const bias = [0, 1, 2].map((s) => (ks[s] - 0.5) * 0.7 + (w[s] - 1 / 3) * 0.6);
  const n = [0, 0, 0], steps = Math.round(p.steps);
  for (let t = 0; t < steps; t++) {
    for (let y = 0; y < Rh; y++) for (let x = 0; x < Rw; x++) {
      n[0] = n[1] = n[2] = 0;
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= Rh) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= Rw || (!dx && !dy)) continue; n[lab[yy * Rw + xx]]++; } }
      const c = y * Rw + x;
      let best = lab[c], bs = -1e9;
      for (let s = 0; s < 3; s++) { const sc = n[s] / 8 + p.pref * 0.35 * D[s][c] + bias[s] + (s === lab[c] ? 0.05 : 0); if (sc > bs) { bs = sc; best = s; } }
      nxt[c] = best;
    }
    const tmp = lab; lab = nxt; nxt = tmp;
  }
  const dst = new Uint8ClampedArray(src.length);
  for (let c = 0; c < C; c++) copyCell(B[lab[c]], dst, W, g, c, c, 0, 0);
  return keepShape(src, dst);
});
})();
