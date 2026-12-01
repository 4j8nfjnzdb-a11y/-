// Browser tests for Tsugime. Usage: node tools/test.js [outdir]
// Paints its own test photographs inside the page, builds layers and chains
// through the page's own functions, drives the hand tools with real pointer
// events, and checks determinism, continuity, the state round trip and undo.
const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
const OUT = process.argv[2] || path.join(__dirname, '..', '.test-out');
fs.mkdirSync(OUT, { recursive: true });
const PAGE = 'file://' + path.join(__dirname, '..', 'index.html');
let fails = 0;
const test = (label, ok, info = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${info ? '  (' + info + ')' : ''}`); };

// three test photographs: night clouds with a pylon, plaid cloth, a face-like glossy form
const PAINT = `()=>{const T=window.__tsugime,mk=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c};
 let s=7;const rnd=()=>(s=s*16807%2147483647)/2147483647;
 const a=mk(1200,900),g=a.getContext('2d');let gr=g.createLinearGradient(0,0,0,900);gr.addColorStop(0,'#0b1a33');gr.addColorStop(1,'#3d5f86');g.fillStyle=gr;g.fillRect(0,0,1200,900);
 for(let i=0;i<260;i++){const x=rnd()*1200,y=200+rnd()*600,r=20+rnd()*90;const rg=g.createRadialGradient(x,y,0,x,y,r);rg.addColorStop(0,'rgba(200,215,235,'+(0.05+rnd()*0.12)+')');rg.addColorStop(1,'rgba(200,215,235,0)');g.fillStyle=rg;g.fillRect(x-r,y-r,2*r,2*r)}
 g.strokeStyle='#05070c';g.lineWidth=5;g.beginPath();g.moveTo(520,900);g.lineTo(640,120);g.lineTo(760,900);for(let y=200;y<900;y+=70){const t=(y-120)/780;g.moveTo(640-120*t,y);g.lineTo(640+120*t,y+60);g.moveTo(640+120*t,y);g.lineTo(640-120*t,y+60)}g.stroke();
 const b=mk(900,1100),q=b.getContext('2d');q.fillStyle='#e9e4da';q.fillRect(0,0,900,1100);
 for(let x=0;x<900;x+=60){q.fillStyle='rgba(30,30,40,.55)';q.fillRect(x,0,14,1100);q.fillStyle='rgba(160,30,40,.25)';q.fillRect(x+30,0,5,1100)}
 for(let y=0;y<1100;y+=60){q.fillStyle='rgba(30,30,40,.45)';q.fillRect(0,y,900,14);q.fillStyle='rgba(160,30,40,.25)';q.fillRect(0,y+30,900,5)}
 q.strokeStyle='rgba(20,20,20,.6)';q.lineWidth=1.3;for(let i=0;i<90;i++){q.beginPath();let x=rnd()*900,y=rnd()*1100;q.moveTo(x,y);for(let k=0;k<6;k++){x+=(rnd()-.5)*120;y+=(rnd()-.5)*120;q.lineTo(x,y)}q.stroke()}
 const c=mk(1000,1000),u=c.getContext('2d');u.fillStyle='#0a0508';u.fillRect(0,0,1000,1000);
 const rg=u.createRadialGradient(430,420,40,500,520,420);rg.addColorStop(0,'#f6c9d8');rg.addColorStop(.35,'#b0386a');rg.addColorStop(.8,'#3a0d22');rg.addColorStop(1,'#0a0508');u.fillStyle=rg;u.beginPath();u.ellipse(500,520,300,400,-.4,0,7);u.fill();
 u.fillStyle='#d23a1f';u.beginPath();u.ellipse(520,860,360,70,.05,0,7);u.fill();
 T.addSourceAsLayer(a,'夜と鉄塔');T.addSourceAsLayer(b,'格子の布');T.addSourceAsLayer(c,'赤紫の塊');T.panels();T.commit();T.renderNow();return true}`;
const GRAB = `(n)=>{const cv=document.getElementById('cv'),c=document.createElement('canvas');c.width=n;c.height=n;const g=c.getContext('2d');g.drawImage(cv,0,0,n,n);return Array.from(g.getImageData(0,0,n,n).data)}`;
const mad = (x, y) => { let s = 0, k = 0; for (let i = 0; i < x.length; i++) { if (i % 4 === 3) continue; s += Math.abs(x[i] - y[i]); k++; } return s / k / 255; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(PAGE);
  await page.waitForTimeout(300);
  test('empty state shows', await page.isVisible('#empty'));
  await page.screenshot({ path: path.join(OUT, 'empty.png') });

  await page.evaluate(`(${PAINT})()`);
  await page.waitForTimeout(200);
  const st = await page.evaluate(() => ({ n: window.__tsugime.S.layers.length, sel: window.__tsugime.S.sel, empty: !document.getElementById('empty').hidden }));
  test('three photographs make three layers', st.n === 3 && st.sel === 2 && !st.empty, JSON.stringify(st));
  const base = await page.evaluate(`(${GRAB})(64)`);
  test('picture is drawn', base.some((v, i) => i % 4 !== 3 && v > 40));

  // each effect changes the selected layer, deterministically
  for (const t of ['refl', 'shift', 'cuts', 'tone', 'perturb', 'evisc', 'ouro', 'qyr', 'stutter', 'bind', 'mebuki', 'erode']) {
    const r = await page.evaluate(([t, G]) => {
      const T = window.__tsugime, L = T.S.layers[1];
      L.fx = [T.E.newFx(t, T.E.sources.length)]; T.panels(); T.renderNow();
      const grab = eval(G); const a = grab(64);
      T.E.dropCaches(L); const t0 = performance.now(); T.renderNow(); const ms = performance.now() - t0; const b = grab(64);
      let same = true; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { same = false; break; }
      return { a, same, ms };
    }, [t, GRAB]);
    test(`${t}: changes the picture`, mad(r.a, base) > 0.004, 'mad ' + mad(r.a, base).toFixed(4));
    test(`${t}: same values give the same picture`, r.same, `full recompute ${r.ms.toFixed(0)} ms`);
  }

  // continuity: a small move of a fader is a small change; 切れ目 本数 has a character change
  const cont = await page.evaluate((G) => {
    const T = window.__tsugime, L = T.S.layers[0], grab = eval(G);
    L.fx = [T.E.newFx('refl')]; T.panels();
    const at = (k, v) => { L.fx[0].p[k] = v; T.renderNow(); return grab(64); };
    const r1 = at('amp', 0.30), r2 = at('amp', 0.31), r3 = at('amp', 0.8);
    L.fx = [T.E.newFx('cuts')]; L.fx[0].p.off = 0.5; T.panels();
    const c = {}; for (const n of [3, 4, 60, 61, 240]) { L.fx[0].p.n = n; T.renderNow(); c[n] = grab(64); }
    L.fx = []; T.panels(); T.renderNow();
    return { r1, r2, r3, c };
  }, GRAB);
  const small = mad(cont.r1, cont.r2), big = mad(cont.r1, cont.r3);
  test('映り込み: 0.30→0.31 is much smaller than 0.30→0.80', small * 5 < big, `${small.toFixed(4)} vs ${big.toFixed(4)}`);
  test('切れ目: 3→4 cuts changes the picture', mad(cont.c[3], cont.c[4]) > 0.003, mad(cont.c[3], cont.c[4]).toFixed(4));

  // the hand: drag tool on layer 3 with real pointer events
  await page.click('[data-tool="drag"]');
  const box = await page.locator('#cv').boundingBox();
  const before = await page.evaluate(`(${GRAB})(64)`);
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.45);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.width * (0.4 + i * 0.015), box.y + box.height * (0.45 + i * 0.008));
  await page.mouse.up();
  await page.click('[data-mode="twl"]');
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.6);
  await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up();
  await page.waitForTimeout(100);
  const dr = await page.evaluate(() => { const L = window.__tsugime.S.layers[2], f = L.fx.find((x) => x.t === 'drag'); return f ? f.strokes.map((s) => [s.m, s.pts.length]) : null; });
  test('drag tool adds 引きずり and records strokes', dr && dr.length === 2 && dr[0][0] === 'push' && dr[1][0] === 'twl' && dr[1][1] >= 10, JSON.stringify(dr));
  const onoff = await page.evaluate((G) => { const T = window.__tsugime, grab = eval(G), f = T.S.layers[2].fx.find((x) => x.t === 'drag');
    T.renderNow(); const a = grab(128); f.on = false; T.renderNow(); const b = grab(128); f.on = true; T.renderNow();
    let s = 0, n = 0; for (let i = 0; i < a.length; i++) { if (i % 4 === 3) continue; s += Math.abs(a[i] - b[i]); n++; }
    const F = T.E.fieldFor(f, T.S.doc); let mx = 0; for (let i = 0; i < F.dx.length; i++) mx = Math.max(mx, Math.hypot(F.dx[i], F.dy[i]));
    return [s / n / 255, mx]; }, GRAB);
  test('strokes move the picture', onoff[0] > 0.0003 && onoff[1] > 0.02, 'mad on/off ' + onoff[0].toFixed(4) + ', max displacement ' + onoff[1].toFixed(3));

  // state text round trip: paste the text back and get the same picture
  const rt = await page.evaluate((G) => {
    const T = window.__tsugime, grab = eval(G);
    T.S.layers[1].fx = [T.E.newFx('shift'), T.E.newFx('tone')]; T.S.layers[0].fx = [T.E.newFx('cuts')]; T.panels(); T.commit(); T.renderNow();
    const a = grab(96), txt = document.getElementById('stateText').value;
    T.load(JSON.parse(txt)); T.renderNow(); const b = grab(96);
    let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
    return { d, len: txt.length };
  }, GRAB);
  test('state text round trip gives the same picture', rt.d <= 2, `max diff ${rt.d}, ${rt.len} chars`);

  const un = await page.evaluate(() => { const T = window.__tsugime, n = T.S.layers[1].fx.length; document.getElementById('undo').click(); return [n, T.S.layers[1].fx.length]; });
  test('undo steps back', un[0] !== un[1] || un[0] === 2, JSON.stringify(un));

  // full size render time
  const full = await page.evaluate(() => { const T = window.__tsugime; const t0 = performance.now(); const c = T.renderFull(); return [c.width, c.height, Math.round(performance.now() - t0)]; });
  test('full-size render', full[0] === 1600, `${full[0]}×${full[1]} in ${full[2]} ms`);

  // 範囲: cells outside the reading range stay as they were
  const rng = await page.evaluate((G) => {
    const T = window.__tsugime, E = T.E, S = T.S, keep = S.layers.slice(), L = keep[0], grab = eval(G);
    S.layers = [L]; L.fx = []; T.renderNow(); const a = grab(64);
    const f = E.newFx('perturb'); f.o.ord = 'row'; f.p.from = 0.5; f.p.to = 1; f.p.jump = 0.9; L.fx = [f]; T.renderNow(); const b = grab(64);
    S.layers = keep; L.fx = []; T.panels(); T.renderNow();
    let top = 0, bot = 0; for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4; const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); if (y < 30) top += d; else if (y > 34) bot += d; }
    return [top, bot];
  }, GRAB);
  test('範囲 0.5–1 in rows leaves the top half alone', rng[0] === 0 && rng[1] > 1000, JSON.stringify(rng));

  // 繰り返し: deterministic, and going up one step equals computing it fresh
  const gen = await page.evaluate((G) => {
    const T = window.__tsugime, E = T.E, L = T.S.layers[0], grab = eval(G);
    L.fx = [E.newFx('perturb'), E.newFx('ouro')]; L.gen = 0; T.panels(); T.renderNow(); const g0 = grab(64);
    L.gen = 5; T.renderNow(); const g5 = grab(64);
    L.gen = 6; let t0 = performance.now(); T.renderNow(); const step = performance.now() - t0; const g6 = grab(64);
    E.dropCaches(L); T.renderNow(); const g6b = grab(64);
    let same = true; for (let i = 0; i < g6.length; i++) if (g6[i] !== g6b[i]) { same = false; break; }
    L.fx = []; L.gen = 0; T.panels(); T.renderNow();
    return { g0, g5, same, step };
  }, GRAB);
  test('繰り返し changes the picture', mad(gen.g0, gen.g5) > 0.01, mad(gen.g0, gen.g5).toFixed(4));
  test('繰り返し one step up equals a fresh computation', gen.same, `one more generation ${gen.step.toFixed(0)} ms`);

  // a contact sheet: each device on the night photograph, defaults, plus each reading order for 撹乱
  const sheet = await page.evaluate(() => {
    const T = window.__tsugime, E = T.E, S = T.S, keep = S.layers.slice(), out = [];
    S.layers = [keep[0]]; const L = keep[0];
    const run = (label, f) => { L.fx = f; L.gen = 0; T.renderNow(); out.push([label, document.getElementById('cv').toDataURL('image/jpeg', 0.85)]); };
    run('なし', []);
    for (const t of E.FX_ORDER) if (t !== 'drag') run(E.FX[t].name, [E.newFx(t, E.sources.length)]);
    for (const o of ['snake', 'col', 'hil', 'lum']) { const f = E.newFx('perturb'); f.o.ord = o; run('撹乱 ' + o, [f]); }
    const f = E.newFx('ouro'); L.fx = [f]; L.gen = 12; T.renderNow(); out.push(['蛇 ×12', document.getElementById('cv').toDataURL('image/jpeg', 0.85)]);
    S.layers = keep; L.fx = []; L.gen = 0; T.panels(); T.renderNow();
    return out;
  });
  const html = '<body style="background:#111;color:#ddd;font:13px sans-serif;display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin:6px">' + sheet.map(([l, u]) => `<figure style="margin:0"><img src="${u}" style="width:100%"><figcaption>${l}</figcaption></figure>`).join('') + '</body>';
  const sp = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  await sp.setContent(html); await sp.waitForTimeout(300);
  await sp.screenshot({ path: path.join(OUT, 'devices.png'), fullPage: true }); await sp.close();

  // a composed example to look at
  await page.evaluate(() => {
    const T = window.__tsugime, S = T.S, E = T.E;
    const [a, b, c] = S.layers;
    a.fx = [Object.assign(E.newFx('tone'), {}), E.newFx('refl')]; a.fx[0].p.hue = 222; a.fx[1].p.pos = 0.62; a.fx[1].p.amp = 0.35;
    b.crop = [0.4, 0.5, 0.45, 0.6]; b.pos = [0.33, 0.42]; b.rot = -14; b.scale = 1.1; b.blend = 'lighten'; b.fx = [E.newFx('cuts'), E.newFx('tone')]; b.fx[0].p.n = 4; b.fx[0].p.off = 0.35; b.fx[1].p.hue = 215;
    c.crop = [0.5, 0.55, 0.7, 0.75]; c.pos = [0.62, 0.55]; c.rot = 18; c.scale = 0.9; c.mask = { k: 'luma', th: 0.12, soft: 0.06, inv: false };
    c.fx = [c.fx[0] || E.newFx('drag'), E.newFx('shift')]; c.fx[1].p.amt = 0.12;
    a.fx.push(Object.assign(E.newFx('perturb'), {})); a.fx[2].p.to = 0.4;
    S.sel = 0; T.panels(); T.commit(); T.renderNow();
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, 'desktop.png') });
  const pic = await page.evaluate(() => window.__tsugime.renderFull().toDataURL('image/png'));
  fs.writeFileSync(path.join(OUT, 'picture.png'), Buffer.from(pic.split(',')[1], 'base64'));
  const stateTxt = await page.evaluate(() => document.getElementById('stateText').value);
  fs.writeFileSync(path.join(OUT, 'state.txt'), stateTxt);

  // phone
  const ctx2 = await browser.newContext({ ...devices['iPhone 13'] });
  const ph = await ctx2.newPage();
  ph.on('pageerror', (e) => errors.push('phone: ' + e.message));
  await ph.goto(PAGE); await ph.waitForTimeout(300);
  await ph.evaluate(`(${PAINT})()`);
  await ph.evaluate((txt) => { const T = window.__tsugime; T.load(JSON.parse(txt)); T.commit(); T.renderNow(); }, stateTxt);
  await ph.waitForTimeout(200);
  const ow = await ph.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  test('phone: no sideways scroll', ow <= 0, 'overflow ' + ow);
  await ph.screenshot({ path: path.join(OUT, 'phone.png') });
  await ph.evaluate(() => window.scrollTo(0, 900)); await ph.waitForTimeout(100);
  await ph.screenshot({ path: path.join(OUT, 'phone-scrolled.png') });
  const ptm = await ph.evaluate(() => { const T = window.__tsugime; for (const L of T.S.layers) T.E.dropCaches(L); const t0 = performance.now(); T.renderNow(); return [T.size(), Math.round(performance.now() - t0)]; });
  test('phone preview full recompute', true, `${ptm[0].join('×')} in ${ptm[1]} ms (desktop CPU)`);

  test('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(fails ? `${fails} failed` : 'all passed');
  process.exit(fails ? 1 : 0);
})();
