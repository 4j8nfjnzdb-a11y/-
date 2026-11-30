// Tests for Uchikomi. Usage: node tools/test.js [outdir]
// Node: Euclidean rhythms, where hits land, pad dice.
// Browser: every operation stays local (far parts of the sheet untouched,
// nothing mirrored in from the edges), the sheet holds still when nothing
// is played, undo is exact, pads/taps/strokes/sequencer fire, dice, saving.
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
  const U = require('../src/pads.js')();
  let seed = 9; const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let even = true;
  for (let k = 1; k <= 16; k++) { const e = U.euclid(k, 16); const ons = e.map((v, i) => v ? i : -1).filter((i) => i >= 0); const gaps = ons.map((v, i) => ((ons[(i + 1) % ons.length] - v) + 16) % 16 || 16); if (ons.length !== k || Math.max(...gaps) - Math.min(...gaps) > 1) even = false; }
  test('Euclidean rhythms put k hits on 16 steps as evenly as possible', even && U.euclid(3, 8).join('') === '10010010' && U.euclid(3, 8, 1).join('') === '01001001');
  const grid = { lum: Float32Array.from({ length: 48 * 36 }, (_, i) => (i % 48) / 47), w: 48, h: 36 };
  const res = {};
  for (const [w] of U.WHERE) {
    const pd = U.pad(0, { where: w, ops: [U.op('drag')] }), st = {}; let out = 0, prev = null; const steps = [], dxs = [];
    for (let i = 0; i < 2000; i++) { const r = U.where(pd, st, grid, rng); if (r.x < 0 || r.x > 1 || r.y < 0 || r.y > 1) out++; if (prev) { steps.push(Math.hypot(r.x - prev[0], r.y - prev[1])); dxs.push(r.x - prev[0]); } prev = [r.x, r.y]; }
    steps.sort((a, b) => a - b); res[w] = { out, med: steps[1000], p99: steps[1980], fwd: dxs.filter((d) => d > 0).length / dxs.length };
  }
  test('every placement rule stays on the sheet', Object.values(res).every((r) => r.out === 0));
  test('レヴィ飛行 is heavy-tailed: mostly small steps, rare long jumps', res.levy.p99 / res.levy.med > 6, `median ${res.levy.med.toFixed(3)} · p99 ${res.levy.p99.toFixed(3)}`);
  test('テープ works across the page from left to right', res.tape.fwd > .75, `${(res.tape.fwd * 100).toFixed(0)}% of steps go right`);
  test('明るい所 lands on the bright side of a left-to-right ramp', (() => { const pd = U.pad(0, { where: 'bright', ops: [U.op('drag')] }), st = {}; let s = 0; for (let i = 0; i < 200; i++) s += U.where(pd, st, grid, rng).x; return s / 200 > .7; })());
  let bad = 0; const fam = { stamp: 'c', tear: 'c', punch: 'c', drag: 's', scrape: 's', stutter: 's', stretch: 's', bleed: 'f', crumple: 'f', erase: 'f', crush: 'f', burn: 'm', bend: 'm' };
  for (let i = 0; i < 300; i++) { const p = U.rollPad(i % 8, rng, ['a', 'b']); if (!p.ops.length || p.ops.length > 3 || !U.SHAPES.some((s) => s[0] === p.shape)) bad++; for (let k = 1; k < p.ops.length; k++) if (fam[p.ops[k].id] === fam[p.ops[k - 1].id]) bad++;
    for (const e of U.hit(p, .5, .5, 1, 4 / 3, rng, { a: 1.33, b: .8 })) { if (!(e.half[0] > 0 && e.half[1] > 0)) bad++; if (e.srcC && (e.srcC[0] < 0 || e.srcC[0] > 1 || e.srcC[1] < 0 || e.srcC[1] > 1)) bad++; } }
  test('300 rolled pads: 1–3 steps, each step from a different family than the one before', bad === 0, `${bad} bad`);
}

const READ = `(r)=>{const cv=document.getElementById('cv'),W=cv.width,H=cv.height,x=Math.round(W*r[0]),y=Math.round(H*r[1]),w=Math.max(4,Math.round(W*r[2])),h=Math.max(4,Math.round(H*r[3]));
  const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.drawImage(cv,x,y,w,h,0,0,w,h);const d=g.getImageData(0,0,w,h).data,a=[];for(let i=0;i<d.length;i+=16)a.push(d[i]/255,d[i+1]/255,d[i+2]/255);return a}`;

