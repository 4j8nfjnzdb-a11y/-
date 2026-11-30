// Uchikomi pads: what a hit does, where it lands, and the rhythm that fires it.
//
// The sheet only changes where it is hit and stays still between hits.
// Every operation is local and has a direction; none is centred on the
// frame, none mirrors, none spins around a point. A pad holds a short chain
// of operations (order matters), a cut shape, a size, and two rules: where
// its hits land and which way they point. The rules are what keep a page of
// hits from becoming an even scatter: a Lévy walker (mostly small steps,
// now and then a long jump), a tape head that works across the page line by
// line, or a hunt for the page's own bright, dark or busy places.
// Pure logic; tools/test.js also runs it in Node.

function UchiPads() {
  const P = (id, n, d, o = {}) => Object.assign({ id, n, d }, o);
  const OPS = [
    { id: 'stamp', k: '貼る', src: true, desc: '素材から切り取った紙片を貼る。影が落ちる。', params: [P('shadow', '影', .5), P('zoom', '切り取りの倍率', .4), P('pick', '切り取る所', 0, { choice: ['ばらばら', '同じ所', '打つ所と同じ'] })] },
    { id: 'tear', k: '裂く', desc: '紙を破り、破れ目の向こう側をずらす。隙間に下地が見える。', params: [P('slide', 'ずらし', .7), P('open', '開き', .35)] },
    { id: 'drag', k: '引く', desc: '指でこすったように、向きに沿って絵を引きずる。', params: [P('reach', '届く長さ', .75), P('soft', '柔らかさ', .35)] },
    { id: 'scrape', k: '擦る', desc: '行ごとにある点の色をつかんで、向きに沿って引き延ばす。', params: [P('row', '行の太さ', .3), P('density', '密度', .6)] },
    { id: 'stutter', k: '刻む', desc: 'ビートリピート。細い帯を切り出して、向きに沿って何度も繰り返す。', params: [P('slice', '帯の幅', .14), P('decay', '減衰', .12), P('drift', '段ずれ', .5)] },
    { id: 'stretch', k: '伸ばす', desc: 'タイムストレッチ。ある所から先を、向きに沿って引き伸ばす。', params: [P('amount', '伸び', .65)] },
    { id: 'burn', k: '焼く', src: true, desc: '重ね焼き。素材の紙片を、明るい方・掛け・差などで焼き付ける。', params: [P('mode', '焼き方', 0, { choice: ['重ねる', '掛ける', '差', '明るい方'] }), P('zoom', '切り取りの倍率', .4), P('pick', '切り取る所', 0, { choice: ['ばらばら', '同じ所', '打つ所と同じ'] })] },
    { id: 'crush', k: '砕く', desc: '紙の一部を粗い升目と少ない色数に落とす。升目は向きに沿って傾く。', params: [P('cell', '升の大きさ', .35), P('levels', '色の少なさ', .5)] },
    { id: 'punch', k: '抜く', src: true, desc: '穴を開けて、その位置の素材をのぞかせる。', params: [P('shadow', '穴の影', .6)] },
    { id: 'bleed', k: '滲む', desc: '水を含んだように滲ませ、縁に色が溜まる。', params: [P('spread', '広がり', .5), P('rim', '縁の溜まり', .5)] },
    { id: 'crumple', k: '皺', desc: '紙を揉んだ皺。折れ目に光と影がつき、絵がずれる。', params: [P('fine', '細かさ', .45), P('depth', '深さ', .5)] },
    { id: 'erase', k: '削る', desc: '消しゴムや紙やすりで、向きに沿って紙の地まで削る。', params: [P('grain', '筋の強さ', .6)] },
    { id: 'bend', k: '化け', src: true, desc: 'データベンド。紙と素材の色を 8 ビットの数として XOR する。', params: [P('shift', '桁ずらし', 0), P('zoom', '切り取りの倍率', .4), P('pick', '切り取る所', 2, { choice: ['ばらばら', '同じ所', '打つ所と同じ'] })] },
  ];
  OPS.forEach((o) => o.params.forEach((p) => { if (p.choice) p.d = p.d / Math.max(1, p.choice.length - 1); }));
  const OP = Object.fromEntries(OPS.map((o, i) => [o.id, Object.assign(o, { index: i })]));
  const SHAPES = [['scrap', '紙片'], ['blob', '塊'], ['strip', '帯'], ['stroke', '筆']];
  const WHERE = [['levy', 'レヴィ飛行'], ['walk', '酔歩'], ['tape', 'テープ'], ['bright', '明るい所'], ['dark', '暗い所'], ['edge', '輪郭'], ['margin', '余白'], ['fixed', '一点']];
  const DIRS = [['fixed', '決まった向き'], ['motion', '動いた向き'], ['contour', '輪郭に沿う'], ['slope', '明暗を登る'], ['random', 'ばらばら']];
  const SRCS = [['a', 'A'], ['b', 'B'], ['c', 'C'], ['sheet', '紙']];
  const INKS = [['朱', '#c8442f'], ['藍', '#26476b'], ['黄土', '#b0863a'], ['緑青', '#3f8a75'], ['墨', '#2e2c29'], ['紅', '#b2304f'], ['群青', '#3a4c9e'], ['鉛', '#6b7076']];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const idx = (list, id) => Math.max(0, list.findIndex((x) => x[0] === id));
  const choice = (p, v) => Math.round(clamp(v, 0, 1) * (p.choice.length - 1));

  function op(id, src = 'a', p = {}) { const d = OP[id]; return { id, src, p: Object.assign(Object.fromEntries(d.params.map((x) => [x.id, x.d])), p) }; }
  function pad(k, o) {
    return Object.assign({ name: INKS[k][0], color: INKS[k][1], ops: [], shape: 'scrap', size: .22, aspect: .55, strength: .9, jitter: .4,
      where: 'levy', dir: 'motion', angle: 0, x: .5, y: .5, prob: 1, steps: new Array(16).fill(0) }, o);
  }
  // eight pads to start from: each a different act, each landing by a different rule
  function defaults() {
    const on = (...s) => { const a = new Array(16).fill(0); for (const i of s) a[i] = 1; return a; };
    return [
      pad(0, { ops: [op('stamp', 'b', { shadow: .6 }), op('tear', 'a', { slide: .8 })], shape: 'scrap', size: .26, aspect: .7, where: 'levy', dir: 'random', steps: on(0, 10) }),
      pad(1, { ops: [op('drag')], shape: 'stroke', size: .34, aspect: .22, where: 'levy', dir: 'motion', steps: euclid(3, 16, 2) }),
      pad(2, { ops: [op('scrape', 'a', { row: .25, density: .7 })], shape: 'strip', size: .45, aspect: .12, where: 'tape', dir: 'fixed', angle: 0, steps: euclid(5, 16, 1) }),
      pad(3, { ops: [op('stutter', 'a', { slice: .2, drift: .4 })], shape: 'strip', size: .4, aspect: .18, where: 'bright', dir: 'contour', steps: on(6, 14) }),
      pad(4, { ops: [op('punch', 'c', { shadow: .7 })], shape: 'scrap', size: .16, aspect: .9, where: 'dark', dir: 'random', steps: on(4) }),
      pad(5, { ops: [op('burn', 'b', { mode: 1 / 3 }), op('bleed', 'a', { rim: .7 })], shape: 'blob', size: .3, aspect: .8, where: 'walk', dir: 'random', strength: .7, steps: on(8) }),
      pad(6, { ops: [op('crumple', 'a', { depth: .6 })], shape: 'blob', size: .32, aspect: .75, where: 'margin', dir: 'random', steps: on(12) }),
      pad(7, { ops: [op('stretch', 'a', { amount: .5 }), op('crush', 'a', { cell: .3 })], shape: 'strip', size: .38, aspect: .2, where: 'edge', dir: 'slope', steps: on(2, 15) }),
    ];
  }

  // Euclidean rhythm: k hits spread as evenly as possible over n steps, rotated
  function euclid(k, n, rot = 0) {
    const out = new Array(n).fill(0); k = clamp(Math.round(k), 0, n);
    if (!k) return out;
    for (let i = 0; i < n; i++) if (Math.floor(i * k / n) !== Math.floor((i - 1) * k / n)) out[i] = 1;
    out[0] = 1; // the pattern starts on a hit; rotation moves it
    const r = ((rot % n) + n) % n;
    return out.map((_, i) => out[(i - r + n) % n]);
  }

  // where the next hit lands. state holds each pad's walker; grid is the
  // page read back small (lum[], w, h) for the rules that follow the picture.
  function lumAt(grid, x, y) {
    if (!grid) return .5;
    const gx = clamp(x * (grid.w - 1), 0, grid.w - 1), gy = clamp(y * (grid.h - 1), 0, grid.h - 1), i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
    const g = (a, b) => grid.lum[clamp(b, 0, grid.h - 1) * grid.w + clamp(a, 0, grid.w - 1)];
    return (g(i, j) * (1 - fx) + g(i + 1, j) * fx) * (1 - fy) + (g(i, j + 1) * (1 - fx) + g(i + 1, j + 1) * fx) * fy;
  }
  function gradAt(grid, x, y) { const e = 1.5 / (grid ? grid.w : 32); return [lumAt(grid, x + e, y) - lumAt(grid, x - e, y), lumAt(grid, x, y + e) - lumAt(grid, x, y - e)]; }
  function reflect(v) { if (v < .04) v = .08 - v; if (v > .96) v = 1.92 - v; return clamp(v, .04, .96); }
  function where(pd, st, grid, rng, touch) {
    const s = st || {}; if (s.x == null) { s.x = .2 + rng() * .6; s.y = .2 + rng() * .6; }
    let x = s.x, y = s.y;
    const pick = (score) => { let best = null, bs = -1e9; for (let i = 0; i < 18; i++) { const cx = .06 + rng() * .88, cy = .06 + rng() * .88, sc = score(cx, cy) + rng() * .04; if (sc > bs) { bs = sc; best = [cx, cy]; } } return best; };
    switch (pd.where) {
      case 'levy': { const a = rng() * 6.2832, L = Math.min(.55, .018 * Math.pow(Math.max(1e-4, rng()), -1 / 1.4)); x = reflect(x + Math.cos(a) * L); y = reflect(y + Math.sin(a) * L); break; }
      case 'walk': { const gs = () => { let u = 0; for (let i = 0; i < 4; i++) u += rng(); return (u - 2) / 1.15; }; x = reflect(x + gs() * .035); y = reflect(y + gs() * .035); break; }
      case 'tape': { const step = Math.max(.04, pd.size * .55); x += step; if (x > .96) { x = .04 + rng() * .04; y += Math.max(.05, pd.size * pd.aspect * 1.3); if (y > .96) y = .04 + rng() * .04; } y = clamp(y + (rng() - .5) * .01, .04, .96); break; }
      case 'bright': [x, y] = pick((cx, cy) => lumAt(grid, cx, cy)); break;
      case 'dark': [x, y] = pick((cx, cy) => -lumAt(grid, cx, cy)); break;
      case 'edge': [x, y] = pick((cx, cy) => { const g = gradAt(grid, cx, cy); return Math.hypot(g[0], g[1]) * 6; }); break;
      case 'margin': [x, y] = pick((cx, cy) => -Math.min(cx, cy, 1 - cx, 1 - cy) * 4); break;
      case 'fixed': x = pd.x; y = pd.y; break;
    }
    if (touch) { x = touch[0]; y = touch[1]; }
    const vx = x - s.x, vy = y - s.y;
    s.x = x; s.y = y; if (Math.hypot(vx, vy) > 1e-4) s.ang = Math.atan2(vy, vx);
    return { x, y, st: s };
  }
  function direction(pd, s, grid, rng, x, y, strokeAng) {
    if (strokeAng != null && (pd.dir === 'motion' || pd.dir === 'random')) return strokeAng;
    switch (pd.dir) {
      case 'fixed': return pd.angle * Math.PI;
      case 'motion': return s.ang ?? rng() * 6.2832;
      case 'contour': { const g = gradAt(grid, x, y); return Math.hypot(g[0], g[1]) < 1e-4 ? rng() * 6.2832 : Math.atan2(g[1], g[0]) + Math.PI / 2; }
      case 'slope': { const g = gradAt(grid, x, y); return Math.hypot(g[0], g[1]) < 1e-4 ? rng() * 6.2832 : Math.atan2(g[1], g[0]); }
      default: return rng() * 6.2832;
    }
  }

  // one hit of a pad at (x, y) pointing at ang: the engine ops, in order
  function hit(pd, x, y, ang, asp, rng, srcAsp) {
    const sz = pd.size * (1 + (rng() - .5) * pd.jitter * 1.4), half = [sz / 2, Math.max(.004, sz * pd.aspect / 2)];
    const seed = rng() * 100;
    return pd.ops.map((o) => {
      const d = OP[o.id], p = [0, 0, 0, 0];
      d.params.forEach((q, i) => { if (i < 4) p[i] = o.p[q.id]; });
      const e = { op: d.index, c: [x, 1 - y], th: -ang, half, shape: idx(SHAPES, pd.shape), k: pd.strength, p, seed: seed + d.index * 1.7, src: o.src };
      if (d.src) {
        const pickP = d.params.find((q) => q.id === 'pick'), how = pickP ? choice(pickP, o.p.pick) : 2;
        const zoomP = d.params.find((q) => q.id === 'zoom'), zoom = zoomP ? Math.pow(2, (o.p.zoom - .4) * 3) : 1;
        const sa = (srcAsp && srcAsp[o.src]) || asp;
        e.srcS = zoom; e.srcAsp = sa;
        if (how === 2) { e.srcC = null; } // the source at the same place as the hit (cover fit)
        else {
          const st = o._pick || (o._pick = [.2 + rng() * .6, .2 + rng() * .6]);
          const r = how === 1 ? st : [.1 + rng() * .8, .1 + rng() * .8];
          e.srcC = [r[0], 1 - r[1]];
        }
      }
      return e;
    });
  }

  // ---------- dice: a family per pad, chains that cross families ----------
  const FAM = { cut: ['stamp', 'tear', 'punch'], smear: ['drag', 'scrape', 'stutter', 'stretch'], surface: ['bleed', 'crumple', 'erase', 'crush'], mix: ['burn', 'bend'] };
  const SHAPE_FOR = { stamp: ['scrap', 'blob'], tear: ['scrap'], punch: ['scrap', 'blob'], drag: ['stroke', 'blob'], scrape: ['strip', 'scrap'], stutter: ['strip'], stretch: ['strip', 'scrap'], bleed: ['blob'], crumple: ['blob', 'scrap'], erase: ['stroke', 'strip'], crush: ['scrap', 'strip'], burn: ['blob', 'scrap'], bend: ['scrap', 'strip'] };
  function rollPad(k, rng, avail) {
    const pickA = (a) => a[Math.floor(rng() * a.length)];
    const fams = Object.keys(FAM), first = pickA(fams), n = Math.min(3, 1 + Math.floor(rng() * rng() * 3.2));
    const ops = []; let fam = first;
    for (let i = 0; i < n; i++) {
      const id = pickA(FAM[fam]), d = OP[id];
      const o = op(id, pickA(avail.length ? avail : ['a']));
      for (const q of d.params) o.p[q.id] = q.choice ? Math.floor(rng() * q.choice.length) / Math.max(1, q.choice.length - 1) : clamp(q.d + (rng() - .5) * .7, 0, 1);
      if (d.src && rng() < .15) o.src = 'sheet';
      ops.push(o); fam = pickA(fams.filter((f) => f !== fam));
    }
    const shape = pickA(SHAPE_FOR[ops[0].id]);
    const long = shape === 'strip' || shape === 'stroke';
    return pad(k, { ops, shape, size: .12 + rng() * .32, aspect: long ? .08 + rng() * .2 : .45 + rng() * .5, strength: .55 + rng() * .45, jitter: rng() * .7,
      where: pickA(WHERE.map((w) => w[0]).filter((w) => w !== 'fixed')), dir: pickA(DIRS.map((d) => d[0])), angle: rng(), x: .2 + rng() * .6, y: .2 + rng() * .6 });
  }
  function rollPattern(pads, rng) {
    for (const p of pads) { const k = rng() < .2 ? 0 : Math.floor(rng() * rng() * 7) + 1; p.steps = euclid(k, 16, Math.floor(rng() * 16)); p.prob = rng() < .3 ? .4 + rng() * .5 : 1; }
  }
  const label = (pd) => pd.ops.map((o) => OP[o.id].k.slice(0, 1)).join('→') || '空';

  return { OPS, OP, SHAPES, WHERE, DIRS, SRCS, INKS, defaults, op, pad, euclid, where, direction, hit, rollPad, rollPattern, label, lumAt, clamp, choice };
}
if (typeof module !== 'undefined') module.exports = UchiPads;
