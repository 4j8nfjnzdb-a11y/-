// Times typical operations on an emulated iPhone with the CPU slowed 4x:
// painting, the brush faders, 引きずる, moving a layer, a device fader.
// Prints per-frame drawing time (median and worst) for each.
// Usage: node tools/profile.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const PAINT = eval(fs.readFileSync(path.join(__dirname, 'test.js'), 'utf8').match(/const PAINT = (`[\s\S]*?`);/)[1]);
(async () => {
  const b = await chromium.launch(); const c = await b.newContext(devices['iPhone 13']); const p = await c.newPage();
  p.on('pageerror', e => console.log('ERR', e.message));
  const cdp = await c.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await p.goto('file://' + path.join(__dirname, '..', 'index.html')); await p.waitForTimeout(300);
  await p.evaluate(`(${PAINT})()`);
  await p.evaluate(() => { const T = window.__tsugime, S = T.S, E = T.E; S.layers[1].pos = [0.36, 0.55]; S.layers[2].pos = [0.6, 0.42];
    S.layers[0].fx = [E.newFx('perturb')]; S.layers[1].fx = [E.newFx('refl')]; T.panels(); T.commit(); T.renderNow(); });
  await p.click('#fullBtn'); await p.waitForTimeout(400);
  const stats = async (label, fn) => { await p.evaluate(() => { window.__prof = []; }); const t0 = Date.now(); await fn(); await p.waitForTimeout(250); const d = await p.evaluate(() => window.__prof); const wall = Date.now() - t0;
    const s = d.slice().sort((a, b) => a - b); console.log(label.padEnd(34), 'frames', String(d.length).padStart(3), ' median', (s[s.length >> 1] || 0).toFixed(0).padStart(4), 'ms  max', (s[s.length - 1] || 0).toFixed(0).padStart(5), 'ms  wall', wall, 'ms'); };
  const box = async () => p.locator('#cv').boundingBox();
  const stroke = async (y) => { const cb = await box(); await p.mouse.move(cb.x + cb.width * 0.1, cb.y + cb.height * y); await p.mouse.down(); await p.mouse.move(cb.x + cb.width * 0.9, cb.y + cb.height * (y + 0.05), { steps: 30 }); await p.mouse.up(); };
  await p.click('[data-tool="paint"]');
  await stats('筆 first stroke (whole picture)', () => stroke(0.3));
  for (let i = 0; i < 6; i++) await stroke(0.35 + i * 0.06);
  await stats('筆 8th stroke', () => stroke(0.8));
  // fader drag on the mixer (伸び)
  const fd = p.locator('#fullFx .vfd', { hasText: '伸び' }).locator('.trk'); const fb = await fd.boundingBox();
  await stats('筆 fader drag (伸び)', async () => { await p.mouse.move(fb.x + fb.width / 2, fb.y + fb.height * 0.5); await p.mouse.down(); await p.mouse.move(fb.x + fb.width / 2, fb.y + fb.height * 0.1, { steps: 15 }); await p.mouse.up(); });
  await p.click('[data-tool="drag"]');
  await stats('引きずる stroke (whole picture)', () => stroke(0.5));
  await p.click('#fullBtn'); await p.waitForTimeout(300);
  await p.click('[data-tool="move"]');
  await stats('move a layer', async () => { const cb = await box(); await p.mouse.move(cb.x + cb.width * 0.6, cb.y + cb.height * 0.42); await p.mouse.down(); await p.mouse.move(cb.x + cb.width * 0.7, cb.y + cb.height * 0.5, { steps: 15 }); await p.mouse.up(); });
  await p.evaluate(() => { const T = window.__tsugime; T.S.sel = 0; T.panels(); });
  const lf = p.locator('#selBox .fd', { hasText: '跳ぶ' }).locator('.trk'); await lf.scrollIntoViewIfNeeded(); const lb = await lf.boundingBox();
  await stats('device fader drag (撹乱 跳ぶ)', async () => { await p.mouse.move(lb.x + lb.width * 0.2, lb.y + lb.height / 2); await p.mouse.down(); await p.mouse.move(lb.x + lb.width * 0.7, lb.y + lb.height / 2, { steps: 15 }); await p.mouse.up(); });
  await b.close();
})();
