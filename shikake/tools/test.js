// Tests for Shikake. Usage: node tools/test.js [outdir]
// Node: the digit streams are exact, every cut-up rule returns to the page
// after its period. Browser: each device draws, draws the same thing every
// time, holds still when nothing moves; the period really restores the
// page; equal measure is exact; the seam matcher finds a known offset;
// sweeping, putting the result back, saving, phone layout.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { fixtures } = require('./fixtures.js');
const OUT = process.argv[2] || path.join(__dirname, '..', '.test-out');
fs.mkdirSync(OUT, { recursive: true });
const PAGE = 'file://' + path.join(__dirname, '..', 'index.html');
const results = [];
const test = (label, ok, info = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${info ? '  (' + info + ')' : ''}`); };

function logic() {
  const N = require('../src/numbers.js')();
  const pi = Array.from(N.digits('pi', 800)).join(''), e = Array.from(N.digits('e', 30)).join('');
  test('π and e digits are exact (π\'s six nines start at decimal 762)', pi.startsWith('31415926535897932384626433832795') && pi.slice(762, 768) === '999999' && e === '271828182845904523536028747135');
  test('Thue–Morse and Fibonacci words', Array.from(N.stream('thue', 16)).join('') === '0110100110010110' && Array.from(N.stream('fib', 13)).join('') === '0100101001001');
  const h = N.order('hilbert', 8, 8), seen = new Set(h.map(([x, y]) => x + ',' + y));
  let adj = true; for (let i = 1; i < h.length; i++) if (Math.abs(h[i][0] - h[i - 1][0]) + Math.abs(h[i][1] - h[i - 1][1]) !== 1) adj = false;
  test('the Hilbert path visits every cell once, one step at a time', seen.size === 64 && adj);
  global.document = undefined;
  const DV = require('../src/devices.js')(N);
  let bad = 0, maxP = 0;
  for (let d = 1; d <= 5; d++) for (let r = 0; r < 24; r++) for (let t = 0; t < d; t++) {
    const once = DV.cutupMap(d, N.PERMS[r], t), p = DV.period(once); maxP = Math.max(maxP, p);
    let m = Int32Array.from({ length: once.length }, (_, i) => i); for (let k = 0; k < p; k++) m = m.map((v) => once[v]);
    if (!m.every((v, i) => v === i)) bad++;
    if (new Set(once).size !== once.length) bad++;
  }
  test('every cut-up rule is a rearrangement and returns the page after its period', bad === 0, `${5 * 24 * 3} rules checked · longest period ${maxP}`);
}

(async () => {
  logic();
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const fx = await fixtures(browser);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });
  await page.goto(PAGE); await page.waitForFunction(() => !!window.__shikake);
  test('empty state shows the prompt', await page.evaluate(() => !document.getElementById('empty').hidden));
  await page.setInputFiles('#file0', fx.land); await page.setInputFiles('#file1', fx.face);
  await page.waitForTimeout(600);
  const snap = () => page.evaluate(() => { const cv = document.getElementById('cv'); const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let h = 2166136261; for (let i = 0; i < d.length; i += 7) { h ^= d[i]; h = Math.imul(h, 16777619); } return h >>> 0; });
  const redraw = () => page.evaluate(() => window.__shikake.render());
  const sheet = [];
  for (const id of ['cutup', 'stream', 'stoppage', 'disorder', 'onecut', 'equal']) {
    await page.evaluate((id) => window.__shikake.setDev(id), id); await page.waitForTimeout(250);
    const a = await snap(); await redraw(); const b = await snap();
    const r0 = await page.evaluate(() => window.__shikake.renders); await page.waitForTimeout(900);
    const r1 = await page.evaluate(() => window.__shikake.renders), c = await snap();
    test(`${id}: draws the same picture every time, and holds still`, a === b && b === c && r0 === r1);
    sheet.push([id, await page.evaluate(() => { const cv = document.getElementById('cv'), t = document.createElement('canvas'); t.width = 360; t.height = Math.round(360 * cv.height / cv.width); t.getContext('2d').drawImage(cv, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', .85); })]);
  }
  // the cut-up returns the page after its period
  await page.evaluate(() => { window.__shikake.setDev('cutup'); window.__shikake.set('depth', 4); window.__shikake.set('rule', 9); window.__shikake.set('turn', 1); window.__shikake.set('times', 0); window.__shikake.set('gap', 0); window.__shikake.render(); });
  const p0 = await snap();
  const per = +(await page.textContent('#readout')).match(/周期：(\d+)/)[1];
  await page.evaluate((p) => { window.__shikake.set('times', p); window.__shikake.render(); }, per); const pP = await snap();
  await page.evaluate(() => { window.__shikake.set('times', 1); window.__shikake.render(); }); const p1 = await snap();
  test('十字切り: after its period the page is exactly back; one step is not', p0 === pP && p0 !== p1, `period ${per}`);
  // equal measure is exact
  await page.evaluate(() => { window.__shikake.setDev('stream'); window.__shikake.set('equal', 'equal'); window.__shikake.set('k', 3); window.__shikake.set('stream', 'thue'); window.__shikake.render(); });
  const counts = (await page.textContent('#readout')).match(/[ABC] (\d+)/g).map((s) => +s.split(' ')[1]);
  test('数の流れ in 等量: every source gets the same number of cells (±1)', Math.max(...counts) - Math.min(...counts) <= 1, counts.join(' · '));
  await page.evaluate(() => { window.__shikake.setDev('equal'); window.__shikake.set('k', 7); window.__shikake.render(); });
  const areas = (await page.textContent('#readout')).match(/：([\d・]+)/)[1].split('・').map(Number);
  test('等量: k colours cover exactly the same area (±1 pixel)', areas.length === 7 && Math.max(...areas) - Math.min(...areas) <= 1, areas.join(' · '));
  // the seam matcher finds a known slide
  const found = await page.evaluate(() => {
    const K = window.__shikake, L = K.L, W = L.W, H = L.H, shift = 80;
    const B = { ...L, lum: { A: L.lum.A, B: new Float32Array(L.lum.A.length) } };
    for (let y = 0; y < L.lh; y++) for (let x = 0; x < L.lw; x++) B.lum.B[y * L.lw + x] = L.lum.A[y * L.lw + Math.max(0, x - shift / 2)];
    return K.DV.matchOffset(B, W / 2, H * .62, 1, 0, 0, 1, W * .45, Math.round(W * .25));
  });
  test('一刀: with B = A slid 80px, the seam matcher finds the slide (profiles 6px apart, so correlation stays below 1)', Math.abs(found[0] - 80) <= 4 && found[1] > .7, `found ${found[0]}px · correlation ${found[1].toFixed(3)}`);
  // sweeping a fader moves it on its own until stopped
  await page.evaluate(() => window.__shikake.setDev('stoppage'));
  const v0 = await page.evaluate(() => window.__shikake.S.p.stoppage.drop);
  await page.locator('.fd[data-f="drop"] .sweep').click(); await page.waitForTimeout(1000); await page.locator('.fd[data-f="drop"] .sweep').click();
  const v1 = await page.evaluate(() => window.__shikake.S.p.stoppage.drop); await page.waitForTimeout(500);
  const v2 = await page.evaluate(() => window.__shikake.S.p.stoppage.drop);
  test('走 steps a fader on its own; pressing again stops it', v1 > v0 + 3 && v1 === v2, `${v0} → ${v1}`);
  // dragging a fader
  const slot = page.locator('.fd[data-f="cuts"] .slot2'), bb = await slot.boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height * .8); await page.mouse.down(); await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height * .15, { steps: 5 }); await page.mouse.up();
  test('dragging a fader up raises it', await page.evaluate(() => window.__shikake.S.p.stoppage.cuts) >= 18);
  // put the result back in, then run it through another device
  await page.click('[data-bounce="2"]'); await page.waitForTimeout(300);
  await page.evaluate(() => { window.__shikake.setDev('disorder'); }); await page.waitForTimeout(300);
  test('the result can be put back as C and drawn by another device', (await page.textContent('#slots')).includes('落ちた定規の結果'));
  await page.screenshot({ path: path.join(OUT, 'desktop.png') });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.acts .btn:nth-child(2)')]);
  const sp = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(sp);
  test('静止画を保存 saves a PNG', /\.png$/.test(sp) && fs.statSync(sp).size > 50000, `${fs.statSync(sp).size} bytes`);
  test('no page or console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  const sh = await ctx.newPage(); await sh.setViewportSize({ width: 1140, height: 560 });
  await sh.setContent(`<body style="margin:0;background:#2f5a46;color:#e7efe9;font:13px sans-serif;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:8px">${sheet.map(([n, u]) => `<figure style="margin:0"><img src="${u}" style="width:100%;display:block"><figcaption>${n}</figcaption></figure>`).join('')}</body>`);
  await sh.screenshot({ path: path.join(OUT, 'devices.png'), fullPage: true });
  // phone
  const mp = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const perr = []; mp.on('pageerror', (e) => perr.push(e.message));
  await mp.goto(PAGE); await mp.waitForFunction(() => !!window.__shikake);
  await mp.setInputFiles('#file0', fx.land); await mp.setInputFiles('#file1', fx.face); await mp.waitForTimeout(800);
  const ov = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  test('phone width has no sideways scroll', ov <= 0, `overflow ${ov}px`);
  await mp.screenshot({ path: path.join(OUT, 'phone.png') });
  await mp.evaluate(() => window.scrollTo(0, 600)); await mp.waitForTimeout(200);
  await mp.screenshot({ path: path.join(OUT, 'phone-card.png') });
  test('phone: no page errors', perr.length === 0, perr.join(' | '));
  await browser.close();
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed · output in ${OUT}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
