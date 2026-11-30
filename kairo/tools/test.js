// Tests for Kairo. Usage: node tools/test.js [outdir]
// Node: module definitions, patch compiling (loops), the patch dice, control signals.
// Browser: every image module on real pictures, order and feedback, modulation,
// reaction-diffusion, sorting, datamosh, follower, patching by tapping and dragging,
// cue, presets, dice, undo, saving, phone layout.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { fixtures } = require('./fixtures.js');
const OUT = process.argv[2] || path.join(__dirname, '..', '.test-out');
fs.mkdirSync(OUT, { recursive: true });
const PAGE = 'file://' + path.join(__dirname, '..', 'index.html');
const results = [];
const test = (label, ok, info = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${info ? '  (' + info + ')' : ''}`); };
const mad = (x, y) => { let s = 0; for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]); return s / x.length; };
const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;

function logic() {
  const K = require('../src/modules.js')();
  let seed = 11; const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const bad = Object.values(K.D).filter((d) => d.cat === 'ctl' ? typeof d.run !== 'function' : d.mode == null);
  test('every image module has a shader mode and every control module a run()', bad.length === 0, bad.map((d) => d.type).join(','));
  const counts = { img: Object.values(K.D).filter((d) => d.cat !== 'ctl').length, ctl: Object.values(K.D).filter((d) => d.cat === 'ctl').length };
  test('module count', counts.img >= 22 && counts.ctl >= 9, `${counts.img} image, ${counts.ctl} control`);
  let wrong = 0, shapes = new Set(), types = new Set();
  for (let i = 0; i < 500; i++) {
    const { patch, desc } = K.dice(rng, ['a', 'b']); shapes.add(desc.split('：')[0]);
    const c = K.compile(patch, null), out = patch.mods.find((m) => m.type === 'out');
    if (!out || !K.cableInto(patch, out.id, 'in') || !c.order.includes(out.id)) wrong++;
    for (const cb of patch.cables) { if (K.portType(patch, cb.from[0], cb.from[1], 'out') !== K.portType(patch, cb.to[0], cb.to[1], 'in')) wrong++; }
    for (const m of patch.mods) types.add(m.type);
  }
  test('500 dice patches: output wired, every cable joins matching types', wrong === 0, `${wrong} wrong`);
  test('the dice use every wiring shape and many module types', shapes.size >= 5 && types.size >= 20, `${shapes.size} shapes · ${types.size} types`);
  const loop = K.preset('loop', ['a']), cl = K.compile(loop, null);
  const back = [...cl.back][0];
  test('a loop is broken at one cable, whose producer keeps its previous frame', cl.back.size === 1 && cl.prevNeeded.has(back.from[0]) && cl.order.length === 5, `${cl.back.size} back · order ${cl.order.length}`);
  // control signals
  const p = { mods: [], cables: [] }, lfo = K.newModule(p, 'lfo'), clk = K.newModule(p, 'clock'), sh = K.newModule(p, 'sh'), sq = K.newModule(p, 'seq'), env = K.newModule(p, 'env'), ch = K.newModule(p, 'chaos'), mx = K.newModule(p, 'math'), fo = K.newModule(p, 'fold');
  lfo.p.rate = .6; clk.p.bpm = .6; K.connect(p, [clk.id, 'gate'], [sh.id, 'trig']); sh.p.slew = 0; K.connect(p, [clk.id, 'gate'], [sq.id, 'clk']); K.connect(p, [clk.id, 'gate'], [env.id, 'trig']); env.p.loop = 0; env.p.dec = .1;
  K.connect(p, [lfo.id, 'out'], [mx.id, 'a']); mx.p.op = 5 / 6; mx.p.amt = 3 / 15;
  K.connect(p, [lfo.id, 'out'], [fo.id, 'p:gain'], .5); fo.p.gain = .5;
  const rt = { state: {}, out: {}, eff: {} }, seen = { lfo: [], gate: new Set(), sh: new Set(), step: new Set(), env: [], ch: [], mq: new Set(), gain: [] };
  for (let i = 0; i < 600; i++) {
    K.runControls(p, rt, 1 / 60);
    seen.lfo.push(rt.out[lfo.id].out); seen.gate.add(rt.out[clk.id].gate); seen.sh.add(rt.out[sh.id].out.toFixed(4)); seen.step.add(rt.out[sq.id].step);
    seen.env.push(rt.out[env.id].out); seen.ch.push(rt.out[ch.id].x, rt.out[ch.id].y, rt.out[ch.id].z); seen.mq.add(rt.out[mx.id].out.toFixed(4)); seen.gain.push(rt.eff[fo.id].gain);
  }
  const inRange = (a) => a.every((v) => v >= 0 && v <= 1 && Number.isFinite(v));
  test('LFO swings over its whole range', inRange(seen.lfo) && Math.min(...seen.lfo) < .05 && Math.max(...seen.lfo) > .95);
  test('clock gates open and close; S&H, sequencer and envelope follow it', seen.gate.size === 2 && seen.sh.size > 5 && seen.sh.size < 120 && seen.step.size === 8 && Math.max(...seen.env) > .9 && Math.min(...seen.env.slice(300)) < .1, `${seen.sh.size} held values · ${seen.step.size} steps`);
  test('Lorenz chaos stays inside 0..1 and keeps moving', inRange(seen.ch) && new Set(seen.ch.map((v) => v.toFixed(3))).size > 200);
  test('算 in 段 mode quantises a to b\'s number of steps', seen.mq.size <= 4, `${seen.mq.size} values`);
  test('a control cable moves a knob around its own setting (amount .5 = ±1)', Math.min(...seen.gain) < .05 && Math.max(...seen.gain) > .95);
  return K;
}

const READ = `(n)=>{const cv=document.getElementById('cv'),c=document.createElement('canvas');c.width=c.height=n;const g=c.getContext('2d');g.drawImage(cv,0,0,n,n);const d=g.getImageData(0,0,n,n).data,a=[];for(let i=0;i<d.length;i+=4)a.push(d[i]/255,d[i+1]/255,d[i+2]/255);return a}`;
const BUILD = `(spec)=>{const K=window.__kairo,M=K.K,p={mods:[],cables:[]},ids={};for(const [n,t,ps] of spec.mods){const m=M.newModule(p,t);ids[n]=m.id;Object.assign(m.p,ps||{});}for(const [a,ao,b,bi,amt] of spec.cables)M.connect(p,[ids[a],ao],[ids[b],bi],amt==null?.5:amt);K.loadPatch(p,'test');return ids}`;

(async () => {
  const KM = logic();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'] });
  const fx = await fixtures(browser);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });
  await page.goto(PAGE); await page.waitForFunction(() => !!window.__kairo);
  test('empty state shows the prompt', await page.evaluate(() => !document.getElementById('empty').hidden));
  await page.setInputFiles('#file0', fx.land); await page.setInputFiles('#file1', fx.face); await page.setInputFiles('#file2', fx.vid);
  await page.waitForFunction(() => window.__kairo.E.slots.every((s) => s.ready), null, { timeout: 20000 });
  await page.evaluate(() => { document.getElementById('res').value = '540'; document.getElementById('res').dispatchEvent(new Event('change')); });
  await page.waitForTimeout(800);
  const read = (n = 48) => page.evaluate(`(${READ})(${n})`);
  const build = (spec) => page.evaluate(`(${BUILD})(${JSON.stringify(spec)})`);
  const ticks = (n, dt = 1 / 30) => page.evaluate(([n, dt]) => { for (let i = 0; i < n; i++) window.__kairo.tick(dt); }, [n, dt]);
  const first = await read(); test('the opening patch shows a picture', mean(first) > .05, mean(first).toFixed(3));
  await build({ mods: [['a', 'src', { which: 0 }], ['o', 'out']], cables: [['a', 'out', 'o', 'in']] }); await ticks(3);
  const plainA = await read();
  // every image module, fed with A (and B where it takes a second picture)
  const second = { ring: 'car', voc: 'car', gate: 'key', bits: 'b', morph: 'Q', mixer: 'i1', time: 'map' };
  const firstIn = { voc: 'mod', bits: 'a', morph: 'P', mixer: 'i0', osc: 'fm' };
  const flat = [], sheet = [];
  for (const [type, d] of Object.entries(KM.D)) {
    if (d.cat === 'ctl' || type === 'src' || type === 'out') continue;
    const useVid = type === 'time' || type === 'mosh';
    const mods = [['a', 'src', { which: useVid ? 1 : type === 'smear' ? .5 : 0 }], ['b', 'src', { which: .5 }], ['m', type], ['o', 'out']];
    const cables = [['m', 'out', 'o', 'in']];
    if (d.ins.some((x) => x.t === 'img')) cables.push(['a', 'out', 'm', firstIn[type] || 'in']);
    if (second[type]) cables.push(['b', 'out', 'm', second[type]]);
    await build({ mods, cables });
    await ticks(type === 'rd' ? 40 : 6);
    if (useVid) await page.waitForTimeout(900), await ticks(4);
    const r = await read(), m = mean(r), dA = mad(r, plainA);
    const thumb = await page.evaluate(() => { const cv = document.getElementById('cv'), t = document.createElement('canvas'); t.width = 240; t.height = 180; t.getContext('2d').drawImage(cv, 0, 0, 240, 180); return t.toDataURL('image/jpeg', .85); });
    sheet.push([d.k, thumb]);
    if (!(m > .02 && (useVid || type === 'smear' || dA > .02))) flat.push(`${type}(${m.toFixed(2)},${dA.toFixed(2)})`);
  }
  test('every image module makes a picture that is not black and not plain A', flat.length === 0, flat.join(' ') || `${sheet.length} modules`);
  // order matters
  const chain = (x, y) => build({ mods: [['a', 'src', { which: 0 }], ['x', x], ['y', y], ['o', 'out']], cables: [['a', 'out', 'x', 'in'], ['x', 'out', 'y', 'in'], ['y', 'out', 'o', 'in']] });
  await chain('fold', 'crush'); await ticks(3); const fc = await read();
  await chain('crush', 'fold'); await ticks(3); const cf = await read();
  await chain('filter', 'drive'); await ticks(3); const cc1 = await read();
  await chain('drive', 'filter'); await ticks(3); const cc2 = await read();
  test('swapping two modules in a chain changes the picture', mad(fc, cf) > .02 && mad(cc1, cc2) > .02, `折/砕 ${mad(fc, cf).toFixed(3)} · 濾/歪 ${mad(cc1, cc2).toFixed(3)}`);
  // a feedback loop keeps moving and stays alive
  await page.evaluate(() => window.__kairo.loadPatch(window.__kairo.K.preset('loop', ['a', 'b']), 'loop'));
  await ticks(10); const l1 = await read(); await ticks(20); const l2 = await read();
  test('a feedback loop keeps changing without going black', mad(l1, l2) > .02 && mean(l2) > .05, `change ${mad(l1, l2).toFixed(3)} · mean ${mean(l2).toFixed(2)}`);
  // modulation moves a static picture; without it the picture holds still
  await build({ mods: [['a', 'src', { which: 0 }], ['f', 'fold', { gain: .4 }], ['o', 'out']], cables: [['a', 'out', 'f', 'in'], ['f', 'out', 'o', 'in']] });
  await ticks(3); const s1 = await read(); await ticks(15); const s2 = await read();
  await build({ mods: [['a', 'src', { which: 0 }], ['f', 'fold', { gain: .4 }], ['l', 'lfo', { rate: .7 }], ['o', 'out']], cables: [['a', 'out', 'f', 'in'], ['f', 'out', 'o', 'in'], ['l', 'out', 'f', 'p:gain', .5]] });
  await page.evaluate(() => window.__kairo.setPlaying(false)); await ticks(2); const m1 = await read(); await ticks(4); const m1b = await read();
  await page.evaluate(() => window.__kairo.setPlaying(true)); await ticks(7, 1 / 20); const m2 = await read();
  test('a still chain holds still; an LFO on 折 makes it move; pause freezes it', mad(s1, s2) < .002 && mad(m1, m2) > .02 && mad(m1, m1b) < .002, `still ${mad(s1, s2).toFixed(4)} · LFO ${mad(m1, m2).toFixed(3)} · paused ${mad(m1, m1b).toFixed(4)}`);
  // reaction-diffusion grows
  await build({ mods: [['a', 'src', { which: 0 }], ['z', 'rd'], ['o', 'out']], cables: [['a', 'out', 'z', 'in'], ['z', 'out', 'o', 'in']] });
  await ticks(10); const r1 = await read(); await ticks(60); const r2 = await read();
  test('増殖 keeps growing', mad(r1, r2) > .02, mad(r1, r2).toFixed(3));
  // sorting by brightness along rows
  await build({ mods: [['a', 'src', { which: .5 }], ['s', 'sort', { cells: (8 - 4) / 28, order: 0, amount: 1, key: 0 }], ['o', 'out']], cables: [['a', 'out', 's', 'in'], ['s', 'out', 'o', 'in']] });
  await ticks(3);
  const cells = await page.evaluate(() => { const cv = document.getElementById('cv'), c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, 8, 8); const d = g.getImageData(0, 0, 8, 8).data, a = []; for (let i = 0; i < 64; i++) a.push(.2126 * d[i * 4] + .7152 * d[i * 4 + 1] + .0722 * d[i * 4 + 2]); return a; });
  let ups = 0; for (let i = 1; i < 64; i++) if (cells[i] >= cells[i - 1] - 12) ups++;
  test('並 lays the cells out from dark to light along the rows', ups >= 56 && cells[63] > cells[0] + 40, `${ups}/63 steps rise · first ${cells[0].toFixed(0)} last ${cells[63].toFixed(0)}`);
  // datamosh on the video: refresh shows the input; left alone it drifts from it
  const moshSpec = { mods: [['v', 'src', { which: 1 }], ['k', 'mosh', { leak: 0, push: .7 }], ['o', 'out']], cables: [['v', 'out', 'k', 'in'], ['k', 'out', 'o', 'in']] };
  await build(moshSpec); await ticks(2); await page.waitForTimeout(1500); await ticks(2);
  const moshed = await read();
  await build({ mods: [['v', 'src', { which: 1 }], ['o', 'out']], cables: [['v', 'out', 'o', 'in']] }); await ticks(2); const live = await read();
  test('崩 drifts away from the live picture when not refreshed', mad(moshed, live) > .03, mad(moshed, live).toFixed(3));
  // follower turns brightness into a control value
  await build({ mods: [['a', 'src', { which: 0 }], ['f', 'follow', { gain: .5 }], ['o', 'out']], cables: [['a', 'out', 'o', 'in'], ['a', 'out', 'f', 'img']] });
  await ticks(30);
  const fv = await page.evaluate(() => { const K = window.__kairo, f = K.patch.mods.find((m) => m.type === 'follow'); return K.rt.out[f.id].out; });
  test('追 reads the picture\'s brightness', fv > .1 && fv < .9, fv.toFixed(3));

  // ---------- UI ----------
  await page.evaluate(() => window.__kairo.loadPatch(window.__kairo.K.preset('cloud', ['a', 'b']), 'cloud'));
  await page.waitForTimeout(500);
  const n0 = await page.evaluate(() => window.__kairo.patch.cables.length);
  // add a fold module from the palette, then tap its output and the output module's input
  await page.click('#addBtn'); await page.locator('#palette button').filter({ has: page.locator('b', { hasText: /^折$/ }) }).click();
  const foldId = await page.evaluate(() => window.__kairo.patch.mods.find((m) => m.type === 'fold').id);
  const echoId = await page.evaluate(() => window.__kairo.patch.mods.find((m) => m.type === 'echo').id);
  const outId = await page.evaluate(() => window.__kairo.patch.mods.find((m) => m.type === 'out').id);
  await page.locator(`.jk[data-m="${echoId}"][data-dir="out"]`).click();
  await page.locator(`.jk[data-m="${foldId}"][data-p="in"]`).click();
  await page.locator(`.jk[data-m="${foldId}"][data-dir="out"]`).click();
  await page.locator(`.jk[data-m="${outId}"][data-p="in"]`).click();
  const wired = await page.evaluate(([f, o]) => { const K = window.__kairo; return { fin: !!K.K.cableInto(K.patch, f, 'in'), out: K.K.cableInto(K.patch, o, 'in').from[0] === f }; }, [foldId, outId]);
  test('tapping two jacks connects them (and replaces what an input had)', wired.fin && wired.out);
  await page.locator(`.jk[data-m="${foldId}"][data-p="in"]`).click();
  test('tapping a connected input takes its cable out', await page.evaluate((f) => !window.__kairo.K.cableInto(window.__kairo.patch, f, 'in'), foldId));
  // drag a cable from echo's output to fold's input
  const a = await page.locator(`.jk[data-m="${echoId}"][data-dir="out"]`).boundingBox(), b = await page.locator(`.jk[data-m="${foldId}"][data-p="in"]`).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 }); await page.mouse.up();
  test('dragging from a jack to a jack connects them', await page.evaluate((f) => !!window.__kairo.K.cableInto(window.__kairo.patch, f, 'in'), foldId));
  await page.waitForTimeout(300);
  const drawn = await page.evaluate(() => [document.querySelectorAll('#cables path').length, window.__kairo.patch.cables.length]);
  test('every cable is drawn (a shadow and a line each)', drawn[0] === 2 * drawn[1] && drawn[1] === n0 + 1, `${drawn[0]} paths for ${drawn[1]} cables`);
  // a knob turned by dragging
  const dial = page.locator(`.mod[data-id="${foldId}"] .dial`).first(), db = await dial.boundingBox();
  const g0 = await page.evaluate((f) => window.__kairo.patch.mods.find((m) => m.id === f).p.gain, foldId);
  await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2); await page.mouse.down(); await page.mouse.move(db.x + db.width / 2, db.y - 45, { steps: 5 }); await page.mouse.up();
  const g1 = await page.evaluate((f) => window.__kairo.patch.mods.find((m) => m.id === f).p.gain, foldId);
  test('dragging a knob up turns it up', g1 > g0 + .2, `${g0.toFixed(2)} → ${g1.toFixed(2)}`);
  // cue a module onto the screen
  await page.locator(`.mod[data-id="${echoId}"] .cueB`).click(); await ticks(2);
  test('聴く puts that module on the screen', await page.evaluate(() => !document.getElementById('cueTag').hidden && window.__kairo.S.cue != null));
  await page.locator(`.mod[data-id="${echoId}"] .cueB`).click();
  // the dice, the knob dice, undo
  const before = await page.evaluate(() => JSON.stringify(window.__kairo.patch));
  let blackRolls = 0;
  for (let i = 0; i < 8; i++) { await page.click('#rollPatch'); await ticks(8); if (mean(await read(24)) < .02) blackRolls++; }
  test('回路を振る eight times: no errors, pictures come out', blackRolls <= 1, `${blackRolls} black of 8`);
  await page.screenshot({ path: path.join(OUT, 'dice.png') });
  const wiring = await page.evaluate(() => JSON.stringify(window.__kairo.patch.cables.map((c) => [c.from, c.to])));
  await page.click('#rollKnobs');
  test('つまみを振る keeps the wiring', wiring === await page.evaluate(() => JSON.stringify(window.__kairo.patch.cables.map((c) => [c.from, c.to]))));
  await page.click('#undo');
  test('元に戻す restores the patch before the knob dice', wiring === await page.evaluate(() => JSON.stringify(window.__kairo.patch.cables.map((c) => [c.from, c.to]))));
  // saving
  await page.evaluate(() => window.__kairo.loadPatch(window.__kairo.K.preset('engrave', ['a', 'b']), 'engrave')); await page.waitForTimeout(1200);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#still')]);
  const sp = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(sp);
  test('静止画 saves a PNG with a picture in it', /\.png$/.test(sp) && fs.statSync(sp).size > 30000, `${fs.statSync(sp).size} bytes`);
  await page.click('#rec'); await page.waitForTimeout(1500);
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#rec')]);
  const rp = path.join(OUT, dl2.suggestedFilename()); await dl2.saveAs(rp);
  test('録画 saves a video', /\.(mp4|webm)$/.test(rp) && fs.statSync(rp).size > 10000, `${fs.statSync(rp).size} bytes`);
  await page.screenshot({ path: path.join(OUT, 'desktop.png') });
  test('no page or console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  // contact sheet of the modules
  const sh = await ctx.newPage(); await sh.setViewportSize({ width: 1500, height: 600 });
  await sh.setContent(`<body style="margin:0;background:#121110;color:#ebe6dc;font:13px sans-serif;display:grid;grid-template-columns:repeat(6,1fr);gap:6px;padding:6px">${sheet.map(([n, u]) => `<figure style="margin:0"><img src="${u}" style="width:100%;display:block"><figcaption>${n}</figcaption></figure>`).join('')}</body>`);
  await sh.screenshot({ path: path.join(OUT, 'modules.png'), fullPage: true });

  // phone
  const mp = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const perr = []; mp.on('pageerror', (e) => perr.push(e.message));
  await mp.goto(PAGE); await mp.waitForFunction(() => !!window.__kairo);
  await mp.setInputFiles('#file0', fx.land); await mp.waitForFunction(() => window.__kairo.E.slots[0].ready); await mp.waitForTimeout(1200);
  test('phone starts at 540 on the long side', await mp.evaluate(() => Math.max(...window.__kairo.E.size) === 540));
  const ov = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  test('phone width has no sideways scroll', ov <= 0, `overflow ${ov}px`);
  await mp.screenshot({ path: path.join(OUT, 'phone.png') });
  await mp.evaluate(() => window.scrollTo(0, 700)); await mp.waitForTimeout(400);
  await mp.screenshot({ path: path.join(OUT, 'phone-rack.png') });
  test('phone: no page errors', perr.length === 0, perr.join(' | '));
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed · output in ${OUT}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
