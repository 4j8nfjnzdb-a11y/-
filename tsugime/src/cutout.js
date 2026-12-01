/* cutout.js — 切り抜きの式: two pictures cut into scraps with scissors, the
   scraps carried into the shape of a formula and from one formula to another.
   Each scrap keeps what it was cut from (the place it occupied in its
   picture), so in the formation 切り取った場所 the pictures reassemble, and
   anywhere else they are their own pieces, arranged by the formula. 変化 moves
   the scraps from 形1 to 形2, each at its own moment (ばらけ), and on the way
   some of them turn into the other picture (入れ替わり): the formation and
   the two pictures change together. Scraps are cut from the original
   photographs at full resolution and clipped with canvas paths, so the
   scissor edges stay clean at any size. Deterministic throughout. */
(() => {
'use strict';
const { clamp, hash } = E;
const TAU = Math.PI * 2;
const FORMS = [['home', '切り取った場所'], ['scatter', '散らばり'], ['rose', '薔薇曲線'], ['liss', 'リサージュ'], ['phyllo', '葉序の螺旋'], ['attr', 'アトラクタ'], ['wave', '波']];
const ease = (e) => e * e * (3 - 2 * e);
const near = (v) => Math.abs(v - Math.round(v)) < 0.02;

/* the formula itself, with its numbers, for the card */
function formula(f, k) {
  if (f === 'home') return '切り取った場所へ戻る（ずらし ' + k.toFixed(2) + '）';
  if (f === 'scatter') return '低食い違い列 R₂ で一様に、寄り ' + k.toFixed(2);
  if (f === 'rose') return 'r = cos(' + (1 + k * 8).toFixed(2) + ' θ)';
  if (f === 'liss') return 'x = sin(2t + π/2),  y = sin(' + (2 + k * 5).toFixed(2) + ' t)';
  if (f === 'phyllo') return 'θₙ = n × ' + (137.508 + (k - 0.5) * 40).toFixed(2) + '°,  r = √n';
  if (f === 'attr') { const a = -1.4 + (k - 0.5) * 0.9, d = 0.7 + (k - 0.5) * 0.8; return 'xₙ₊₁ = sin(' + a.toFixed(2) + ' yₙ) + cos(' + a.toFixed(2) + ' xₙ),  yₙ₊₁ = sin(1.6 xₙ) + ' + d.toFixed(2) + ' cos(1.6 yₙ)'; }
  if (f === 'wave') return 'y = sin(' + (1.5 + k * 3).toFixed(2) + ' · 2πx + 行)、' + (3 + Math.round(k * 9)) + ' 行';
  return '';
}

/* the home tiling: where each scrap was cut from (fractions of the ground) */
function homeTiles(N, aspect) {
  const cols = Math.max(1, Math.round(Math.sqrt(N * aspect))), rows = Math.max(1, Math.ceil(N / cols));
  const T = { x: new Float64Array(N), y: new Float64Array(N), cw: 1 / cols, ch: 1 / rows };
  for (let i = 0; i < N; i++) { const c = i % cols, r = (i / cols) | 0; T.x[i] = (c + 0.5) / cols; T.y[i] = (r + 0.5) / rows; }
  return T;
}

/* a formation: position (fractions), size multiplier and angle per scrap.
   rank[i] is the scrap's place along the curve (ordered by its home angle,
   so scraps travel to the nearby part of the figure) */
function formation(f, k, N, T, rank, aspect) {
  const X = new Float64Array(N), Y = new Float64Array(N), S = new Float64Array(N).fill(1), A = new Float64Array(N);
  const ax = aspect >= 1 ? 1 / aspect : 1, ay = aspect >= 1 ? 1 : aspect; // keep figures round on any ground
  const put = (i, x, y, ang) => { X[i] = 0.5 + x * 0.44 * ax; Y[i] = 0.5 + y * 0.44 * ay; A[i] = ang; };
  if (f === 'home') {
    for (let i = 0; i < N; i++) {
      X[i] = T.x[i] + (hash(i, 201) - 0.5) * k * T.cw * 1.6; Y[i] = T.y[i] + (hash(i, 202) - 0.5) * k * T.ch * 1.6;
      A[i] = (hash(i, 203) - 0.5) * k * 0.8; S[i] = -1; // -1: the size it was cut at
    }
  } else if (f === 'scatter') {
    const g = 1.32471795724474602596, a1 = 1 / g, a2 = 1 / (g * g);
    const C = [0, 1, 2, 3].map((j) => [hash(j, 211), hash(j, 212)]);
    for (let i = 0; i < N; i++) {
      const r = rank[i];
      let x = (0.5 + a1 * (r + 1)) % 1, y = (0.5 + a2 * (r + 1)) % 1;
      const c = C[i % 4]; x += (c[0] - x) * k * 0.75; y += (c[1] - y) * k * 0.75;
      X[i] = 0.05 + x * 0.9; Y[i] = 0.05 + y * 0.9; A[i] = (hash(i, 213) - 0.5) * 0.9; S[i] = 0.55 + hash(i, 214) * 0.9;
    }
  } else if (f === 'rose') {
    const n = 1 + k * 8, turns = near(n) ? (Math.round(n) % 2 ? 1 : 2) : 3;
    for (let i = 0; i < N; i++) {
      const th = (rank[i] + 0.5) / N * TAU * turns, r = Math.cos(n * th), r2 = Math.cos(n * (th + 0.01));
      const x = r * Math.cos(th), y = r * Math.sin(th), x2 = r2 * Math.cos(th + 0.01), y2 = r2 * Math.sin(th + 0.01);
      put(i, x, y, Math.atan2(y2 - y, x2 - x)); S[i] = 0.45 + 0.75 * Math.abs(r);
    }
  } else if (f === 'liss') {
    const b = 2 + k * 5, turns = near(b) ? 1 : 2;
    for (let i = 0; i < N; i++) {
      const t = (rank[i] + 0.5) / N * TAU * turns, x = Math.sin(2 * t + Math.PI / 2), y = Math.sin(b * t);
      put(i, x, y, Math.atan2(b * Math.cos(b * t), 2 * Math.cos(2 * t + Math.PI / 2))); S[i] = 0.6 + 0.5 * Math.abs(Math.cos(b * t));
    }
  } else if (f === 'phyllo') {
    const div = (137.508 + (k - 0.5) * 40) * Math.PI / 180;
    for (let i = 0; i < N; i++) {
      const n = rank[i], r = Math.sqrt((n + 0.5) / N), th = n * div;
      put(i, r * Math.cos(th), r * Math.sin(th), th + Math.PI / 2); S[i] = 0.35 + 1.1 * r;
    }
  } else if (f === 'attr') {
    const a = -1.4 + (k - 0.5) * 0.9, d = 0.7 + (k - 0.5) * 0.8, b = 1.6, c = 1.0;
    let x = 0.1, y = 0.1;
    for (let j = 0; j < 50; j++) { const nx = Math.sin(a * y) + c * Math.cos(a * x); y = Math.sin(b * x) + d * Math.cos(b * y); x = nx; }
    const P = new Float64Array(N * 2);
    for (let n = 0; n < N; n++) {
      for (let j = 0; j < 7; j++) { const nx = Math.sin(a * y) + c * Math.cos(a * x); y = Math.sin(b * x) + d * Math.cos(b * y); x = nx; }
      P[n * 2] = x / (1 + Math.abs(c)); P[n * 2 + 1] = y / (1 + Math.abs(d));
    }
    for (let i = 0; i < N; i++) {
      const n = rank[i], m = (n + 1) % N;
      put(i, P[n * 2], P[n * 2 + 1], Math.atan2(P[m * 2 + 1] - P[n * 2 + 1], P[m * 2] - P[n * 2])); S[i] = 0.5 + hash(i, 221) * 0.6;
    }
  } else if (f === 'wave') {
    const rows = 3 + Math.round(k * 9), fr = 1.5 + k * 3, per = Math.ceil(N / rows);
    for (let i = 0; i < N; i++) {
      const n = rank[i], row = (n / per) | 0, u = ((n % per) + 0.5) / per;
      const y = (row + 0.5) / rows + 0.045 * Math.sin(TAU * fr * u + row), dy = 0.045 * TAU * fr * Math.cos(TAU * fr * u + row);
      X[i] = 0.04 + u * 0.92; Y[i] = 0.04 + y * 0.92; A[i] = Math.atan(dy / 0.92); S[i] = 0.7 + 0.4 * hash(i, 231);
    }
  }
  return { X, Y, S, A, f };
}

/* scissor cut: a rectangle with some corners snipped off and edges slanted */
function scrapShape(i, jag) {
  let P = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  if (jag <= 0) return P;
  const out = [];
  for (let c = 0; c < 4; c++) {
    const p = P[c], prev = P[(c + 3) % 4], next = P[(c + 1) % 4];
    const jx = (hash(i * 8 + c, 241) - 0.5) * jag * 0.16, jy = (hash(i * 8 + c, 242) - 0.5) * jag * 0.16;
    if (hash(i * 8 + c, 243) < jag * 0.85) {
      const d1 = 0.08 + hash(i * 8 + c, 244) * jag * 0.45, d2 = 0.08 + hash(i * 8 + c, 245) * jag * 0.45;
      out.push([p[0] + (prev[0] - p[0]) * d1 + jx, p[1] + (prev[1] - p[1]) * d1 + jy]);
      out.push([p[0] + (next[0] - p[0]) * d2 + jx, p[1] + (next[1] - p[1]) * d2 + jy]);
    } else out.push([p[0] + jx, p[1] + jy]);
  }
  return out;
}

/* drawImage with the source rectangle kept inside the image (Safari draws
   nothing when it reaches outside) */
function drawCut(g, img, iw, ih, sx, sy, sw, sh, dx, dy, dw, dh) {
  const x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(iw, sx + sw), y1 = Math.min(ih, sy + sh);
  if (x1 - x0 < 0.5 || y1 - y0 < 0.5) return;
  const kx = dw / sw, ky = dh / sh;
  g.drawImage(img, x0, y0, x1 - x0, y1 - y0, dx + (x0 - sx) * kx, dy + (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
}

/* a corner as something to cut from: this layer (the input) or a photograph */
function picture(k, src, W, H, doc, scale) {
  if (k >= 0 && E.sources[k]) {
    const s = E.sources[k], kf = Math.max(doc[0] / s.w, doc[1] / s.h) * scale, bp = doc[0] / W;
    return { img: s.cv, iw: s.w, ih: s.h, at: (fx, fy) => [(fx * doc[0] - doc[0] / 2) / kf + s.w / 2, (fy * doc[1] - doc[1] / 2) / kf + s.h / 2], spb: bp / kf };
  }
  const cv = E.mk(W, H), g = cv.getContext('2d'), id = g.createImageData(W, H), d = id.data;
  for (let i = 0; i < src.length; i += 4) { const a = src[i + 3]; if (!a) continue; const q = 255 / a; d[i] = src[i] * q; d[i + 1] = src[i + 1] * q; d[i + 2] = src[i + 2] * q; d[i + 3] = a; }
  g.putImageData(id, 0, 0);
  const sc = 1 / scale;
  return { img: cv, iw: W, ih: H, at: (fx, fy) => [(fx - 0.5) * W * sc + W / 2, (fy - 0.5) * H * sc + H / 2], spb: sc };
}

E.register('cutout', {
  name: '切り抜きの式', group: 'cut', from: '鋏と数式',
  note: '二枚を鋏で切った切れ端にし、切れ端を数式の形に並べます。変化を動かすと、切れ端は形1から形2へ一枚ずつ飛び移り、その途中で入れ替わりの分だけ相手の絵に変わります。「切り取った場所」に戻すと元の絵に組み上がります。',
  params: [
    ['N', '枚数', 3, 1500, 240, { log: 1, int: 1, grp: 'scissors' }], ['size', '大きさ', 0.01, 0.6, 0.055, { log: 1, grp: 'scissors' }], ['jag', '鋏', 0, 1, 0.45, { grp: 'scissors' }],
    ['mix', '混ざり', 0, 1, 0, { grp: 'pics' }], ['swap', '入れ替わり', 0, 1, 1, { grp: 'pics' }], ['bs', 'B の大きさ', 0.25, 4, 1, { log: 1, grp: 'pics' }],
    ['k1', '形1 の係数', 0, 1, 0.15, { grp: 'f1' }], ['k2', '形2 の係数', 0, 1, 0.38, { grp: 'f2' }],
    ['v', '変化', 0, 1, 0, { grp: 'move' }], ['stag', 'ばらけ', 0, 1, 0.6, { grp: 'move' }], ['turn', '回転', 0, 1, 0.7, { grp: 'move' }],
  ],
  opts: { srcs: [-1, 1], f1: 'home', f2: 'attr', base: false, cyc: false },
}, (fx, src, W, H, info) => {
  const p = fx.p, doc = info.doc, N = Math.max(1, Math.round(p.N)), aspect = doc[0] / doc[1], Lb = Math.max(W, H);
  const T = homeTiles(N, aspect);
  // rank: order along a figure = home angle around the centre
  const idx = Array.from({ length: N }, (_, i) => i);
  idx.sort((a, b) => Math.atan2(T.y[a] - 0.5, (T.x[a] - 0.5) * aspect) - Math.atan2(T.y[b] - 0.5, (T.x[b] - 0.5) * aspect) || a - b);
  const rank = new Int32Array(N); idx.forEach((i, r) => { rank[i] = r; });
  const F1 = formation(fx.o.f1, p.k1, N, T, rank, aspect), F2 = formation(fx.o.f2, p.k2, N, T, rank, aspect);
  const pics = [picture(fx.o.srcs[0], src, W, H, doc, 1), picture(fx.o.srcs[1], src, W, H, doc, p.bs)];
  // cut size: the home tile, a little larger so the reassembled picture has no gaps
  const hw = T.cw * W * 1.22, hh = T.ch * H * 1.22, base = p.size * Lb, asp = hh / hw;
  const out = E.mk(W, H), g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  if (fx.o.base) { const id = g.createImageData(W, H), d = id.data; for (let i = 0; i < src.length; i += 4) { const a = src[i + 3]; if (!a) continue; const q = 255 / a; d[i] = src[i] * q; d[i + 1] = src[i + 1] * q; d[i + 2] = src[i + 2] * q; d[i + 3] = a; } g.putImageData(id, 0, 0); }
  const order = idx.slice().sort((a, b) => hash(a, 251) - hash(b, 251));
  for (const i of order) {
    const e = ease(clamp(p.v * (1 + p.stag) - p.stag * hash(i, 252), 0, 1));
    const x = (F1.X[i] + (F2.X[i] - F1.X[i]) * e) * W, y = (F1.Y[i] + (F2.Y[i] - F1.Y[i]) * e) * H;
    // in a figure each scrap has its own proportions; at home it is its tile
    const pa = 0.65 + 0.7 * hash(i, 255), as1 = F1.S[i] < 0 ? asp : pa, as2 = F2.S[i] < 0 ? asp : pa;
    const w1 = F1.S[i] < 0 ? hw : base * F1.S[i], w2 = F2.S[i] < 0 ? hw : base * F2.S[i], w = w1 + (w2 - w1) * e, hgt = w * (as1 + (as2 - as1) * e);
    let a1 = F1.f === 'home' ? F1.A[i] : F1.A[i] * p.turn, a2 = F2.f === 'home' ? F2.A[i] : F2.A[i] * p.turn;
    let da = a2 - a1; da -= TAU * Math.round(da / TAU);
    const ang = a1 + da * e;
    // which picture: B for a share of scraps (混ざり); some switch on the way (入れ替わり)
    let s = hash(i, 253) < p.mix ? 1 : 0;
    if (hash(i, 254) < p.swap && e > 0.5) s = 1 - s;
    const P = pics[s], [sx, sy] = P.at(T.x[i], T.y[i]), sw = hw * P.spb, sh = hh * P.spb;
    const shp = scrapShape(i, p.jag);
    g.save(); g.translate(x, y); g.rotate(ang);
    g.beginPath(); shp.forEach((q, j) => g[j ? 'lineTo' : 'moveTo'](q[0] * w, q[1] * hgt)); g.closePath(); g.clip();
    drawCut(g, P.img, P.iw, P.ih, sx - sw / 2, sy - sh / 2, sw, sh, -w / 2, -hgt / 2, w, hgt);
    g.restore();
  }
  const d = g.getImageData(0, 0, W, H).data;
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a < 255) { d[i] = d[i] * a / 255; d[i + 1] = d[i + 1] * a / 255; d[i + 2] = d[i + 2] * a / 255; } }
  return d;
});

/* 巡る: when 変化 reaches 1, 形2 becomes 形1 and a new figure comes next */
function cycleOn(fx) {
  const keys = FORMS.map((f) => f[0]).filter((f) => f !== 'home');
  const cur = fx.o.f2, nextI = (keys.indexOf(cur) + 1) % keys.length;
  fx.o.f1 = cur; fx.p.k1 = fx.p.k2;
  fx.o.f2 = keys[nextI === keys.indexOf(cur) ? (nextI + 1) % keys.length : nextI];
  fx.p.k2 = (fx.p.k2 + 0.382) % 1;
  fx.p.v = 0;
}
Object.assign(E, { FORMS, formula, cycleOn });
})();
