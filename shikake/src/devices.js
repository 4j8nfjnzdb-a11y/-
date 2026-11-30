// Shikake devices: six sketches of apparatus for cutting and laying pictures,
// each built on one constraint taken from painting, photography or the cut-up,
// each driven only by faders and by numbers that are shown.
//
// L = { W, H, A, B, C (canvases fitted to W x H), lum: { A, B, C } (Float32,
// half resolution, lw x lh) }. Every render is deterministic: the same fader
// values give the same picture, so nothing moves unless a fader does.

function ShikakeDevices(N) {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const F = (id, n, min, max, step, d, fmt) => ({ id, n, min, max, step, d, fmt });
  const Ch = (id, n, opts, d) => ({ id, n, opts, d });
  const src = (L, k) => (k === 'B' ? L.B : k === 'C' ? L.C : L.A);
  function lumAt(L, k, x, y) { const a = L.lum[k]; if (!a) return .5; const lx = clamp(Math.round(x / L.W * (L.lw - 1)), 0, L.lw - 1), ly = clamp(Math.round(y / L.H * (L.lh - 1)), 0, L.lh - 1); return a[ly * L.lw + lx]; }
  function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // 1 ---------------------------------------------------------------------
  // Burroughs/Gysin: cut a page across the middle both ways, rearrange the
  // four. Constraint here: one rule for the four quarters, applied at every
  // scale at once (and optionally trading coarse for fine digits). Applying it
  // again and again must eventually give the page back; the period is shown.
  function cutupMap(d, perm, turn) {
    const n = 1 << d, total = n * n, dest = new Int32Array(total);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const q = [];
      for (let l = d - 1; l >= 0; l--) q.push(((x >> l) & 1) | (((y >> l) & 1) << 1));
      const p = q.map((v) => perm[v]);
      const r = p.map((_, i) => p[(i + turn) % d]);
      let nx = 0, ny = 0; for (const v of r) { nx = (nx << 1) | (v & 1); ny = (ny << 1) | (v >> 1); }
      dest[y * n + x] = ny * n + nx;
    }
    return dest;
  }
  function period(dest) {
    const seen = new Uint8Array(dest.length); let lcm = 1;
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    for (let i = 0; i < dest.length; i++) { if (seen[i]) continue; let len = 0, j = i; while (!seen[j]) { seen[j] = 1; j = dest[j]; len++; } lcm = lcm / gcd(lcm, len) * len; if (lcm > 1e9) return Infinity; }
    return lcm;
  }
  const cutup = {
    id: 'cutup', k: '十字切り', from: 'Burroughs と Gysin のカットアップ：頁を縦横の十字で四つに切り、並べ替えて新しい頁にする。',
    rule: '四つの並べ替え規則を一つだけ選び、それを大きい升から小さい升まで同時に当てはめる。「桁回し」で大きさの階層を入れ替える。何回か繰り返すと、必ず元の頁に戻る。',
    faders: [F('depth', '深さ', 1, 6, 1, 3), F('rule', '規則', 0, 23, 1, 9), F('turn', '桁回し', 0, 5, 1, 0), F('times', '回数', 0, 36, 1, 1), F('mixB', 'B を差す層', 0, 6, 1, 0), F('gap', '切り代', 0, 8, 1, 1)],
    choices: [],
    render(ctx, L, p, info) {
      const d = p.depth, n = 1 << d, perm = N.PERMS[p.rule], turn = p.turn % d;
      const once = cutupMap(d, perm, turn), per = period(once);
      let dest = Int32Array.from({ length: n * n }, (_, i) => i);
      for (let k = 0; k < p.times; k++) dest = dest.map((v) => once[v]);
      ctx.fillStyle = '#111'; ctx.fillRect(0, 0, L.W, L.H);
      const tw = L.W / n, th = L.H / n, g = p.gap;
      for (let i = 0; i < n * n; i++) {
        const sx = i % n, sy = Math.floor(i / n), j = dest[i], dx = j % n, dy = Math.floor(j / n);
        let useB = false;
        if (p.mixB > 0 && p.mixB <= d) { const l = d - p.mixB; useB = (((sx >> l) & 1) | (((sy >> l) & 1) << 1)) === 0; }
        ctx.drawImage(useB ? L.B : L.A, sx * tw, sy * th, tw, th, dx * tw + g / 2, dy * th + g / 2, Math.max(1, tw - g), Math.max(1, th - g));
      }
      info.push(`規則 ${N.permName(perm)}　升 ${n}×${n}`, `一回の操作の周期：${per} 回で元に戻る　（いま ${p.times % per} / ${per}）`);
    },
  };

  // 2 ---------------------------------------------------------------------
  // Arp & Taeuber, Morellet's telephone directory, OuPeinPo's equal measure.
  // Constraint: which picture fills a cell is decided by an outside stream
  // of numbers read along a path; the painter only chooses the stream, the
  // path and where to start reading. "Equal" forces equal counts.
  const stream = {
    id: 'stream', k: '数の流れ', from: 'Arp と Taeuber「偶然の法則による正方形」、Morellet が電話帳の数の偶奇で 4 万の升を塗り分けた絵、OuPeinPo の「色を同じ量に」。',
    rule: '升に入る絵を決めるのは数だけ。数の源と、升を読む道筋と、読み始める桁を選ぶ。「等量」にすると、どの素材もちょうど同じ升数になる。',
    faders: [F('cols', '升（横）', 4, 96, 1, 24), F('offset', '読み始め', 0, 2000, 1, 0), F('k', '素材の数', 2, 4, 1, 2), F('shift', '中身のずれ', 0, 100, 1, 0)],
    choices: [Ch('stream', '数の源', N.STREAMS, 'pi'), Ch('order', '読む道筋', N.ORDERS, 'rows'), Ch('equal', '量', [['free', 'そのまま'], ['equal', '等量']], 'free')],
    render(ctx, L, p, info) {
      const cols = p.cols, rows = Math.max(1, Math.round(cols * L.H / L.W)), cw = L.W / cols, ch = L.H / rows;
      const path = N.order(p.order, cols, rows), total = path.length, k = p.k;
      let img = null;
      if (p.stream === 'image') img = path.map(([x, y]) => lumAt(L, 'A', (x + .5) * cw, (y + .5) * ch));
      const s = N.stream(p.stream, total, p.offset, img);
      const quota = Array.from({ length: k }, (_, i) => Math.floor(total / k) + (i < total % k ? 1 : 0)), used = new Array(k).fill(0);
      const layers = [L.A, L.B, L.C, null];
      ctx.fillStyle = '#efeae0'; ctx.fillRect(0, 0, L.W, L.H);
      path.forEach(([x, y], i) => {
        let v = s[i] % k;
        if (p.equal === 'equal') { let t = 0; while (used[v] >= quota[v] && t < k) { v = (v + 1) % k; t++; } }
        used[v]++;
        const lay = k === 4 && v === 3 ? null : layers[v];
        if (!lay) return;
        const off = (s[i] / 9 - .5) * 2 * p.shift / 100 * cw * 2;
        ctx.drawImage(lay, clamp(x * cw + off, 0, L.W - cw), y * ch, cw, ch, x * cw, y * ch, cw + .5, ch + .5);
      });
      const names = ['A', 'B', 'C', '紙'];
      info.push(`使った数：${Array.from(s.slice(0, 60)).join('')}${total > 60 ? '…' : ''}`, `升 ${total}：` + used.map((u, i) => `${names[i]} ${u}`).join('　'));
    },
  };

  // 3 ---------------------------------------------------------------------
  // Duchamp, 3 Standard Stoppages: a metre of thread dropped from a metre
  // became a new unit of length. Constraint: every cut is a copy of one
  // fallen ruler, laid end to end; the ruler is fixed once dropped ("canned
  // chance"), or taken from one row of the photograph's own light.
  function ruler(p, L) {
    const pts = [];
    if (p.origin === 'row') {
      const y = p.row / 100 * (L.H - 1), n = 160; let m = 0; const v = [];
      for (let i = 0; i < n; i++) { const l = lumAt(L, 'A', i / (n - 1) * (L.W - 1), y); v.push(l); m += l / n; }
      v.forEach((l, i) => pts.push([i / (n - 1), (l - m) * p.wiggle / 100 * .5]));
    } else {
      const rnd = mulberry(p.drop * 7919 + 13), n = 200; let a = (rnd() - .5) * .3, x = 0, y = 0, va = 0;
      pts.push([0, 0]);
      for (let i = 0; i < n; i++) { va = va * .9 + (rnd() - .5) * .22 * p.wiggle / 100; a = a * .97 + va; x += Math.cos(a) / n; y += Math.sin(a) / n; pts.push([x, y]); }
    }
    return pts;
  }
  const SPACING = [['even', '等間隔'], ['golden', '黄金比で詰める'], ['fib', 'フィボナッチ'], ['pi', 'π の桁']];
  const ALT = [['alt', '交互'], ['thue', 'トゥエ＝モース'], ['pi', 'π の偶奇'], ['a', 'A だけ']];
  const stoppage = {
    id: 'stoppage', k: '落ちた定規', from: 'Duchamp「3 つの停止原器」：1m の糸を 1m の高さから落とし、その曲線を新しい長さの単位（定規）にした。',
    rule: '切る線はすべて一本の定規の写し。定規は一度落としたら変えない（落とし番号で呼び出す）。写真の一行の明暗から定規を作ることもできる。帯ごとのずれは数で決まる。',
    faders: [F('cuts', '本数', 1, 24, 1, 7), F('angle', '角度', 0, 180, 1, 8, (v) => v + '°'), F('drop', '落とし番号', 1, 500, 1, 3), F('row', '写真の行', 0, 100, 1, 50, (v) => v + '%'), F('wiggle', 'たわみ', 0, 100, 1, 55), F('shift', 'ずれ', 0, 100, 1, 30)],
    choices: [Ch('origin', '定規の出どころ', [['drop', '落とした糸'], ['row', '写真の一行']], 'drop'), Ch('spacing', '並べ方', SPACING, 'golden'), Ch('alt', 'A と B', ALT, 'thue')],
    render(ctx, L, p, info) {
      const unit = ruler(p, L), span = unit[unit.length - 1][0] - unit[0][0], drop = unit[unit.length - 1][1] - unit[0][1];
      const th = p.angle * Math.PI / 180, c = Math.cos(th), s = Math.sin(th), D = Math.hypot(L.W, L.H), cx = L.W / 2, cy = L.H / 2;
      // lay copies of the unit end to end across the diagonal, in units of the frame width
      const line = []; let ox = -D / L.W / 2 - span, oy = 0;
      while (ox < D / L.W / 2 + span) { for (const [x, y] of unit) line.push([ox + x - unit[0][0], oy + y - unit[0][1]]); ox += span; oy += drop; }
      const yMean = line.reduce((a, q) => a + q[1], 0) / line.length;
      const K = p.cuts, pos = [];
      const pi = N.stream('pi', K + 1);
      if (p.spacing === 'golden') { for (let i = 0; i < K; i++) pos.push(N.frac((i + 1) * N.PHI)); pos.sort((a, b) => a - b); }
      else if (p.spacing === 'fib') { const f = [1, 1]; while (f.length < K) f.push(f[f.length - 1] + f[f.length - 2]); let acc = 0; const tot = f.slice(0, K).reduce((a, b) => a + b, 0) + 1; for (let i = 0; i < K; i++) { acc += f[i]; pos.push(acc / tot); } }
      else if (p.spacing === 'pi') { let acc = 0; const w = Array.from(pi.slice(0, K + 1), (v) => v + 1), tot = w.reduce((a, b) => a + b, 0); for (let i = 0; i < K; i++) { acc += w[i]; pos.push(acc / tot); } }
      else for (let i = 0; i < K; i++) pos.push((i + 1) / (K + 1));
      const toXY = (u, v) => [cx + (u * c - v * s), cy + (u * s + v * c)];
      const curve = (t) => line.map(([x, y]) => toXY(x * L.W, (y - yMean) * L.W + (t - .5) * D));
      const cut = [null, ...pos.map(curve), null];
      const tm = (i) => { let x = i, b = 0; while (x) { b ^= x & 1; x >>= 1; } return b; };
      const digits = N.stream('pi', K + 2, 7);
      ctx.drawImage(L.A, 0, 0);
      for (let j = 0; j <= K; j++) {
        const useB = p.alt === 'alt' ? j % 2 === 1 : p.alt === 'thue' ? tm(j) === 1 : p.alt === 'pi' ? digits[j] % 2 === 1 : false;
        const shift = (digits[j] / 9 - .5) * 2 * p.shift / 100 * L.W * .35;
        ctx.save(); ctx.beginPath();
        const top = cut[j] || line.map(([x]) => toXY(x * L.W, -D)), bot = cut[j + 1] || line.map(([x]) => toXY(x * L.W, D));
        top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        for (let i = bot.length - 1; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
        ctx.closePath(); ctx.clip();
        ctx.drawImage(useB ? L.B : L.A, shift * c, shift * s);
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1;
      for (const k of cut) if (k) { ctx.beginPath(); k.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); }
      info.push(`定規：長さ 1 の線が、横に ${span.toFixed(3)} だけ届く${p.origin === 'row' ? `（写真の ${p.row}% の行から）` : `（落とし番号 ${p.drop}）`}`, `切り口 ${K} 本、帯 ${K + 1} 枚、定規の写し ${Math.round(line.length / unit.length)} 本ぶん`);
    },
  };

  // 4 ---------------------------------------------------------------------
  // Nees, "Schotter"; Molnar's "1% disorder". Constraint: disorder is only a
  // function of place (along one direction, with a chosen curve); how each
  // piece is disturbed comes from a low-discrepancy sequence, so the
  // disturbance is spread evenly and is the same every time.
  const disorder = {
    id: 'disorder', k: '乱れの勾配', from: 'Nees「Schotter」（下へ行くほど正方形が崩れる）、Molnar の「1% の無秩序」。',
    rule: '乱れは場所だけで決まる。ある向きに進むほど、決めた曲線で強くなる。各片の回り方とずれ方は乱数でなく、均等に散らばる数列（R2）から配る。「乱す割合」を下げると、選ばれた片だけが乱れる。',
    faders: [F('cols', '片（横）', 4, 60, 1, 16), F('amount', '乱れ', 0, 100, 1, 60), F('curve', '曲がり', 25, 400, 1, 160, (v) => (v / 100).toFixed(2)), F('axis', '向き', 0, 359, 1, 90, (v) => v + '°'), F('frac', '乱す割合', 1, 100, 1, 100, (v) => v + '%')],
    choices: [Ch('under', '下に敷く', [['B', 'B'], ['paper', '紙'], ['black', '黒']], 'B')],
    render(ctx, L, p, info) {
      const cols = p.cols, rows = Math.max(1, Math.round(cols * L.H / L.W)), tw = L.W / cols, th = L.H / rows;
      if (p.under === 'B') ctx.drawImage(L.B, 0, 0); else { ctx.fillStyle = p.under === 'black' ? '#0c0c0c' : '#efeae0'; ctx.fillRect(0, 0, L.W, L.H); }
      const a = p.axis * Math.PI / 180, ax = Math.cos(a), ay = Math.sin(a);
      const proj = (x, y) => ((x / L.W - .5) * ax + (y / L.H - .5) * ay) / (Math.abs(ax) * .5 + Math.abs(ay) * .5) * .5 + .5;
      const tiles = [];
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const i = y * cols + x, t = clamp(proj((x + .5) * tw, (y + .5) * th), 0, 1);
        let D = p.amount / 100 * Math.pow(t, p.curve / 100);
        if (p.frac < 100) D = N.frac((i + 1) * N.PHI) < p.frac / 100 ? p.amount / 100 : 0;
        tiles.push({ x, y, i, D });
      }
      tiles.sort((u, v) => u.D - v.D);
      let moved = 0;
      for (const q of tiles) {
        const [u, v] = N.r2(q.i), w = N.frac(u * 7.13 + v * 3.7);
        const rot = q.D * (u - .5) * 1.8, dx = q.D * (v - .5) * tw * 2.4, dy = q.D * (w - .5) * th * 2.4;
        if (q.D > .001) moved++;
        ctx.save(); ctx.translate((q.x + .5) * tw + dx, (q.y + .5) * th + dy); ctx.rotate(rot);
        ctx.drawImage(L.A, q.x * tw, q.y * th, tw, th, -tw / 2, -th / 2, tw + .5, th + .5);
        ctx.restore();
      }
      info.push(`片 ${tiles.length} 枚のうち、乱れたもの ${moved} 枚`, p.frac < 100 ? `乱す片は ⌊(i+1)φ⌋ の端数が ${p.frac}% 未満のもの` : `乱れ = ${(p.amount / 100).toFixed(2)} × 位置^${(p.curve / 100).toFixed(2)}`);
    },
  };

  // 5 ---------------------------------------------------------------------
  // Stezaker: "maybe just one cut"; OuPeinPo's constraints by edges.
  // Constraint: only straight cuts; across every seam, B slides along the cut
  // to where its light continues A's best (the offset is computed).
  // how well B's light continues A's across a seam: normalised correlation of
  // the two profiles running along the cut, so structure must line up (two
  // flat stretches do not count as a match)
  function matchOffset(L, ox, oy, tx, ty, nx, ny, half, R) {
    const step = 4, side = 3, S = [];
    for (let s = -half; s <= half; s += step) { const x = ox + tx * s - nx * side, y = oy + ty * s - ny * side; if (x >= 0 && y >= 0 && x < L.W && y < L.H) S.push([s, lumAt(L, 'A', x, y)]); }
    let best = 0, bestC = -2;
    for (let o = -R; o <= R; o += 2) {
      let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      for (const [s, a] of S) { const x = ox + tx * (s + o) + nx * side, y = oy + ty * (s + o) + ny * side; if (x < 0 || y < 0 || x >= L.W || y >= L.H) continue; const b = lumAt(L, 'B', x, y); n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; }
      if (n < 16) continue;
      const va = saa - sa * sa / n, vb = sbb - sb * sb / n; if (va < 1e-4 * n || vb < 1e-4 * n) continue;
      const c = (sab - sa * sb / n) / Math.sqrt(va * vb) - Math.abs(o) / R * .02;
      if (c > bestC) { bestC = c; best = o; }
    }
    return [best, bestC];
  }
  const onecut = {
    id: 'onecut', k: '一刀', from: 'Stezaker の「理想は、たった一つの切り込み」。目や歯を合わせて二枚をつなぐコラージュ。OuPeinPo の「縁による制約」。',
    rule: '切るのは直線だけ。切り口の向こうは B。B は切り口に沿って滑り、切り口の手前と向こうの明暗の起伏が最もよく揃う位置で止まる（正規化相互相関）。そのずらし量は計算で決まる。',
    faders: [F('cuts', '切り込み', 1, 9, 1, 1), F('angle', '角度', 0, 180, 1, 78, (v) => v + '°'), F('pos', '位置', 0, 100, 1, 50, (v) => v + '%'), F('gap', '間隔', 2, 60, 1, 18, (v) => v + '%'), F('match', '合わせ', 0, 100, 1, 100, (v) => v + '%'), F('nudge', '手のずらし', -100, 100, 1, 0)],
    choices: [],
    render(ctx, L, p, info) {
      const th = p.angle * Math.PI / 180, tx = Math.cos(th), ty = Math.sin(th), nx = -ty, ny = tx, D = Math.hypot(L.W, L.H), cx = L.W / 2, cy = L.H / 2;
      const K = p.cuts, gap = p.gap / 100 * D * .5, base = (p.pos / 100 - .5) * D * .6;
      const lines = Array.from({ length: K }, (_, i) => base + (i - (K - 1) / 2) * gap);
      ctx.drawImage(L.A, 0, 0);
      const notes = [];
      for (let j = 0; j < K; j += 2) {
        const a = lines[j], b = j + 1 < K ? lines[j + 1] : D;
        const ox = cx + nx * a, oy = cy + ny * a;
        const [o, e] = matchOffset(L, ox, oy, tx, ty, nx, ny, D * .5, Math.round(L.W * .25));
        const off = o * p.match / 100 + p.nudge / 100 * L.W * .25;
        notes.push(`${off >= 0 ? '+' : ''}${Math.round(off)}px（合い ${e < -1 ? '—' : e.toFixed(2)}）`);
        ctx.save(); ctx.beginPath();
        const P = (u, v) => [cx + tx * u + nx * v, cy + ty * u + ny * v];
        const q = [P(-D, a), P(D, a), P(D, b), P(-D, b)];
        q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.clip();
        ctx.drawImage(L.B, -tx * off, -ty * off);
        ctx.restore();
      }
      info.push(`切り込み ${K} 本、B の帯 ${Math.ceil(K / 2)} 枚`, '切り口ごとの B のずらし：' + notes.join('　'));
    },
  };

  // 6 ---------------------------------------------------------------------
  // OuPeinPo's colour measurement: the colours used are present in equal
  // quantities. Constraint: k colours cover exactly equal areas; which colour
  // goes where is decided only by rank (of brightness, hue or warmth), and the
  // colours themselves can be taken, rank for rank, from another picture.
  const equal = {
    id: 'equal', k: '等量', from: 'OuPeinPo の色の計量の制約：使う色を、点の数・面積・重さで同じ量にする。',
    rule: 'k 色が画面のちょうど同じ面積を占める。どこにどの色が来るかは、A の明暗などの順位だけで決まる。色そのものは、同じ順位にある B や C の色を移すこともできる。',
    faders: [F('k', '色の数', 2, 16, 1, 5), F('smooth', '塊の大きさ', 0, 100, 1, 25), F('edge', '紙の段差', 0, 100, 1, 40)],
    choices: [Ch('key', '順位の基準', [['lum', '明るさ'], ['hue', '色相'], ['warm', '赤み'], ['row', '縦の位置と明るさ']], 'lum'), Ch('pal', '色の出どころ', [['A', 'A'], ['B', 'B'], ['C', 'C']], 'B')],
    render(ctx, L, p, info) {
      const w = Math.max(40, Math.round(L.W / 3)), h = Math.max(30, Math.round(L.H / 3)), n = w * h, k = p.k;
      const work = document.createElement('canvas'); work.width = w; work.height = h; const g = work.getContext('2d', { willReadFrequently: true });
      const pix = (lay) => { g.drawImage(lay, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
      const keyOf = (d, i, y) => { const r = d[i * 4] / 255, gg = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255, l = .2126 * r + .7152 * gg + .0722 * b;
        if (p.key === 'warm') return r - b; if (p.key === 'row') return l * .5 + y / h * .5;
        if (p.key === 'hue') { const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b); if (mx - mn < .02) return -1 + l; let hh = mx === r ? (gg - b) / (mx - mn) : mx === gg ? 2 + (b - r) / (mx - mn) : 4 + (r - gg) / (mx - mn); return ((hh / 6) + 1) % 1; }
        return l; };
      const dA = pix(L.A); let key = new Float32Array(n); for (let i = 0; i < n; i++) key[i] = keyOf(dA, i, Math.floor(i / w));
      const rad = Math.round(p.smooth / 100 * 10);
      if (rad > 0) { const t = new Float32Array(n); for (let pass = 0; pass < 2; pass++) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, c = 0; for (let k2 = -rad; k2 <= rad; k2++) { const xx = pass ? x : clamp(x + k2, 0, w - 1), yy = pass ? clamp(y + k2, 0, h - 1) : y; s += key[yy * w + xx]; c++; } t[y * w + x] = s / c; } key.set(t); } }
      const idx = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => key[a] - key[b] || a - b);
      const group = new Uint8Array(n); idx.forEach((pi, r) => { group[pi] = Math.min(k - 1, Math.floor(r * k / n)); });
      const dP = pix(src(L, p.pal)), keyP = new Float32Array(n); for (let i = 0; i < n; i++) keyP[i] = keyOf(dP, i, Math.floor(i / w));
      const idxP = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => keyP[a] - keyP[b] || a - b);
      const pal = Array.from({ length: k }, () => [0, 0, 0, 0]);
      idxP.forEach((pi, r) => { const gi = Math.min(k - 1, Math.floor(r * k / n)), q = pal[gi]; q[0] += dP[pi * 4]; q[1] += dP[pi * 4 + 1]; q[2] += dP[pi * 4 + 2]; q[3]++; });
      const col = pal.map((q) => [q[0] / q[3], q[1] / q[3], q[2] / q[3]]);
      const out = g.createImageData(w, h), area = new Array(k).fill(0), e = p.edge / 100;
      for (let i = 0; i < n; i++) {
        const gi = group[i], x = i % w, y = Math.floor(i / w); area[gi]++;
        let [r, gg, b] = col[gi];
        // a paper step: where a lighter rank meets a darker one above-left, a thin shadow
        if (e > 0 && x > 0 && y > 0 && (group[i - 1] > gi || group[i - w] > gi)) { r *= 1 - .35 * e; gg *= 1 - .35 * e; b *= 1 - .35 * e; }
        out.data[i * 4] = r; out.data[i * 4 + 1] = gg; out.data[i * 4 + 2] = b; out.data[i * 4 + 3] = 255;
      }
      g.putImageData(out, 0, 0);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(work, 0, 0, L.W, L.H); ctx.imageSmoothingEnabled = true;
      info.push(`${k} 色の面積（画素）：${area.join('・')}`, '色：' + col.map((c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')).join(' '));
    },
  };

  return { LIST: [cutup, stream, stoppage, disorder, onecut, equal], cutupMap, period, matchOffset };
}
if (typeof module !== 'undefined') module.exports = ShikakeDevices;
