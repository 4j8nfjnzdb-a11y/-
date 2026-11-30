// Kairo modules: what each module is, how patches are wired, and the
// control-rate side (LFOs, clocks, chaos, ...) that runs on the CPU.
//
// Image modules are audio processes rebuilt on pictures (delay, comb filter,
// granular, bitcrush, wavefolder, ring modulation, FM, vocoder, sidechain,
// databending, datamosh) or mathematical processes (reaction-diffusion,
// coordinate maps, sorting). There is deliberately no blur, brightness or
// hue box: a tone control without a process behind it is a tracing of an
// existing editor, and the point here is texture that comes from the process.
//
// Every parameter has a control jack. A patch may loop: a cable that goes
// back up the chain reads the previous frame, as in a modular feedback patch.
// Pure logic; tools/test.js runs it in Node as well.

function KairoModules() {
  const D = {};
  const img = (id, n) => ({ id, t: 'img', n });
  const cv = (id, n) => ({ id, t: 'cv', n });
  const P = (id, n, d, o = {}) => Object.assign({ id, n, d }, o);
  const C = (id, n, choice, d = 0) => ({ id, n, choice, d: choice.length > 1 ? d / (choice.length - 1) : 0 });
  function def(type, o) { D[type] = Object.assign({ type, ins: [], outs: [], params: [] }, o); }

  // ---------- sources ----------
  def('src', { k: '素材', r: 'sozai', cat: 'src', mode: 0, latch: ['hold', '止める'], desc: 'A・B・C の写真や動画。「止め」に信号が来ている間、その一こまで止まる。', ins: [cv('hold', '止め')], outs: [img('out', '出')],
    params: [C('which', '素材', ['A', 'B', 'C']), P('zoom', '寄り', .5), P('x', '横', .5), P('y', '縦', .5)] });
  def('osc', { k: '発振', r: 'hasshin', cat: 'src', mode: 1, desc: '縞の波。FM に画像をつなぐと、その明暗で波の位相がずれ、版画のような線になる。', ins: [img('fm', 'FM')], outs: [img('out', '出')],
    params: [P('freq', '周波', .45), P('angle', '向き', .1), P('shape', '波形', 0, { lo: '正弦', hi: '矩形' }), P('phase', '位相', 0), P('index', 'FM 量', .45), P('spread', '色ずれ', .2), P('drift', '流れ', .55)] });
  def('noise', { k: '雑音', r: 'zatsuon', cat: 'src', mode: 2, desc: 'ゆっくり動く雑音の場。単独より、鍵や地図や FM の素として使う。', outs: [img('out', '出')],
    params: [P('scale', '粒度', .4), P('speed', '速さ', .3), P('detail', '細かさ', .5), C('kind', '種類', ['滑らか', '細胞', '稜線']), P('color', '色', .3)] });

  // ---------- processes ----------
  def('echo', { k: '遅延', r: 'chien', cat: 'fx', mode: 3, state: true, desc: 'テープエコー。前のこまを寄せ・回し・色を回して重ね続ける。帰還を上げると自分の中で育つ。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('fb', '帰還', .78), P('zoom', '寄り', .53), P('turn', '回り', .52), P('dx', '横ずれ', .5), P('dy', '縦ずれ', .5), P('hue', '色の回り', .56), C('way', '重ね', ['足す', '明るい方', '差'])] });
  def('comb', { k: '櫛', r: 'kushi', cat: 'fx', mode: 4, desc: '櫛形フィルタ。ずらした写しを何枚も足す。符号を交互にすると、平らな所が消えて縁だけが鳴る。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('taps', '枚数', .45), P('gap', '間隔', .25), P('angle', '向き', 0), P('decay', '減衰', .7), C('sign', '符号', ['同じ', '交互'], 1), P('pitch', '写しの伸縮', .5)] });
  def('grain', { k: '粒', r: 'tsubu', cat: 'fx', mode: 5, desc: 'グラニュラー。読み位置のまわりから小さな粒を拾って画面に撒く。読み位置を揺らすと雲が流れる。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('size', '粒の大きさ', .4), P('spray', '散り', .35), P('sx', '読み位置 横', .5), P('sy', '読み位置 縦', .5), P('pitch', '粒の中の伸縮', .5), P('density', '密度', .85), P('rate', '粒の寿命', .25), P('window', '窓', .65, { lo: '角', hi: '丸い' })] });
  def('crush', { k: '砕', r: 'kudaki', cat: 'fx', mode: 6, desc: 'ビットクラッシャー。色の段数と、標本化の細かさを落とす。標本点を揺らすと折り返しのような崩れが出る。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('bits', '段数', .3), P('rate', '標本の粗さ', .3), P('jitter', '標本の揺れ', .2), P('dither', 'ディザ', .35), P('angle', '格子の傾き', 0)] });
  def('fold', { k: '折', r: 'ori', cat: 'fx', mode: 7, desc: 'ウェーブフォルダー。明るさを上げすぎた所を折り返す。位置を折ると、画面そのものが鏡で畳まれる。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('gain', '利得', .4), P('bias', '片寄り', .5), C('where', '折る所', ['色', '位置', '両方']), P('folds', '位置の折り数', .3), P('spread', '色ごとのずれ', .3)] });
  def('drive', { k: '歪', r: 'hizumi', cat: 'fx', mode: 8, desc: 'ウェーブシェイパー。明暗を曲線で潰す。正弦にすると強く押した所が何度も裏返る。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('drive', '押し込み', .45), C('curve', '曲線', ['なめらか', '角', '正弦']), P('asym', '非対称', .5), P('bias', '片寄り', .5), P('dry', '元の音', 0)] });
  def('ring', { k: '環', r: 'wa', cat: 'fx', mode: 9, desc: 'リング変調。二枚を中心からの振れとして掛け合わせる。搬送をつながなければ内蔵の縞を使う。', ins: [img('in', '入'), img('car', '搬送')], outs: [img('out', '出')],
    params: [P('freq', '縞の周波', .35), P('angle', '縞の向き', .2), C('way', '掛け方', ['リング', 'AM', '位相']), P('depth', '深さ', 1)] });
  def('filter', { k: '濾', r: 'koshi', cat: 'fx', mode: 10, desc: '共振フィルタ。大きさで濾し分け、共振を上げると縁のまわりに輪が鳴る。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('cut', '切る大きさ', .4), P('res', '共振', .45), P('type', '型', .5, { lo: '低域', hi: '高域' }), P('gain', '利得', .3)] });
  def('voc', { k: '声色', r: 'kowairo', cat: 'mix', mode: 11, desc: 'ボコーダー。「形」の細部を、「色」の大まかな色の上で喋らせる。', ins: [img('mod', '形'), img('car', '色')], outs: [img('out', '出')],
    params: [P('band', '帯域', .5), P('detail', '細部の強さ', .55), P('layers', '二つ目の帯', .5)] });
  def('gate', { k: '門', r: 'mon', cat: 'mix', mode: 12, desc: 'サイドチェイン。「鍵」の明るさで「入」を通したり、「代わり」に入れ替えたりする。', ins: [img('in', '入'), img('key', '鍵'), img('alt', '代わり')], outs: [img('out', '出')],
    params: [P('th', '閾', .5), P('soft', '柔らかさ', .2), C('way', '効き方', ['門', '押し下げ']), C('inv', '向き', ['そのまま', '逆'])] });
  def('bits', { k: '化け', r: 'bake', cat: 'mix', mode: 13, desc: 'データベンド。色を 8 ビットの数として扱い、XOR や桁の回転で二枚を混ぜる。b がなければ座標の XOR 模様。', ins: [img('a', 'a'), img('b', 'b')], outs: [img('out', '出')],
    params: [C('op', '演算', ['XOR', 'AND', 'OR', '足し回し', '引き回し', '桁回し']), P('keep', '残す桁', .75), P('shift', 'b の桁ずらし', 0), P('scale', '模様の粗さ', .4), C('chan', '色の扱い', ['そのまま', '入れ替え', '明暗'])] });
  def('mosh', { k: '崩', r: 'kuzushi', cat: 'fx', mode: 14, state: true, flow: true, button: ['rf', '刷新'], desc: 'データモッシュ。こまを更新せず、入ってくる映像の動きだけで前の絵を引きずる。「刷新」で今の絵に戻る。', ins: [img('in', '入'), cv('rf', '刷新')], outs: [img('out', '出')],
    params: [P('leak', '漏れ', .06), P('push', '引きずり', .5), P('auto', '自動刷新', 0, { lo: '切', hi: '短い' }), P('block', '塊の大きさ', .5)] });
  def('rd', { k: '増殖', r: 'zoshoku', cat: 'fx', mode: 15, rd: true, button: ['rs', '撒き直す'], desc: '反応拡散（グレイ・スコット）。入力の明るい所から模様が育ち、餌と死の比で斑・迷路・泡に変わる。', ins: [img('in', '入'), cv('rs', '撒き直し')], outs: [img('out', '出')],
    params: [P('feed', '餌', .4), P('kill', '死', .55), P('speed', '速さ', .5), P('grain', '模様の大きさ', .45), P('seed', '入力の効き', .5), P('tint', '入力の色', .5)] });
  def('bleed', { k: '滲', r: 'nijimi', cat: 'fx', mode: 16, state: true, desc: '流れの中の墨。入力を少しずつ落とし、見えない渦に運ばせて滲ませる。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('ink', '墨の量', .25), P('flow', '流れ', .45), P('curl', '渦の大きさ', .4), P('fade', '褪せ', .08), P('spread', '広がり', .3), C('way', '落とし方', ['重ねる', '置く'])] });
  def('coords', { k: '座標', r: 'zahyo', cat: 'fx', mode: 17, desc: '座標の写像。巻く・開く・対数螺旋・渦・鏡で、画面の位置そのものを入れ替える。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [C('way', '写像', ['巻く', '開く', '螺旋', '渦', '鏡']), P('amount', '量', .5), P('cx', '中心 横', .5), P('cy', '中心 縦', .5), P('repeat', '繰り返し', .2), P('spin', '回転の速さ', .55)] });
  def('time', { k: '時', r: 'toki', cat: 'fx', mode: 18, hist: true, desc: 'スリットスキャン。直前の約 2 秒を覚え、場所ごとに違う過去を見せる。地図をつなぐとその明暗が遅れになる。', ins: [img('in', '入'), img('map', '地図')], outs: [img('out', '出')],
    params: [P('depth', '深さ', .7), C('shape', '遅れの形', ['縦', '横', '円', '地図', '雑音']), P('steps', '段', 0)] });
  def('smear', { k: '走', r: 'hashiri', cat: 'fx', mode: 19, desc: 'サンプル＆ホールド。行ごとにある点の色をつかんで、そのまま引き延ばす。閾を上げると明るい所だけが走る。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('amount', '量', .55), P('span', '長さ', .4), P('angle', '向き', 0), P('rate', 'つかみ直す速さ', .3), P('thick', '行の太さ', .38), P('th', '閾', 0)] });
  def('sort', { k: '並', r: 'narabi', cat: 'fx', mode: 22, sort: true, desc: '並べ替え。画面を升に切り、明るさや色相の順に並べ直す。量を下げると元の並びと混ざる。', ins: [img('in', '入')], outs: [img('out', '出')],
    params: [P('cells', '升の数', .45), C('order', '並べ方', ['行', '列', '渦', '蛇行']), P('amount', '量', 1), C('key', '基準', ['明るさ', '色相', '赤み']), P('shuffle', '崩し', 0)] });

  // ---------- mixing ----------
  def('mixer', { k: '混', r: 'kon', cat: 'mix', mode: 20, desc: '四つの入力を足す・重ねる・明るい方・差・掛けるで混ぜる。帰還ループの合流点に使う。', ins: [img('i0', '1'), img('i1', '2'), img('i2', '3'), img('i3', '4')], outs: [img('out', '出')],
    params: [P('l0', '1 の量', .67), P('l1', '2 の量', .67), P('l2', '3 の量', .67), P('l3', '4 の量', .67), C('way', '混ぜ方', ['足す', '重ねる', '明るい方', '差', '掛ける'])] });
  def('morph', { k: '移ろい', r: 'utsuroi', cat: 'mix', mode: 21, stage: true, desc: 'Kishimi の混ぜ方。P から Q へ、F の順番や力で移る。', ins: [img('P', 'P'), img('Q', 'Q'), img('F', 'F')], outs: [img('out', '出')],
    params: [C('mode', '混ぜ方', ['流れ', '閾', '変位', '周波', '細胞', '帯', '網', '色層', '不一致']), P('t', '度合い', .5), P('a', '一', .45), P('b', '二', .5), P('c', '三', .15)] });
  def('out', { k: '出力', r: 'shutsuryoku', cat: 'out', mode: 23, single: true, desc: '画面に出すもの。', ins: [img('in', '入')], outs: [] });

  // ---------- control (runs on the CPU, 0..1) ----------
  const rnd = Math.random;
  def('lfo', { k: '振', r: 'furi', cat: 'ctl', desc: 'LFO。ゆっくりから速くまで、五つの波形で揺れる。', outs: [cv('out', '出')],
    params: [P('rate', '速さ', .35), C('shape', '波形', ['正弦', '三角', '鋸', '矩形', '滑る乱']), P('phase', '位相', 0)],
    run(s, p, i, dt) {
      const hz = .02 * Math.pow(600, p.rate); s.ph = (s.ph || 0) + dt * hz;
      const x = s.ph + p.phase, f = x - Math.floor(x), k = Math.round(p.shape * 4);
      if (k === 4) { const a = Math.floor(x); if (s.k !== a) { s.k = a; s.a = s.b ?? rnd(); s.b = rnd(); } const u = f * f * (3 - 2 * f); return { out: s.a + (s.b - s.a) * u }; }
      return { out: k === 0 ? .5 + .5 * Math.sin(f * 6.2832) : k === 1 ? 1 - Math.abs(2 * f - 1) : k === 2 ? f : f < .5 ? 1 : 0 };
    } });
  def('clock', { k: '刻', r: 'kizami', cat: 'ctl', desc: 'クロック。拍ごとに門（オン・オフ）を出す。', outs: [cv('gate', '門')],
    params: [P('bpm', 'テンポ', .35, { fmt: (v) => Math.round(20 + v * 280) + ' BPM' }), C('div', '刻み', ['1', '1/2', '1/4', '1/8', '1/16'], 1), P('width', '門の幅', .3)],
    run(s, p, i, dt) { const bpm = 20 + p.bpm * 280, n = [1, 2, 4, 8, 16][Math.round(p.div * 4)] / 2; s.ph = (s.ph || 0) + dt * bpm / 60 * n; const f = s.ph - Math.floor(s.ph); return { gate: f < Math.max(.02, p.width) ? 1 : 0 }; } });
  def('sh', { k: '乱', r: 'ran', cat: 'ctl', desc: 'サンプル＆ホールド。きっかけごとに新しい値をつかむ。滑らせると酔歩になる。', ins: [cv('trig', 'きっかけ'), cv('src', '元')], outs: [cv('out', '出')],
    params: [P('rate', '内部の速さ', .3), P('slew', '滑り', .15), P('steps', '段', 0)],
    run(s, p, i, dt) {
      let fire = false;
      if (i.trig != null) { fire = i.trig > .5 && !(s.lt > .5); s.lt = i.trig; }
      else { s.ph = (s.ph || 0) + dt * .1 * Math.pow(200, p.rate); if (s.ph >= 1) { s.ph -= Math.floor(s.ph); fire = true; } }
      if (fire || s.tg == null) { let v = i.src != null ? i.src : rnd(); const n = Math.round(p.steps * 15); if (n > 0) v = Math.round(v * n) / n; s.tg = v; }
      s.v = s.v == null ? s.tg : s.v + (s.tg - s.v) * (p.slew < .01 ? 1 : 1 - Math.exp(-dt / (p.slew * p.slew * 3)));
      return { out: s.v };
    } });
  def('seq', { k: '列', r: 'retsu', cat: 'ctl', desc: '8 段のシーケンサー。クロックか内部の速さで一段ずつ進む。', ins: [cv('clk', 'クロック')], outs: [cv('out', '出'), cv('gate', '門')],
    params: [P('rate', '内部の速さ', .4), P('len', '段数', 1, { fmt: (v) => String(1 + Math.round(v * 7)) }), ...[.1, .8, .35, .6, .95, .2, .5, .7].map((d, k) => P('s' + k, String(k + 1), d))],
    run(s, p, i, dt) {
      const len = 1 + Math.round(p.len * 7); let adv = false, gate = 0;
      if (i.clk != null) { adv = i.clk > .5 && !(s.lc > .5); s.lc = i.clk; gate = i.clk; }
      else { s.ph = (s.ph || 0) + dt * .25 * Math.pow(64, p.rate); if (s.ph >= 1) { s.ph -= Math.floor(s.ph); adv = true; } gate = s.ph < .5 ? 1 : 0; }
      if (adv) s.st = ((s.st ?? -1) + 1) % len;
      s.st = (s.st ?? 0) % len;
      return { out: p['s' + s.st], gate, step: s.st };
    } });
  def('env', { k: '包', r: 'tsutsumi', cat: 'ctl', desc: 'エンベロープ。きっかけで立ち上がり、減衰して消える。繰り返すと自走する。', ins: [cv('trig', 'きっかけ')], outs: [cv('out', '出')],
    params: [P('atk', '立ち上がり', .1), P('dec', '減衰', .4), C('loop', '動き', ['一度', '繰り返す'], 1), P('curve', '曲がり', .5)],
    run(s, p, i, dt) {
      const A = .005 + Math.pow(p.atk, 2) * 3, Dd = .01 + Math.pow(p.dec, 2) * 6;
      if (i.trig != null) { if (i.trig > .5 && !(s.lt > .5)) s.t = 0; s.lt = i.trig; }
      s.t = (s.t ?? 0) + dt;
      if (Math.round(p.loop) && s.t > A + Dd) s.t = 0;
      const x = s.t < A ? s.t / A : Math.max(0, 1 - (s.t - A) / Dd), e = .3 + p.curve * 2.7;
      return { out: Math.pow(x, e) };
    } });
  def('chaos', { k: '渾沌', r: 'konton', cat: 'ctl', desc: 'カオス。ロジスティック写像かローレンツ系。予測できるようで繰り返さない三つの値。', outs: [cv('x', 'x'), cv('y', 'y'), cv('z', 'z')],
    params: [C('kind', '式', ['写像', 'ローレンツ'], 1), P('r', '荒れ', .7), P('rate', '速さ', .4), P('smooth', '滑らか', .3)],
    run(s, p, i, dt) {
      const sm = (k, v) => { s[k] = s[k] == null ? v : s[k] + (v - s[k]) * (p.smooth < .01 ? 1 : 1 - Math.exp(-dt / (p.smooth * .6))); return s[k]; };
      if (Math.round(p.kind) === 0) {
        const r = 3.5 + p.r * .5; s.ph = (s.ph || 0) + dt * Math.pow(60, p.rate);
        if (s.x == null || s.x <= 0 || s.x >= 1) s.x = .2 + rnd() * .6;
        while (s.ph >= 1) { s.ph -= 1; s.px = s.x; s.x = r * s.x * (1 - s.x); }
        return { x: sm('ox', s.x), y: sm('oy', s.px ?? s.x), z: sm('oz', Math.abs(s.x - (s.px ?? s.x))) };
      }
      if (s.lx == null) { s.lx = 1 + rnd(); s.ly = 1; s.lz = 20; }
      const rho = 18 + p.r * 30, h = Math.min(.01, dt * Math.pow(10, p.rate * 2 - 1) * .3), n = Math.max(1, Math.round(dt * Math.pow(10, p.rate * 2 - 1) * .3 / h));
      for (let k = 0; k < n; k++) { const dx = 10 * (s.ly - s.lx), dy = s.lx * (rho - s.lz) - s.ly, dz = s.lx * s.ly - 8 / 3 * s.lz; s.lx += dx * h; s.ly += dy * h; s.lz += dz * h; }
      return { x: sm('ox', clamp(.5 + s.lx / 50, 0, 1)), y: sm('oy', clamp(.5 + s.ly / 60, 0, 1)), z: sm('oz', clamp(s.lz / (rho * 1.6), 0, 1)) };
    } });
  def('follow', { k: '追', r: 'oi', cat: 'ctl', desc: 'エンベロープフォロワー。映像の明るさや動きの量を、制御の信号に変える。', ins: [img('img', '映像')], outs: [cv('out', '出')],
    params: [P('gain', '利得', .5), P('smooth', '滑らか', .35), C('what', '測るもの', ['明るさ', '動き']), C('zone', '場所', ['全体', '中央', '上', '下', '左', '右'])],
    run(s, p, i, dt) {
      const raw = s.read ? (Math.round(p.what) ? s.read.motion * 6 : s.read.lum) : 0;
      const v = clamp(raw * (p.gain * 2), 0, 1);
      s.v = s.v == null ? v : s.v + (v - s.v) * (p.smooth < .01 ? 1 : 1 - Math.exp(-dt / (p.smooth * .8)));
      return { out: s.v };
    } });
  def('pad', { k: '押', r: 'osu', cat: 'ctl', pad: true, desc: '手の信号。四角の中を押して動かすと x と y、押している間は門が開く。', outs: [cv('x', 'x'), cv('y', 'y'), cv('gate', '門')],
    params: [P('x', 'x', .5), P('y', 'y', .5), C('latch', '門', ['押す間', '切り替え'])],
    run(s, p) { return { x: p.x, y: p.y, gate: s.gate ? 1 : 0 }; } });
  def('math', { k: '算', r: 'san', cat: 'ctl', desc: '二つの信号の計算。b がなければつまみの値を使う。「段」は a を b の段数で刻む。', ins: [cv('a', 'a'), cv('b', 'b')], outs: [cv('out', '出')],
    params: [C('op', '演算', ['足す', '掛ける', '大きい方', '小さい方', '差', '段', '反転']), P('amt', 'b（ない時）', .5)],
    run(s, p, i) {
      const a = i.a ?? 0, b = i.b ?? p.amt, k = Math.round(p.op * 6);
      const n = Math.max(1, Math.round(b * 15));
      return { out: clamp(k === 0 ? a + b : k === 1 ? a * b * 2 : k === 2 ? Math.max(a, b) : k === 3 ? Math.min(a, b) : k === 4 ? Math.abs(a - b) : k === 5 ? Math.round(a * n) / n : 1 - a, 0, 1) };
    } });

  const CATS = [['src', '源'], ['fx', '加工'], ['mix', '混ぜる'], ['ctl', '制御'], ['out', '出口']];
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  const choiceIndex = (pd, v) => Math.round(clamp(v, 0, 1) * (pd.choice.length - 1));

  // ---------- patch ----------
  // patch = { mods: [{ id, type, p: { pid: base } }], cables: [{ from: [id, out], to: [id, in], amt }] }
  let hueSeed = 0;
  function newModule(patch, type) {
    const d = D[type];
    if (d.single && patch.mods.some((m) => m.type === type)) return patch.mods.find((m) => m.type === type);
    const id = patch.mods.reduce((a, m) => Math.max(a, m.id), 0) + 1;
    const m = { id, type, p: Object.fromEntries(d.params.map((x) => [x.id, x.d])), hue: (hueSeed = (hueSeed + 137.5) % 360), seed: (id * 7.31) % 10 };
    patch.mods.push(m);
    return m;
  }
  const mod = (patch, id) => patch.mods.find((m) => m.id === id);
  function inPorts(m) { const d = D[m.type]; return [...d.ins, ...d.params.map((x) => ({ id: 'p:' + x.id, t: 'cv', n: x.n, param: x.id }))]; }
  function portType(patch, id, port, dir) {
    const m = mod(patch, id); if (!m) return null;
    const list = dir === 'out' ? D[m.type].outs : inPorts(m);
    const q = list.find((x) => x.id === port); return q ? q.t : null;
  }
  function connect(patch, from, to, amt = .5) {
    const a = portType(patch, from[0], from[1], 'out'), b = portType(patch, to[0], to[1], 'in');
    if (!a || !b || a !== b) return false;
    patch.cables = patch.cables.filter((c) => !(c.to[0] === to[0] && c.to[1] === to[1]));
    patch.cables.push({ from: from.slice(), to: to.slice(), amt });
    return true;
  }
  function disconnect(patch, to) { const n = patch.cables.length; patch.cables = patch.cables.filter((c) => !(c.to[0] === to[0] && c.to[1] === to[1])); return n !== patch.cables.length; }
  function removeModule(patch, id) { patch.mods = patch.mods.filter((m) => m.id !== id); patch.cables = patch.cables.filter((c) => c.from[0] !== id && c.to[0] !== id); }
  const cableInto = (patch, id, port) => patch.cables.find((c) => c.to[0] === id && c.to[1] === port);

  // which image modules to render, in what order, and which cables run backwards
  // (those read the previous frame). Roots: the output, a cued module, and
  // whatever a follower watches.
  function compile(patch, cue) {
    const isImg = (m) => D[m.type].cat !== 'ctl';
    const imgIns = (m) => patch.cables.filter((c) => c.to[0] === m.id && D[m.type].ins.some((x) => x.id === c.to[1] && x.t === 'img'));
    const roots = patch.mods.filter((m) => m.type === 'out' || m.id === cue);
    for (const f of patch.mods.filter((m) => m.type === 'follow')) { const c = cableInto(patch, f.id, 'img'); if (c) { const s = mod(patch, c.from[0]); if (s) roots.push(s); } }
    const need = new Set(), stack = roots.map((m) => m.id);
    while (stack.length) { const id = stack.pop(); if (need.has(id)) continue; const m = mod(patch, id); if (!m || !isImg(m)) continue; need.add(id); for (const c of imgIns(m)) stack.push(c.from[0]); }
    // Kahn's algorithm; when only cycles remain, take the module earliest in the rack
    const order = [], placed = new Set(), back = new Set();
    const rackIndex = new Map(patch.mods.map((m, k) => [m.id, k]));
    const left = [...need].sort((a, b) => rackIndex.get(a) - rackIndex.get(b));
    while (left.length) {
      let k = left.findIndex((id) => imgIns(mod(patch, id)).every((c) => placed.has(c.from[0]) || !need.has(c.from[0])));
      if (k < 0) k = 0;
      const id = left.splice(k, 1)[0], m = mod(patch, id);
      for (const c of imgIns(m)) if (need.has(c.from[0]) && !placed.has(c.from[0])) back.add(c);
      order.push(id); placed.add(id);
    }
    const prevNeeded = new Set([...back].map((c) => c.from[0]));
    for (const id of order) { const d = D[mod(patch, id).type]; if (d.state || d.type === 'src') prevNeeded.add(id); }
    return { order, back, prevNeeded };
  }

  // control signals: every control module, then every parameter's effective value
  function runControls(patch, rt, dt) {
    for (const m of patch.mods) {
      const d = D[m.type]; if (d.cat !== 'ctl') continue;
      const s = rt.state[m.id] || (rt.state[m.id] = {});
      const ins = {};
      for (const port of d.ins) { if (port.t !== 'cv') continue; const c = cableInto(patch, m.id, port.id); if (c) ins[port.id] = valueOf(rt, c); }
      rt.out[m.id] = d.run(s, rt.eff[m.id] || m.p, ins, dt);
    }
    for (const m of patch.mods) {
      const d = D[m.type], e = {};
      for (const pd of d.params) {
        let v = m.p[pd.id];
        for (const c of patch.cables) if (c.to[0] === m.id && c.to[1] === 'p:' + pd.id) v += c.amt * 2 * (valueOf(rt, c) * 2 - 1);
        e[pd.id] = clamp(v, 0, 1);
      }
      rt.eff[m.id] = e;
    }
  }
  function valueOf(rt, c) { const o = rt.out[c.from[0]]; const v = o ? o[c.from[1]] : 0; return Number.isFinite(v) ? v : 0; }
  function gateIn(patch, rt, m, port) { const c = cableInto(patch, m.id, port); return c ? valueOf(rt, c) : null; }

  // ---------- starting patches ----------
  function build(spec, avail) {
    const patch = { mods: [], cables: [] }, ids = {};
    for (const [name, type, p] of spec.mods) { const m = newModule(patch, type); ids[name] = m.id; if (p) Object.assign(m.p, p); if (type === 'src' && p && p.which != null) m.p.which = Math.max(0, 'abc'.indexOf(p.which)) / 2; }
    for (const [a, ao, b, bi, amt] of spec.cables) connect(patch, [ids[a], ao], [ids[b], bi], amt ?? .5);
    return patch;
  }
  const PRESETS = [
    { id: 'cloud', n: '粒の雲', desc: '素材の中心から拾った粒を、ゆっくり動く読み位置でばら撒き、エコーで重ねる。', mods: [
      ['a', 'src', { which: 'a' }], ['g', 'grain', { spray: .5, size: .8, density: .7, window: .45, rate: .15 }], ['e', 'echo', { fb: .62, zoom: .55, hue: .52, way: .5 }], ['o', 'out'],
      ['l1', 'lfo', { rate: .18 }], ['l2', 'lfo', { rate: .13, shape: .25 }], ['r', 'sh', { rate: .35, slew: .3 }]],
      cables: [['a', 'out', 'g', 'in'], ['g', 'out', 'e', 'in'], ['e', 'out', 'o', 'in'], ['l1', 'out', 'g', 'p:sx', .3], ['l2', 'out', 'g', 'p:sy', .3], ['r', 'out', 'g', 'p:spray', .25]] },
    { id: 'engrave', n: '版画', desc: 'A の明暗で縞の位相を曲げて線にし、B とリング変調する。', mods: [
      ['a', 'src', { which: 'a' }], ['b', 'src', { which: 'b' }], ['o1', 'osc', { freq: .62, index: .6, spread: .12, drift: .52 }], ['r', 'ring', { way: .5 }], ['o', 'out'], ['c', 'chaos', { rate: .3 }]],
      cables: [['a', 'out', 'o1', 'fm'], ['o1', 'out', 'r', 'in'], ['b', 'out', 'r', 'car'], ['r', 'out', 'o', 'in'], ['c', 'x', 'o1', 'p:angle', .15], ['c', 'y', 'o1', 'p:index', .3]] },
    { id: 'mosh', n: '崩れる継ぎ目', desc: '乱が A と B を切り替え、崩が更新を止めて、切り替わりの動きだけで絵を引きずる。刻で刷新。', mods: [
      ['a', 'src', { which: 'a' }], ['b', 'src', { which: 'b' }], ['m', 'morph', { mode: 1 / 8, t: .5, b: .02 }], ['k', 'mosh', { leak: .03, push: .7 }], ['o', 'out'],
      ['ck', 'clock', { bpm: .25, div: .25 }], ['r', 'sh', { slew: 0 }], ['l', 'lfo', { rate: .3 }]],
      cables: [['a', 'out', 'm', 'P'], ['b', 'out', 'm', 'Q'], ['m', 'out', 'k', 'in'], ['k', 'out', 'o', 'in'], ['ck', 'gate', 'r', 'trig'], ['r', 'out', 'm', 'p:t', .5], ['l', 'out', 'm', 'p:a', .3]] },
    { id: 'growth', n: '増殖', desc: 'A の明るい所から反応拡散が育ち、B の色で喋る。', mods: [
      ['a', 'src', { which: 'a' }], ['b', 'src', { which: 'b' }], ['z', 'rd', { seed: .6, tint: .2 }], ['v', 'voc', { detail: .7 }], ['o', 'out'], ['l', 'lfo', { rate: .12, shape: .25 }]],
      cables: [['a', 'out', 'z', 'in'], ['z', 'out', 'v', 'mod'], ['b', 'out', 'v', 'car'], ['v', 'out', 'o', 'in'], ['l', 'out', 'z', 'p:kill', .08]] },
    { id: 'loop', n: '帰還の折り目', desc: '混で A と帰ってきた絵を合わせ、折って渦に巻いて、また混へ戻す。カオスが利得を揺らす。', mods: [
      ['a', 'src', { which: 'a' }], ['x', 'mixer', { l0: .45, l1: .6, way: .5 }], ['f', 'fold', { gain: .3 }], ['w', 'coords', { way: .75, amount: .35, spin: .6 }], ['o', 'out'], ['c', 'chaos', { kind: 1, rate: .45 }]],
      cables: [['a', 'out', 'x', 'i0'], ['x', 'out', 'f', 'in'], ['f', 'out', 'w', 'in'], ['w', 'out', 'x', 'i1'], ['f', 'out', 'o', 'in'], ['c', 'x', 'f', 'p:gain', .25], ['c', 'z', 'w', 'p:amount', .2]] },
    { id: 'sorting', n: '並べ替えの走り', desc: 'B を明るさ順に並べ、包が走を吹かせ、A と XOR で化けさせる。', mods: [
      ['a', 'src', { which: 'a' }], ['b', 'src', { which: 'b' }], ['s', 'sort', { cells: .55 }], ['h', 'smear', { amount: .5, th: .3 }], ['x', 'bits', { keep: .6 }], ['o', 'out'],
      ['l', 'lfo', { rate: .2, shape: .25 }], ['ck', 'clock', { bpm: .45, div: .5 }], ['e', 'env', { loop: 0, dec: .35 }]],
      cables: [['b', 'out', 's', 'in'], ['s', 'out', 'h', 'in'], ['h', 'out', 'x', 'a'], ['a', 'out', 'x', 'b'], ['x', 'out', 'o', 'in'], ['l', 'out', 's', 'p:amount', .5], ['ck', 'gate', 'e', 'trig'], ['e', 'out', 'h', 'p:amount', .5]] },
  ];
  function preset(id, avail) { const s = PRESETS.find((x) => x.id === id) || PRESETS[0]; return build(s, avail); }

  // ---------- the patch dice: wiring shape first, then parts ----------
  const FX = { echo: 1.2, comb: 1, grain: 1.2, crush: 1, fold: 1.1, drive: .9, ring: .8, filter: 1, coords: 1, smear: 1, sort: .7, bleed: .8, time: .6, mosh: .5, rd: .5 };
  const CTL = { lfo: 3, sh: 2, chaos: 1.5, env: 1, seq: 1 };
  function weighted(rng, t) { let s = 0; for (const k in t) s += t[k]; let r = rng() * s; for (const k in t) { r -= t[k]; if (r <= 0) return k; } return Object.keys(t)[0]; }
  function dice(rng, avail) {
    const shapes = { serial: 3, branch: 2, loop: 2, side: 1.5, gen: 1 };
    const shape = weighted(rng, shapes), patch = { mods: [], cables: [] }, names = [];
    const add = (type) => { const m = newModule(patch, type); const d = D[type]; for (const pd of d.params) m.p[pd.id] = pd.choice ? Math.floor(rng() * pd.choice.length) / Math.max(1, pd.choice.length - 1) : clamp(pd.d + (rng() - .5) * .6, 0, 1); return m; };
    const heavy = new Set(['mosh', 'rd', 'time']);
    let heavyUsed = false;
    const fx = () => { let t; do { t = weighted(rng, FX); } while (heavy.has(t) && heavyUsed); if (heavy.has(t)) heavyUsed = true; return add(t); };
    const src = (k) => { const m = add('src'); m.p.which = 'abc'.indexOf(avail[k % avail.length] || 'a') / 2; m.p.zoom = .5; m.p.x = .5; m.p.y = .5; return m; };
    const wire = (a, b, port = 'in') => connect(patch, [a.id, 'out'], [b.id, port]);
    const label = (m) => D[m.type].k;
    let tail, desc;
    if (shape === 'serial') {
      const a = src(0), chain = [a]; const n = 2 + Math.floor(rng() * 3);
      for (let k = 0; k < n; k++) { const f = fx(); wire(chain[chain.length - 1], f); chain.push(f); }
      tail = chain[chain.length - 1]; desc = '直列：' + chain.map(label).join(' → ');
    } else if (shape === 'branch') {
      const a = src(0), b = src(1), f1 = fx(), f2 = fx(), m = add(rng() < .5 ? 'morph' : 'mixer');
      wire(a, f1); wire(b, f2);
      if (m.type === 'morph') { wire(f1, m, 'P'); wire(f2, m, 'Q'); } else { wire(f1, m, 'i0'); wire(f2, m, 'i1'); }
      tail = m; if (rng() < .6) { const f3 = fx(); wire(m, f3); tail = f3; }
      desc = `分岐して合流：${label(a)}A → ${label(f1)}、${label(b)}B → ${label(f2)} → ${label(m)}${tail !== m ? ' → ' + label(tail) : ''}`;
    } else if (shape === 'loop') {
      const a = src(0), x = add('mixer'), f1 = fx(), f2 = fx();
      x.p.way = [1, 2, 3][Math.floor(rng() * 3)] / 4; x.p.l1 = .45 + rng() * .25;
      wire(a, x, 'i0'); wire(x, f1); wire(f1, f2); wire(f2, x, 'i1');
      tail = f1; desc = `帰還：${label(a)} → 混 → ${label(f1)} → ${label(f2)} ↺ 混`;
    } else if (shape === 'side') {
      const a = src(0), b = src(1), g = add(rng() < .5 ? 'gate' : 'voc'), f = fx();
      if (g.type === 'gate') { wire(a, g, 'in'); wire(b, f); wire(f, g, 'key'); } else { wire(a, f); wire(f, g, 'mod'); wire(b, g, 'car'); }
      tail = g; desc = g.type === 'gate' ? `サイドチェイン：B → ${label(f)} が A の門を開け閉め` : `ボコーダー：A → ${label(f)} を形に、B を色に`;
    } else {
      const o = add(rng() < .5 ? 'osc' : 'noise'), a = src(0), f = fx(), r = add(rng() < .5 ? 'ring' : 'bits');
      if (o.type === 'osc') wire(a, o, 'fm');
      wire(o, f); if (r.type === 'ring') { wire(f, r, 'in'); wire(a, r, 'car'); } else { wire(f, r, 'a'); wire(a, r, 'b'); }
      tail = r; desc = `生成：${label(o)} → ${label(f)} → ${label(r)}（A と）`;
    }
    const out = add('out'); wire(tail, out);
    // modulation: one to three control sources onto parameters that move the picture
    const targets = patch.mods.filter((m) => D[m.type].cat !== 'ctl' && m.type !== 'out' && m.type !== 'src');
    const nc = 1 + Math.floor(rng() * 3), mods = [];
    for (let k = 0; k < nc && targets.length; k++) {
      const c = add(weighted(rng, CTL)), t = targets[Math.floor(rng() * targets.length)];
      const ps = D[t.type].params.filter((pd) => !pd.choice || rng() < .25);
      const pd = ps[Math.floor(rng() * ps.length)];
      const outPort = D[c.type].outs[0].id;
      connect(patch, [c.id, outPort], [t.id, 'p:' + pd.id], (rng() < .2 ? -1 : 1) * (.15 + rng() * .35));
      mods.push(`${D[c.type].k}→${D[t.type].k}の${pd.n}`);
    }
    return { patch, desc: desc + (mods.length ? '。' + mods.join('、') : '') };
  }

  return { D, CATS, PRESETS, clamp, choiceIndex, newModule, mod, inPorts, portType, connect, disconnect, removeModule, cableInto, compile, runControls, valueOf, gateIn, preset, dice };
}
if (typeof module !== 'undefined') module.exports = KairoModules;
