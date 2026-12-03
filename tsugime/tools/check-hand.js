// Checks every hand tool on an emulated iPhone with real pointer strokes:
// each way of the brush (a stroke across the picture, and holding still),
// each brush fader taken to both ends, each mode of 引きずる, and the
// scissors. Prints how much changed inside the band the finger crossed
// (mean change / share of pixels that changed visibly) and saves a picture
// of each. Usage: node tools/check-hand.js [outdir]
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const T_SRC = fs.readFileSync(path.join(__dirname, 'test.js'), 'utf8');
global.PAINT = eval(T_SRC.match(/const PAINT = (`[\s\S]*?`);/)[1]);
const OUT = process.argv[2] || path.join(__dirname, '..', '.test-out', 'hand');
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch(); const c = await b.newContext(devices['iPhone 13']); const p = await c.newPage();
  p.on('pageerror', e => console.log('ERR', e.message));
  await p.goto('file://' + path.join(__dirname, '..', 'index.html')); await p.waitForTimeout(300);
  await p.evaluate(`(${PAINT})()`);
  await p.evaluate(() => { const T = window.__tsugime, S = T.S; S.layers[1].pos = [0.36, 0.55]; S.layers[1].rot = -12; S.layers[2].pos = [0.6, 0.42]; T.panels(); T.commit(); T.renderNow(); });
  await p.click('#fullBtn'); await p.waitForTimeout(300);
  const N = 128;
  const grab = () => p.evaluate((N) => { const T = window.__tsugime; T.renderNow(); const src = (window.GL && GL.ok && GL.canvas.style.display === 'block') ? GL.canvas : document.getElementById('cv'); const c = document.createElement('canvas'); c.width = N; c.height = N; c.getContext('2d').drawImage(src, 0, 0, N, N); return Array.from(c.getContext('2d').getImageData(0, 0, N, N).data); }, N);
  // change inside a horizontal band [y0,y1] (fractions)
  const band = (a, bb, y0, y1) => { let s = 0, n = 0, big = 0; for (let y = Math.floor(y0 * N); y < Math.ceil(y1 * N); y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4; const d = (Math.abs(a[i] - bb[i]) + Math.abs(a[i + 1] - bb[i + 1]) + Math.abs(a[i + 2] - bb[i + 2])) / 3; s += d; n++; if (d > 12) big++; } return [s / n / 255, big / n]; };
  const box = async () => p.locator('#cv').boundingBox();
  const strokeAt = async (y, hold) => { const cb = await box(); await p.mouse.move(cb.x + cb.width * 0.08, cb.y + cb.height * y); await p.mouse.down(); if (hold) { await p.waitForTimeout(hold); } else { await p.mouse.move(cb.x + cb.width * 0.92, cb.y + cb.height * (y + 0.02), { steps: 30 }); } await p.mouse.up(); await p.waitForTimeout(60); };
  const holdAt = async (x, y, ms) => { const cb = await box(); await p.mouse.move(cb.x + cb.width * x, cb.y + cb.height * y); await p.mouse.down(); await p.mouse.move(cb.x + cb.width * (x + 0.002), cb.y + cb.height * y); await p.waitForTimeout(ms); await p.mouse.up(); await p.waitForTimeout(60); };
  const reset = () => p.evaluate(() => { const T = window.__tsugime; T.S.top = { fx: [] }; T.ui.topC = null; for (const L of T.S.layers) L.fx = L.fx.filter((f) => f.t !== 'paint' && f.t !== 'drag'); T.ui.comp = null; T.panels(); T.commit(); T.renderNow(); });
  const rows = [];
  const save = async (name) => { const url = await p.evaluate(() => { const T = window.__tsugime; T.renderNow(); return document.getElementById('cv').toDataURL('image/jpeg', 0.85); }); fs.writeFileSync(OUT + '/' + name + '.jpg', Buffer.from(url.split(',')[1], 'base64')); };
  // ---------- 筆, whole picture
  await p.click('[data-tool="paint"]');
  for (const mode of ['blur', 'smear', 'mix', 'comb', 'chop', 'dry']) {
    await reset(); await p.click(`[data-pmode="${mode}"]`);
    const a = await grab();
    await strokeAt(0.45);
    const s1 = await grab();
    const r = { tool: '筆 ' + mode, stroke: band(a, s1, 0.38, 0.55) };
    await save('paint_' + mode);
    // faders, to each end
    const fr = await p.evaluate(() => { const T = window.__tsugime, f = T.S.top.fx.find((x) => x.t === 'paint'); if (!f) return null; return Object.keys(f.p); });
    r.faders = {};
    if (fr) for (const k of fr) {
      const spec = await p.evaluate((k) => { const d = window.__tsugime.E.FX.paint.params.find((q) => q[0] === k); return [d[2], d[3], window.__tsugime.S.top.fx.find((x) => x.t === 'paint').p[k]]; }, k);
      let best = 0;
      for (const v of [spec[0], spec[1]]) { await p.evaluate(([k, v]) => { const T = window.__tsugime; T.S.top.fx.find((x) => x.t === 'paint').p[k] = v; }, [k, v]); const g = await grab(); best = Math.max(best, band(s1, g, 0.3, 0.62)[0]); }
      await p.evaluate(([k, v]) => { window.__tsugime.S.top.fx.find((x) => x.t === 'paint').p[k] = v; }, [k, spec[2]]);
      r.faders[k] = best;
    }
    // hold still at a boundary for a second
    await reset(); await p.click(`[data-pmode="${mode}"]`);
    const h0 = await grab(); await holdAt(0.6, 0.66, 900); const h1 = await grab();
    r.hold = band(h0, h1, 0.56, 0.76);
    rows.push(r);
  }
  // ---------- 引きずる (chosen layer as the app has it)
  await reset(); await p.click('[data-tool="drag"]');
  for (const mode of ['push', 'twl', 'twr', 'pin', 'blo']) {
    await reset(); await p.click(`[data-mode="${mode}"]`);
    const a = await grab();
    if (mode === 'push') await strokeAt(0.45); else await holdAt(0.5, 0.45, 900);
    const s1 = await grab();
    const info = await p.evaluate(() => { const T = window.__tsugime; return T.S.sel + 1; });
    rows.push({ tool: '引きずる ' + mode + '（層' + info + '）', stroke: band(a, s1, 0.3, 0.62) });
    await save('drag_' + mode);
  }
  // ---------- 鋏
  await reset(); await p.click('[data-tool="scissors"]');
  { const n0 = await p.evaluate(() => window.__tsugime.S.layers.length); const a = await grab(); await strokeAt(0.5); const n1 = await p.evaluate(() => window.__tsugime.S.layers.length); const s1 = await grab(); rows.push({ tool: '鋏（層 ' + n0 + '→' + n1 + '）', stroke: band(a, s1, 0.3, 0.7) }); await save('scissors'); }
  for (const r of rows) console.log(r.tool.padEnd(22), 'stroke', r.stroke.map((v) => v.toFixed(3)).join(' / '), r.hold ? ' hold ' + r.hold.map((v) => v.toFixed(3)).join(' / ') : '', r.faders ? ' faders ' + Object.entries(r.faders).map(([k, v]) => k + ' ' + v.toFixed(3)).join(' ') : '');
  await b.close();
})();
