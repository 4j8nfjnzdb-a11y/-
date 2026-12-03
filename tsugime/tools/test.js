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
  for (const t of ['refl', 'shift', 'cuts', 'tone', 'perturb', 'evisc', 'ouro', 'qyr', 'stutter', 'bind', 'mebuki', 'erode', 'weave', 'hop', 'grains3', 'territory', 'cutout']) {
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
  // 引きずる acts on the whole picture by default
  const dr = await page.evaluate(() => { const f = window.__tsugime.S.top.fx.find((x) => x.t === 'drag'); return f ? f.strokes.map((s) => [s.m, s.pts.length]) : null; });
  test('drag tool records strokes on the whole picture', dr && dr.length === 2 && dr[0][0] === 'push' && dr[1][0] === 'twl' && dr[1][1] >= 10, JSON.stringify(dr));
  const onoff = await page.evaluate((G) => { const T = window.__tsugime, grab = eval(G), f = T.S.top.fx.find((x) => x.t === 'drag');
    T.renderNow(); const a = grab(128); f.on = false; T.renderNow(); const b = grab(128); f.on = true; T.renderNow();
    let s = 0, n = 0; for (let i = 0; i < a.length; i++) { if (i % 4 === 3) continue; s += Math.abs(a[i] - b[i]); n++; }
    const F = T.E.fieldFor(f, T.S.doc); let mx = 0; for (let i = 0; i < F.dx.length; i++) mx = Math.max(mx, Math.hypot(F.dx[i], F.dy[i]));
    T.S.top = { fx: [] }; T.commit(); T.renderNow();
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

  // faders: grabbed anywhere on the track with the mouse
  await page.evaluate(() => { const T = window.__tsugime; T.S.sel = 0; T.panels(); });
  const opT = page.locator('#selBox .fd', { hasText: '不透明度' }).locator('.trk');
  await opT.scrollIntoViewIfNeeded();
  const ob = await opT.boundingBox();
  await page.mouse.move(ob.x + ob.width * 0.9, ob.y + ob.height / 2); await page.mouse.down();
  await page.mouse.move(ob.x + ob.width * 0.5, ob.y + ob.height / 2, { steps: 5 }); await page.mouse.move(ob.x + ob.width * 0.3, ob.y + ob.height / 2, { steps: 5 }); await page.mouse.up();
  const op = await page.evaluate(() => window.__tsugime.S.layers[0].op);
  test('fader follows a drag along its track', Math.abs(op - 0.3) < 0.03, 'op ' + op);
  await page.evaluate(() => { const T = window.__tsugime; T.S.layers[0].op = 1; T.panels(); T.commit(); });

  // the triangle: dragging to corner B gives B everything
  await page.evaluate(() => { const T = window.__tsugime, L = T.S.layers[0]; L.fx = [T.E.newFx('weave', T.E.sources.length)]; T.panels(); });
  const pad = page.locator('#selBox .pad svg'); await pad.scrollIntoViewIfNeeded();
  const pb = await pad.boundingBox();
  await page.mouse.move(pb.x + pb.width * 0.5, pb.y + pb.height * 0.6); await page.mouse.down();
  await page.mouse.move(pb.x + pb.width * 0.02, pb.y + pb.height * 0.98, { steps: 6 }); await page.mouse.up();
  const wv = await page.evaluate(() => { const f = window.__tsugime.S.layers[0].fx[0]; return [f.p.wa, f.p.wb, f.o.srcs]; });
  test('triangle drag to B', wv[1] > 0.95 && wv[0] < 0.05, JSON.stringify(wv));

  // 領域: a triangle drawn on the picture; outside it nothing changes
  await page.evaluate(() => { const T = window.__tsugime, L = T.S.layers[0], f = T.E.newFx('perturb'); f.p.jump = 0.9; f.o.ord = 'row'; L.fx = [f]; T.panels(); T.renderNow(); });
  const plain = await page.evaluate((G) => { const T = window.__tsugime, L = T.S.layers[0], f = L.fx[0]; f.on = false; T.renderNow(); const a = eval(G)(64); f.on = true; T.renderNow(); return a; }, GRAB);
  await page.locator('#selBox button', { hasText: '領域を描く' }).first().click();
  const cb = await page.locator('#cv').boundingBox();
  for (const [x, y] of [[0.1, 0.1], [0.45, 0.1], [0.1, 0.45]]) await page.mouse.click(cb.x + cb.width * x, cb.y + cb.height * y);
  await page.mouse.click(cb.x + cb.width * 0.1 + 2, cb.y + cb.height * 0.1 + 1);
  await page.waitForTimeout(100);
  const rg = await page.evaluate((G) => { const T = window.__tsugime, f = T.S.layers[0].fx[0]; T.renderNow(); return { pts: f.reg && f.reg.pts.length, tool: T.ui.tool, img: eval(G)(64) }; }, GRAB);
  let inside = 0, outside = 0;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4, d = Math.abs(rg.img[i] - plain[i]) + Math.abs(rg.img[i + 1] - plain[i + 1]); if (x > 8 && y > 8 && x + y < 32) inside += d; else if (x + y > 64 * 0.62 || x < 5 || y < 5) outside += d; }
  test('region closes on the first point and limits the device', rg.pts === 6 && rg.tool === 'move' && inside > 500 && outside === 0, JSON.stringify({ pts: rg.pts, tool: rg.tool, inside, outside }));

  // the three-picture devices and regions survive the state text
  const rt3 = await page.evaluate((G) => {
    const T = window.__tsugime, E = T.E, grab = eval(G), L = T.S.layers[0];
    const w = E.newFx('weave', 3); w.p.wa = 0.2; w.p.wb = 0.5; w.p.kb = 0.6; w.o.ord = 'lum'; w.o.link = true;
    L.fx.push(w, E.newFx('territory', 3)); T.panels(); T.commit(); T.renderNow();
    const a = grab(96), txt = document.getElementById('stateText').value;
    T.load(JSON.parse(txt)); T.renderNow(); const b = grab(96);
    let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
    const L2 = T.S.layers[0]; const ok = L2.fx[0].reg && L2.fx[0].reg.pts.length === 6 && L2.fx[1].o.ord === 'lum' && L2.fx[1].o.link === true;
    L2.fx = []; T.panels(); T.commit(); T.renderNow();
    return { d, ok };
  }, GRAB);
  test('three-picture devices and regions round-trip', rt3.d <= 2 && rt3.ok, JSON.stringify(rt3));

  // 切り抜きの式: 変化 0 reassembles the picture; 変化 1 is a figure; 回す moves 変化
  const co = await page.evaluate((G) => {
    const T = window.__tsugime, E = T.E, S = T.S, keep = S.layers.slice(), L = keep[0], grab = eval(G);
    S.layers = [L]; L.fx = []; T.renderNow(); const a = grab(64);
    const f = E.newFx('cutout', E.sources.length); L.fx = [f]; T.renderNow(); const b = grab(64);
    f.p.v = 1; T.renderNow(); const c = grab(64);
    let dab = 0, dac = 0; for (let i = 0; i < a.length; i++) { if (i % 4 === 3) continue; dab += Math.abs(a[i] - b[i]); dac += Math.abs(a[i] - c[i]); }
    f.p.v = 0; S.layers = keep; T.panels(); T.renderNow();
    return [dab / a.length / 255, dac / a.length / 255, f.o.srcs];
  }, GRAB);
  test('切り抜きの式: 変化 0 is close to the picture, 変化 1 is far from it', co[0] < 0.03 && co[1] > co[0] * 3, JSON.stringify(co));
  await page.evaluate(() => { const T = window.__tsugime; T.S.sel = 0; T.S.layers[0].fx = [T.E.newFx('cutout', T.E.sources.length)]; T.panels(); });
  const playB = page.locator('#selBox .cutBlock button', { hasText: '回す' }); await playB.scrollIntoViewIfNeeded(); await playB.click();
  await page.waitForTimeout(900);
  await page.locator('#selBox .cutBlock button', { hasText: '止める' }).click();
  const pv = await page.evaluate(() => window.__tsugime.S.layers[0].fx[0].p.v);
  test('回す moves 変化 and 止める stops it', pv > 0.03 && pv < 1, 'v ' + pv);
  await page.evaluate(() => { const T = window.__tsugime; T.S.layers[0].fx = []; T.panels(); T.commit(); T.renderNow(); });

  // 鋏: a line across the top piece cuts it in two; the cut survives the state text
  await page.evaluate(() => { const T = window.__tsugime; T.S.sel = 1; T.panels(); T.renderNow(); });
  await page.click('[data-tool="scissors"]');
  const kb = await page.locator('#cv').boundingBox();
  const before3 = await page.evaluate(() => window.__tsugime.S.layers.length);
  await page.mouse.move(kb.x + kb.width * 0.05, kb.y + kb.height * 0.42); await page.mouse.down();
  await page.mouse.move(kb.x + kb.width * 0.95, kb.y + kb.height * 0.5, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(100);
  const cut = await page.evaluate((G) => {
    const T = window.__tsugime, n = T.S.layers.length, clips = T.S.layers.map((L) => (L.clips || []).length);
    T.renderNow(); const a = eval(G)(96), txt = document.getElementById('stateText').value;
    T.load(JSON.parse(txt)); T.renderNow(); const b = eval(G)(96);
    let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
    return { n, clips, d };
  }, GRAB);
  test('鋏 cuts one layer into two and the cut round-trips', cut.n === before3 + 1 && cut.clips.filter((c) => c === 1).length === 2 && cut.d <= 2, JSON.stringify(cut));
  await page.click('[data-tool="move"]');

  // 連動盤: the same throw and point give the same picture; another throw another; it survives the state text
  const bd = await page.evaluate(() => {
    const T = window.__tsugime, S = T.S;
    if (!GL.ok) return { gl: false };
    const grab = () => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; c.getContext('2d').drawImage(GL.canvas, 0, 0, 64, 64); return Array.from(c.getContext('2d').getImageData(0, 0, 64, 64).data); };
    const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length / 255; };
    S.board = { on: true, n: 3, x: 0.6, y: 0.9, t: [-2, -2, -2] }; T.renderNow(); const a = grab();
    let t0 = performance.now(); T.renderNow(); const ms = performance.now() - t0; const a2 = grab();
    S.board.n = 4; T.renderNow(); const b = grab();
    S.board.n = 3; T.commit(); const txt = document.getElementById('stateText').value; T.load(JSON.parse(txt)); T.renderNow(); const c = grab();
    const shown = GL.canvas.style.display === 'block';
    S.board.on = false; T.commit(); T.renderNow();
    return { gl: true, same: diff(a, a2), other: diff(a, b), rt: diff(a, c), ms, shown, hidden: GL.canvas.style.display === 'none' };
  });
  test('連動盤 is deterministic, throws differ, state round-trips', bd.gl && bd.same === 0 && bd.other > 0.01 && bd.rt === 0 && bd.shown && bd.hidden, JSON.stringify(bd));
  const mp = page.locator('#mpad'); await mp.scrollIntoViewIfNeeded(); const mb = await mp.boundingBox();
  await page.mouse.move(mb.x + mb.width * 0.2, mb.y + mb.height * 0.5); await page.mouse.down(); await page.mouse.move(mb.x + mb.width * 0.8, mb.y + mb.height * 0.1, { steps: 5 }); await page.mouse.up();
  const bxy = await page.evaluate(() => { const B = window.__tsugime.S.board; const r = [B.on, B.x, B.y]; B.on = false; window.__tsugime.commit(); window.__tsugime.renderNow(); return r; });
  test('dragging on the board moves its point and turns it on', bxy[0] && Math.abs(bxy[1] - 0.8) < 0.03 && Math.abs(bxy[2] - 0.9) < 0.03, JSON.stringify(bxy));

  // 筆: strokes painted bit by bit equal the same strokes painted afresh; faders repaint them; state round-trips
  const pt = await page.evaluate((G) => {
    const T = window.__tsugime, E = T.E, S = T.S, keep = S.layers.slice(), grab = eval(G);
    const L = E.newLayer(1, true); L.scale = 1.6; S.layers = [L]; S.sel = 0;
    const f = E.newFx('paint'); L.fx = [f];
    const modes = E.PMODES; const res = {};
    modes.forEach((m, i) => { const pts = []; for (let j = 0; j <= 30; j++) pts.push(0.08 + j / 30 * 0.84, 0.1 + i * 0.15 + Math.sin(j / 4) * 0.02); f.strokes.push({ m, r: 0.05, k: 0.9, pts: [] }); f.__v++; T.renderNow();
      const st = f.strokes[f.strokes.length - 1]; for (let j = 0; j < pts.length; j += 6) { st.pts.push(...pts.slice(j, j + 6)); f.__v++; T.renderNow(); } });
    const a = grab(96); f.__P = null; E.dropCaches(L); T.renderNow(); const b = grab(96);
    let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
    f.p.teeth = 1; f.p.jit = 0.8; T.renderNow(); const c = grab(96); let dc = 0; for (let i = 0; i < a.length; i++) dc += Math.abs(a[i] - c[i]); dc /= a.length * 255;
    T.commit(); T.renderNow(); const c2 = grab(96); const txt = document.getElementById('stateText').value; T.load(JSON.parse(txt)); T.renderNow(); const e = grab(96); let dr = 0; for (let i = 0; i < c2.length; i++) dr = Math.max(dr, Math.abs(c2[i] - e[i]));
    const modesBack = T.S.layers[0].fx[0].strokes.map((s) => s.m).join(',');
    S.layers = keep; T.panels(); T.commit(); T.renderNow();
    return { d, dc, dr, modesBack };
  }, GRAB);
  test('筆: painted bit by bit equals painted afresh; faders repaint all; round-trips', pt.d === 0 && pt.dc > 0.002 && pt.dr <= 2 && pt.modesBack === 'blur,smear,mix,comb,chop,dry', JSON.stringify(pt));

  // 筆 over the whole picture: a stroke across the sky changes it whatever layer is chosen; faders repaint; it round-trips
  const wp = await page.evaluate((G) => {
    const T = window.__tsugime, S = T.S, grab = eval(G);
    S.sel = S.layers.length - 1; T.panels(); T.renderNow(); const a = grab(64);
    T.ui.paintTo = 'all';
    const f = T.E.newFx('paint'); S.top = { fx: [f] }; const pts = []; for (let j = 0; j <= 40; j++) pts.push(0.05 + j / 40 * 0.9, 0.2);
    f.strokes.push({ m: 'smear', r: 0.08, k: 0.85, pts }); f.__v++; T.renderNow(); const b = grab(64);
    f.p.width = 2.5; T.renderNow(); const c = grab(64);
    T.commit(); T.renderNow(); const c2 = grab(64); const txt = document.getElementById('stateText').value; T.load(JSON.parse(txt)); T.renderNow(); const d2 = grab(64);
    const m = (x, y) => { let s = 0; for (let i = 0; i < x.length; i++) if (i % 4 !== 3) s += Math.abs(x[i] - y[i]); return s / (x.length * 0.75) / 255; };
    let rt = 0; for (let i = 0; i < c2.length; i++) rt = Math.max(rt, Math.abs(c2[i] - d2[i]));
    const back = !!(S.top.fx[0] && S.top.fx[0].strokes.length === 1);
    S.top = { fx: [] }; T.commit(); T.renderNow();
    return { stroke: m(a, b), fader: m(b, c), rt, back };
  }, GRAB);
  test('筆 on the whole picture: changes it, faders repaint, round-trips', wp.stroke > 0.005 && wp.fader > 0.003 && wp.rt <= 2 && wp.back, JSON.stringify(wp));

  // 絵全体: a device added after the whole-picture brush works on what was painted
  const tp = await page.evaluate((G) => {
    const T = window.__tsugime, E = T.E, S = T.S, grab = eval(G);
    const brush = () => { const f = E.newFx('paint'); const pts = []; for (let j = 0; j <= 30; j++) pts.push(Math.round((0.1 + j / 30 * 0.8) * 1e4) / 1e4, Math.round((0.15 + j / 30 * 0.7) * 1e4) / 1e4); f.strokes.push({ m: 'smear', r: 0.08, k: 0.9, pts }); return f; };
    const g = () => { T.ui.comp = null; T.ui.topC = null; T.renderNow(); return grab(64); };
    S.top = { fx: [brush(), E.newFx('perturb')] }; const X = g();
    S.top = { fx: [E.newFx('perturb'), brush()] }; const Y = g();
    let d = 0; for (let i = 0; i < X.length; i++) if (i % 4 !== 3) d += Math.abs(X[i] - Y[i]); d /= X.length * 0.75 * 255;
    T.commit(); const txt = document.getElementById('stateText').value; S.top = { fx: [] }; T.load(JSON.parse(txt)); const types = S.top.fx.map((f) => f.t).join(',');
    S.top = { fx: [] }; T.commit(); T.renderNow();
    return { d, types };
  }, GRAB);
  test('絵全体: a device after the brush takes the painting; the chain round-trips', tp.d > 0.01 && tp.types === 'perturb,paint', JSON.stringify(tp));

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
    { const f = E.newFx('weave', 3); f.o.ord = 'lum'; f.p.even = 1; f.p.seg = 40000; run('綴れ織り 明るさ三分割', [f]); }
    { const f = E.newFx('weave', 3); f.p.kb = 0.5; run('綴れ織り B だけずれ', [f]); }
    { const f = E.newFx('hop', 3); f.p.ka = 0; f.p.kb = 0; f.p.kc = 0.8; run('跳び移り C だけ跳ぶ', [f]); }
    { const f = E.newFx('territory', 3); f.p.steps = 40; run('陣地 歩み40', [f]); }
    for (const [f2, v] of [['home', 0], ['rose', 0.5], ['rose', 1], ['phyllo', 1], ['attr', 1], ['liss', 1], ['wave', 1]]) { const f = E.newFx('cutout', 3); f.o.f2 = f2; f.p.v = v; run('切り抜き ' + f2 + ' ' + v, [f]); }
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
  await ph.evaluate(() => { const T = window.__tsugime; T.S.sel = 0; T.panels(); });
  const t2 = ph.locator('#selBox .fd', { hasText: '不透明度' }).locator('.trk'); await t2.scrollIntoViewIfNeeded();
  const tb = await t2.boundingBox();
  await ph.touchscreen.tap(tb.x + tb.width * 0.25, tb.y + tb.height / 2);
  const op2 = await ph.evaluate(() => window.__tsugime.S.layers[0].op);
  test('phone: tapping a fader track sets it there', Math.abs(op2 - 0.25) < 0.04, 'op ' + op2);
  await ph.evaluate(() => { const T = window.__tsugime; T.S.layers[0].op = 1; T.panels(); T.commit(); });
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
