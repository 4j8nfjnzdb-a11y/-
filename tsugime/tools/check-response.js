// Do the devices work on what was painted? For every device, with a few
// strokes painted first:
//   絵全体: the 絵全体 chain [筆, device] against [device, 筆] and against
//           the device alone;
//   層:     a layer's chain [筆, device] (the brush at its head, as the app
//           puts it) against [device, 筆] and the device alone.
// "反応" = putting the device after the brush gives a different picture
// from putting it before (the device took the painting in); "跡" = the
// painting can still be seen through the device; "跡が変わる" = the picture
// differs from the painting alone (for devices that change each pixel by
// itself, like 色寄せ, before and after give nearly the same picture, so
// this is the measure that tells).
// Usage: node tools/check-response.js [outdir]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const T_SRC = fs.readFileSync(path.join(__dirname, 'test.js'), 'utf8');
const PAINT = eval(T_SRC.match(/const PAINT = (`[\s\S]*?`);/)[1]);
const OUT = process.argv[2] || path.join(__dirname, '..', '.test-out', 'response');
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1000, height: 800 } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto('file://' + path.join(__dirname, '..', 'index.html')); await p.waitForTimeout(300);
  await p.evaluate(`(${PAINT})()`);
  const rows = await p.evaluate(() => {
    const T = window.__tsugime, E = T.E, S = T.S;
    S.layers[1].pos = [0.36, 0.55]; S.layers[2].pos = [0.6, 0.42]; S.sel = 0;
    const N = 96;
    const grab = () => { T.ui.comp = null; T.ui.topC = null; for (const L of S.layers) E.dropCaches(L); T.renderNow(); const c = document.createElement('canvas'); c.width = N; c.height = N; c.getContext('2d').drawImage(document.getElementById('cv'), 0, 0, N, N); return c.getContext('2d').getImageData(0, 0, N, N).data; };
    const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) if (i % 4 !== 3) s += Math.abs(a[i] - b[i]); return s / (a.length * 0.75) / 255; };
    // strokes across, down and slanting, so that devices working along rows or columns meet them both ways
    const brush = () => { const f = E.newFx('paint'); f.p.width = 1.2; const r4 = (v) => Math.round(v * 1e4) / 1e4;
      const line = (m, x0, y0, x1, y1) => { const pts = []; for (let j = 0; j <= 40; j++) { const t = j / 40; pts.push(r4(x0 + (x1 - x0) * t + Math.sin(j / 5) * 0.02), r4(y0 + (y1 - y0) * t)); } f.strokes.push({ m, r: 0.08, k: 0.9, pts }); };
      line('smear', 0.06, 0.3, 0.94, 0.3); line('comb', 0.45, 0.06, 0.5, 0.94); line('dry', 0.08, 0.9, 0.92, 0.15); line('mix', 0.15, 0.6, 0.85, 0.62); return f; };
    const out = [];
    for (const t of E.FX_ORDER) {
      if (t === 'paint' || t === 'drag') continue;
      const mk = () => { const f = E.newFx(t, E.sources.length); if (t === 'cutout') f.p.v = 0.5; return f; };
      const row = { t, name: E.FX[t].name };
      // 絵全体
      S.top = { fx: [brush(), mk()] }; const X = grab();
      S.top = { fx: [mk(), brush()] }; const Y = grab();
      S.top = { fx: [mk()] }; const D = grab();
      S.top = { fx: [brush()] }; const P = grab();
      row.all = [diff(X, Y), diff(X, D), diff(X, P)];
      S.top = { fx: [] };
      // 層 (the base layer)
      const L = S.layers[0];
      L.fx = [brush(), mk()]; const X2 = grab();
      L.fx = [mk(), brush()]; const Y2 = grab();
      L.fx = [mk()]; const D2 = grab();
      L.fx = [brush()]; const P2 = grab();
      row.layer = [diff(X2, Y2), diff(X2, D2), diff(X2, P2)];
      L.fx = [brush(), mk()]; T.renderNow(); row.img = document.getElementById('cv').toDataURL('image/jpeg', 0.8);
      S.top = { fx: [brush(), mk()] }; L.fx = []; T.renderNow(); row.imgAll = document.getElementById('cv').toDataURL('image/jpeg', 0.8);
      L.fx = []; S.top = { fx: [] };
      out.push(row);
    }
    return out;
  });
  const ok = (v) => (v > 0.004 ? 'はい' : 'いいえ');
  const cell = (v) => v.map((x) => ok(x) + ' ' + x.toFixed(3)).join(' / ');
  console.log('装置'.padEnd(10), '絵全体: 反応 / 跡 / 跡が変わる', '          層: 反応 / 跡 / 跡が変わる');
  for (const r of rows) console.log(r.name.padEnd(10), cell(r.all), '   ', cell(r.layer));
  const html = '<body style="background:#111;color:#ddd;font:12px sans-serif;display:grid;grid-template-columns:repeat(6,1fr);gap:4px;margin:4px">' + rows.map((r) => `<figure style="margin:0"><img src="${r.imgAll}" style="width:100%"><figcaption>${r.name}（絵全体）</figcaption></figure><figure style="margin:0"><img src="${r.img}" style="width:100%"><figcaption>${r.name}（層）</figcaption></figure>`).join('') + '</body>';
  const sp = await b.newPage({ viewport: { width: 1500, height: 1000 } }); await sp.setContent(html); await sp.waitForTimeout(400);
  await sp.screenshot({ path: path.join(OUT, 'response.png'), fullPage: true });
  await b.close();
})();