(async () => {
  logic();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'] });
  const fx = await fixtures(browser);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });
  await page.goto(PAGE); await page.waitForFunction(() => !!window.__uchi);
  test('empty state shows the prompt', await page.evaluate(() => !document.getElementById('empty').hidden));
  await page.setInputFiles('#file0', fx.land); await page.setInputFiles('#file1', fx.face); await page.setInputFiles('#file2', fx.vid);
  await page.waitForFunction(() => window.__uchi.E.slots.every((s) => s.ready), null, { timeout: 20000 });
  await page.waitForTimeout(400);
  const region = (r) => page.evaluate(`(${READ})(${JSON.stringify(r)})`);
  const whole = [0, 0, 1, 1];
  const afterBar = await region(whole);
  test('the first material becomes the sheet and one bar is hit into it', await page.evaluate(() => window.__uchi.hits) >= 4);
  await page.evaluate(() => { window.__uchi.freshSheet(); window.__uchi.tick(0); });
  const plain = await region(whole);
  test('that bar changed the sheet', mad(afterBar, plain) > .01, mad(afterBar, plain).toFixed(3));
  // every operation stays where it is hit
  const corners = [[0, 0, .14, .14], [.86, 0, .14, .14], [0, .86, .14, .14], [.86, .86, .14, .14]];
  const leaks = [], weak = [];
  const ops = await page.evaluate(() => window.__uchi.U.OPS.map((o) => o.id));
  for (const op of ops) {
    for (const [x, y, side] of [[.5, .62, 'centre'], [.07, .5, 'left edge']]) {
      await page.evaluate(([op, x, y]) => { const K = window.__uchi, U = K.U; K.freshSheet(); K.tick(0);
        const long = ['scrape', 'stutter', 'stretch', 'drag', 'erase'].includes(op);
        K.pads = [U.pad(0, { ops: [U.op(op, 'b')], shape: long ? 'strip' : 'scrap', size: .34, aspect: long ? .3 : .7, where: 'fixed', dir: 'fixed', angle: .45, x, y, jitter: 0 }), ...K.pads.slice(1)]; }, [op, x, y]);
      const before = await Promise.all([...corners, [x - .1, y - .1, .2, .2]].map(region));
      await page.evaluate(() => { window.__uchi.fire(0, { quiet: true }); window.__uchi.tick(0); });
      const after = await Promise.all([...corners, [x - .1, y - .1, .2, .2]].map(region));
      const far = side === 'centre' ? [0, 1, 2, 3] : [1, 3];
      const leak = Math.max(...far.map((k) => mad(before[k], after[k]))), hit = mad(before[4], after[4]);
      if (leak > .002) leaks.push(`${op}@${side} ${leak.toFixed(4)}`);
      if (hit < .006) weak.push(`${op}@${side} ${hit.toFixed(4)}`);
    }
  }
  test('every operation leaves the far parts of the sheet untouched (nothing wraps or mirrors in)', leaks.length === 0, leaks.join(', ') || `${ops.length} operations × 2 places`);
  test('every operation visibly changes the place it hits (pointing across the layers of the picture)', weak.length === 0, weak.join(', '));
  // stillness, playing, undo
  await page.evaluate(() => { window.__uchi.freshSheet(); window.__uchi.pads = window.__uchi.U.defaults(); });
  await page.waitForTimeout(200);
  const s1 = await region(whole); await page.waitForTimeout(1200); const s2 = await region(whole);
  test('with nothing played the sheet holds perfectly still', mad(s1, s2) === 0);
  await page.evaluate(() => { document.getElementById('tempo').value = 220; document.getElementById('tempo').dispatchEvent(new Event('input')); });
  const h0 = await page.evaluate(() => window.__uchi.hits);
  await page.click('#play'); await page.waitForTimeout(2000); await page.click('#play');
  const h1 = await page.evaluate(() => window.__uchi.hits), s3 = await region(whole);
  test('打ち込む plays the pattern into the sheet; 止める stops it', h1 - h0 >= 4 && mad(s2, s3) > .005, `${h1 - h0} hits`);
  await page.waitForTimeout(800); const s4 = await region(whole);
  test('after stopping, the sheet holds still again', mad(s3, s4) === 0);
  const u0 = await region(whole);
  await page.evaluate(() => { window.__uchi.E.snapshot(); window.__uchi.fire(0, { quiet: true }); window.__uchi.tick(0); });
  const u1 = await region(whole);
  await page.click('#undo'); await page.waitForTimeout(150);
  const u2 = await region(whole);
  test('元に戻す restores the sheet exactly', mad(u0, u1) > .001 && mad(u0, u2) < .0005, `hit ${mad(u0, u1).toFixed(4)} · after undo ${mad(u0, u2).toFixed(5)}`);
  // pads, taps and strokes
  const hp = await page.evaluate(() => window.__uchi.hits);
  await page.locator('#pads .pad').nth(2).dispatchEvent('pointerdown');
  test('pressing a pad hits and selects it', await page.evaluate(() => window.__uchi.hits) === hp + 1 && await page.evaluate(() => window.__uchi.S.sel) === 2);
  await page.evaluate(() => { const K = window.__uchi, U = K.U; K.pads = [U.pad(0, { ops: [U.op('stamp', 'b')], shape: 'scrap', size: .2, aspect: .8, where: 'levy', dir: 'random', jitter: 0 }), ...K.pads.slice(1)]; K.S.sel = 0; K.freshSheet(); K.tick(0); });
  const cr = await page.evaluate(() => { const r = document.getElementById('cv').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const t0 = await region([.15, .15, .12, .12]), far0 = await region([.75, .75, .2, .2]);
  await page.mouse.click(cr.x + cr.w * .21, cr.y + cr.h * .21); await page.waitForTimeout(150);
  const t1 = await region([.15, .15, .12, .12]), far1 = await region([.75, .75, .2, .2]);
  test('touching the sheet hits exactly there', mad(t0, t1) > .02 && mad(far0, far1) < .002, `there ${mad(t0, t1).toFixed(3)} · far ${mad(far0, far1).toFixed(4)}`);
  const hs = await page.evaluate(() => window.__uchi.hits);
  await page.mouse.move(cr.x + cr.w * .1, cr.y + cr.h * .8); await page.mouse.down(); await page.mouse.move(cr.x + cr.w * .9, cr.y + cr.h * .7, { steps: 20 }); await page.mouse.up();
  test('drawing across the sheet hits along the line', await page.evaluate(() => window.__uchi.hits) - hs >= 3, `${await page.evaluate(() => window.__uchi.hits) - hs} hits`);
  // sequencer editing
  const c0 = await page.locator('#seq button.cell').nth(16 * 3 + 5).getAttribute('aria-pressed');
  await page.locator('#seq button.cell').nth(16 * 3 + 5).click();
  test('a step cell toggles', c0 !== await page.locator('#seq button.cell').nth(16 * 3 + 5).getAttribute('aria-pressed'));
  const k0 = await page.evaluate(() => window.__uchi.pads[1].steps.reduce((a, b) => a + b, 0));
  await page.locator('#seq .rc').nth(1).locator('button', { hasText: 'E+' }).click();
  const st1 = await page.evaluate(() => window.__uchi.pads[1].steps);
  test('E+ adds a hit and spreads them evenly', st1.reduce((a, b) => a + b, 0) === k0 + 1);
  // dice, and a long run of rolled pads
  await page.click('#rollPads'); await page.click('#rollPattern');
  await page.evaluate(() => { const K = window.__uchi; K.freshSheet(); for (let i = 0; i < 6; i++) K.oneBar(); K.tick(0); });
  const rolled = await region(whole);
  test('rolled pads and patterns: six bars without errors, a picture remains', mean(rolled) > .08, mean(rolled).toFixed(3));
  await page.screenshot({ path: path.join(OUT, 'desktop.png') });
  await page.locator('#cv').screenshot({ path: path.join(OUT, 'sheet.png') });
  // saving
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#still')]);
  const sp = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(sp);
  test('静止画 saves a PNG with a picture in it', /\.png$/.test(sp) && fs.statSync(sp).size > 100000, `${fs.statSync(sp).size} bytes`);
  await page.click('#play'); await page.click('#rec'); await page.waitForTimeout(1800);
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#rec')]); await page.click('#play');
  const rp = path.join(OUT, dl2.suggestedFilename()); await dl2.saveAs(rp);
  test('録画 saves a video', /\.(mp4|webm)$/.test(rp) && fs.statSync(rp).size > 10000, `${fs.statSync(rp).size} bytes`);
  test('no page or console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  // phone
  const mp = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const perr = []; mp.on('pageerror', (e) => perr.push(e.message));
  await mp.goto(PAGE); await mp.waitForFunction(() => !!window.__uchi);
  await mp.setInputFiles('#file0', fx.land); await mp.setInputFiles('#file1', fx.face);
  await mp.waitForFunction(() => window.__uchi.E.slots[1].ready); await mp.waitForTimeout(800);
  const ov = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  test('phone width has no sideways scroll', ov <= 0, `overflow ${ov}px`);
  await mp.screenshot({ path: path.join(OUT, 'phone.png') });
  await mp.evaluate(() => window.scrollTo(0, 650)); await mp.waitForTimeout(300);
  await mp.screenshot({ path: path.join(OUT, 'phone-pads.png') });
  test('phone: no page errors', perr.length === 0, perr.join(' | '));
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed · output in ${OUT}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
