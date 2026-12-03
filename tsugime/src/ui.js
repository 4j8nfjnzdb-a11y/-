/* ui.js — the bench: photographs, ground, layers, the selected layer's
   chain, the hand tools on the picture, history, state text, export. */
{
'use strict';
const $ = (id) => document.getElementById(id);
const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const { clamp } = E;

const S = { doc: [1600, 1600], bg: '#000000', layers: [], sel: -1, board: { on: false, n: 1, x: 0.5, y: 0, t: [-2, -2, -2] } };
/* 筆 over the whole picture: a 筆 that paints what is seen, after all the layers */
/* 絵全体: a chain that works on what is seen (all layers composited):
   the whole-picture 筆 first, then 引きずり, then any devices added to it, so
   those devices take the painting with everything else */
S.top = { fx: [] };
const topOf = (t) => S.top.fx.find((f) => f.t === t);
const finishFx = () => { let f = topOf('paint'); if (!f) { f = E.newFx('paint'); Object.assign(f.p, { amt: 1, len: 1, teeth: 0.4, jit: 0.25, width: 1 }); S.top.fx.unshift(f); } return f; };
const finishDragFx = () => { let f = topOf('drag'); if (!f) { f = E.newFx('drag'); S.top.fx.splice(S.top.fx.findIndex((x) => x.t === 'paint') + 1, 0, f); } return f; };
const topActive = (fx) => fx.on && (!fx.strokes || fx.strokes.length > 0);
const finishOn = () => S.top.fx.some(topActive);
const sig = (fx) => JSON.stringify([fx.t, fx.p, fx.o || 0, fx.__v || 0, fx.__reset || 0, fx.reg || 0]);
/* the whole picture through the 絵全体 chain, each stage kept until it or what is under it changes */
function finished(w, hh) {
  let buf = compositeBuffer(w, hh), key = ui.comp.key;
  if (!ui.topC) ui.topC = [];
  S.top.fx.forEach((fx, i) => {
    if (!topActive(fx)) return;
    key += '|' + sig(fx);
    const c = ui.topC[i];
    if (c && c.key === key) { buf = c.buf; return; }
    buf = E.runFx(fx, buf, w, hh, { doc: S.doc });
    ui.topC[i] = { key, buf };
  });
  return buf;
}
const shellOf = (fx) => ({ src: 0, crop: [0.5, 0.5, 1, 1], pos: [0.5, 0.5], rot: 0, scale: 1, op: 1, blend: 'source-over', vis: true, mask: { k: 'rect', th: 0.5, soft: 0.08, inv: false }, clips: [], fx: [fx] });
const COARSE = window.matchMedia && matchMedia('(pointer: coarse)').matches;
const ui = { tool: 'move', mode: 'push', brush: { r: 0.08, k: 0.85 }, A: null, showA: false, aspect: '1:1', long: 1600, lastMs: 0, draftDiv: 2, glide: null };
const ASPECTS = [['1:1', 1, 1], ['4:5', 4, 5], ['3:4', 3, 4], ['2:3', 2, 3], ['3:2', 3, 2], ['4:3', 4, 3], ['16:9', 16, 9], ['photo', 0, 0]];

const cv = $('cv'), ctx = cv.getContext('2d'), stage = $('stage');
let W = 800, H = 800, ghost = null, pending = false;

const msg = (t) => { $('msg').textContent = t || ''; };
const selL = () => S.layers[S.sel] || null;

/* ---------------- preview size and drawing ---------------- */
function fitPreview() {
  const r = stage.getBoundingClientRect();
  const pad = 14, aw = Math.max(80, r.width - pad), ah = Math.max(80, r.height - pad);
  const a = S.doc[0] / S.doc[1];
  let cw = aw, ch = aw / a;
  if (ch > ah) { ch = ah; cw = ah * a; }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let pw = Math.round(cw * dpr), ph = Math.round(ch * dpr);
  // phones get a smaller preview: the CPU chains cost the square of this
  const cap = (COARSE ? 620 : 900) / Math.max(pw, ph);
  if (cap < 1) { pw = Math.round(pw * cap); ph = Math.round(ph * cap); }
  if (pw !== W || ph !== H) { W = cv.width = Math.max(16, pw); H = cv.height = Math.max(16, ph); }
  cv.style.width = Math.round(cw) + 'px'; cv.style.height = Math.round(ch) + 'px';
}
function req() { if (!pending) { pending = true; requestAnimationFrame(draw); } }
/* while a fader or the triangle is being dragged, draw at half size so the
   hand is never held up by the computation; draw properly on release */
let draft = 0, dcv = null;
function beginDraft() { draft++; }
function endDraft() { draft = Math.max(0, draft - 1); if (!draft) req(); }
function draw() {
  pending = false;
  const tProf = performance.now();
  try { draw0(); } finally { if (window.__prof) window.__prof.push(performance.now() - tProf); }
}
function draw0() {
  if (ui.showA && ui.A) { if (GL.ok) GL.canvas.style.display = 'none'; ctx.fillStyle = S.bg; ctx.fillRect(0, 0, W, H); ctx.drawImage(ui.A, 0, 0, W, H); drawOverlay(); return; }
  const t0 = performance.now(), k = draft && !ghost ? 1 / ui.draftDiv : 1;
  const dw = Math.max(16, Math.round(W * k)), dh = Math.max(16, Math.round(H * k));
  const gc = GL.ok ? GL.canvas : null;
  if (finishOn() && !ghost) {
    // paint over what is seen: the composite (cached while nothing under it changes), then the strokes
    if (gc) gc.style.display = 'none';
    const w = k < 1 ? dw : W, hh = k < 1 ? dh : H, out = finished(w, hh);
    if (!fcv || fcv.width !== w || fcv.height !== hh) fcv = E.mk(w, hh);
    const g = fcv.getContext('2d'), id = g.createImageData(w, hh), d = id.data;
    for (let i = 0; i < out.length; i += 4) { const a = out[i + 3]; if (!a) continue; const q = 255 / a; d[i] = out[i] * q; d[i + 1] = out[i + 1] * q; d[i + 2] = out[i + 2] * q; d[i + 3] = a; }
    g.putImageData(id, 0, 0);
    ctx.fillStyle = S.bg; ctx.fillRect(0, 0, W, H); ctx.drawImage(fcv, 0, 0, W, H);
    if (k === 1) { ui.lastMs = performance.now() - t0; ui.draftDiv = ui.lastMs > 140 ? 3 : 2; }
    drawOverlay(); return;
  }
  if (boardOn()) {
    // the board: layers come from their caches, the GPU does the rest, and
    // its canvas is shown as it is (copying it back to 2D would stall)
    GL.composite(boardItems(dw, dh, true), S.bg, W, H);
    if (gc.parentNode !== stage) { gc.className = 'glcv'; stage.insertBefore(gc, cv.nextSibling); }
    gc.style.display = 'block'; gc.style.left = cv.offsetLeft + 'px'; gc.style.top = cv.offsetTop + 'px'; gc.style.width = cv.clientWidth + 'px'; gc.style.height = cv.clientHeight + 'px';
    drawOverlay(); return;
  }
  if (gc) gc.style.display = 'none';
  if (k < 1) {
    if (!dcv || dcv.width !== dw || dcv.height !== dh) dcv = E.mk(dw, dh);
    E.render(S, dcv.getContext('2d'), dw, dh, null);
    ctx.imageSmoothingEnabled = true; ctx.drawImage(dcv, 0, 0, W, H);
  } else E.render(S, ctx, W, H, ghost);
  // if a full drawing is slow, drafts get coarser
  if (k === 1) { ui.lastMs = performance.now() - t0; ui.draftDiv = ui.lastMs > 140 ? 3 : 2; }
  drawOverlay();
}

/* what is seen, as a premultiplied buffer, kept while no layer under it changes */
let fcv = null, ccv = null;
function compositeBuffer(w, hh) {
  const parts = [w, hh, S.bg, ghost ? Math.random() : 0];
  for (const L of S.layers) {
    if (!L.vis || !E.sources[L.src]) continue;
    parts.push(E.layerStages(L, S.doc, w, hh).__ver, L.blend, L.op);
  }
  if (boardOn()) parts.push(JSON.stringify(boardValues()), boardTargets().join());
  const key = parts.join('|');
  if (ui.comp && ui.comp.key === key) return ui.comp.buf;
  if (!ccv || ccv.width !== w || ccv.height !== hh) ccv = E.mk(w, hh);
  const g = ccv.getContext('2d');
  if (boardOn()) { g.clearRect(0, 0, w, hh); g.drawImage(GL.composite(boardItems(w, hh, true), S.bg, w, hh), 0, 0, w, hh); }
  else E.render(S, g, w, hh, ghost);
  const buf = E.premul(g.getImageData(0, 0, w, hh).data);
  ui.comp = { key, buf };
  return buf;
}

/* ---------------- 連動盤 ---------------- */
const boardOn = () => S.board.on && GL.ok && !ghost;
function boardTargets() {
  const auto = []; for (let i = S.layers.length - 1; i >= 0 && auto.length < 3; i--) auto.push(i);
  return S.board.t.map((x, j) => (x === -2 ? (auto[j] != null ? auto[j] : -1) : x < S.layers.length ? x : -1));
}
function boardValues() {
  const B = S.board, P = E.macroPlan(B.n);
  let v = E.macroValues(P, B.x, B.y);
  if (ui.glide) {
    const g = clamp((performance.now() - ui.glide.t0) / 700, 0, 1), e = g * g * (3 - 2 * g);
    v = E.macroMix(E.macroValues(ui.glide.P, B.x, B.y), v, e);
    if (g >= 1) ui.glide = null; else req();
  }
  return v;
}
function boardItems(w, h, keep) {
  const V = boardValues(), T = boardTargets(), items = [];
  S.layers.forEach((L, i) => {
    if (!L.vis || !E.sources[L.src]) return;
    const j = T.indexOf(i);
    items.push({ cv: E.layerStages(L, S.doc, w, h, keep), L, v: j >= 0 ? V[j] : null });
  });
  return items;
}
/* the outline of the region being drawn */
function drawOverlay() {
  const ov = $('ov');
  if (ui.tool === 'scissors' && ui.cutLine) {
    const cw = cv.clientWidth, ch = cv.clientHeight, [a, b] = ui.cutLine;
    ov.removeAttribute('hidden');
    ov.style.left = cv.offsetLeft + 'px'; ov.style.top = cv.offsetTop + 'px'; ov.style.width = cw + 'px'; ov.style.height = ch + 'px';
    ov.setAttribute('viewBox', `0 0 ${cw} ${ch}`);
    ov.innerHTML = `<line x1="${a[0] * cw}" y1="${a[1] * ch}" x2="${b[0] * cw}" y2="${b[1] * ch}" class="cut"/><circle cx="${a[0] * cw}" cy="${a[1] * ch}" r="4"/>`;
    return;
  }
  const fx = ui.tool === 'region' ? ui.regionFx : null;
  // (an <svg> has no .hidden property; the attribute has to be set)
  if (!fx || !fx.reg) { ov.innerHTML = ''; ov.setAttribute('hidden', ''); return; }
  const cw = cv.clientWidth, ch = cv.clientHeight, P = fx.reg.pts;
  ov.removeAttribute('hidden');
  ov.style.left = cv.offsetLeft + 'px'; ov.style.top = cv.offsetTop + 'px'; ov.style.width = cw + 'px'; ov.style.height = ch + 'px';
  ov.setAttribute('viewBox', `0 0 ${cw} ${ch}`);
  let pts = '', dots = '';
  for (let i = 0; i < P.length; i += 2) { const x = (P[i] * cw).toFixed(1), y = (P[i + 1] * ch).toFixed(1); pts += x + ',' + y + ' '; dots += `<circle cx="${x}" cy="${y}" r="${i ? 4 : 6}"/>`; }
  ov.innerHTML = (P.length >= 6 ? `<polygon points="${pts}"/>` : `<polyline points="${pts}"/>`) + dots;
}
new ResizeObserver(() => { fitPreview(); req(); }).observe(stage);

/* ---------------- ground ---------------- */
function docDims() {
  const a = ASPECTS.find((x) => x[0] === ui.aspect) || ASPECTS[0];
  let rw = a[1], rh = a[2];
  if (!rw) { const s = E.sources[(S.layers[0] || {}).src || 0]; rw = s ? s.w : 1; rh = s ? s.h : 1; }
  return rw >= rh ? [ui.long, Math.round(ui.long * rh / rw)] : [Math.round(ui.long * rw / rh), ui.long];
}
function setDoc() { S.doc = docDims(); fitPreview(); req(); }
$('aspect').innerHTML = ASPECTS.map((a) => `<option value="${a[0]}">${a[0] === 'photo' ? '最初の写真' : a[0]}</option>`).join('');
$('aspect').onchange = (e) => { ui.aspect = e.target.value; setDoc(); commit(); };
$('long').onchange = (e) => { ui.long = +e.target.value; setDoc(); commit(); };
$('bg').oninput = (e) => { S.bg = e.target.value; req(); };
$('bg').onchange = () => commit();

/* ---------------- photographs ---------------- */
$('pick').onclick = $('pickEmpty').onclick = () => $('file').click();
$('file').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('dropping'); });
stage.addEventListener('dragleave', () => stage.classList.remove('dropping'));
stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('dropping'); addFiles([...e.dataTransfer.files].filter((f) => /^image\//.test(f.type))); });
function loadImg(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error(file.name)); };
    img.src = url;
  });
}
async function addFiles(files) {
  if (!files.length) return;
  msg('読み込み中…');
  let n = 0;
  for (const f of files) {
    try { const img = await loadImg(f); addSourceAsLayer(img, f.name.replace(/\.[^.]+$/, '')); n++; }
    catch (err) { msg('読み込めませんでした：' + err.message); }
  }
  if (n) { msg(n + ' 枚入りました。'); panels(); setDoc(); commit(); }
}
function addSourceAsLayer(img, name) {
  const si = E.addSource(img, name);
  const first = S.layers.length === 0;
  const L = E.newLayer(si, first);
  if (!first) {
    const i = S.layers.length;
    L.pos = [0.5 + 0.17 * Math.cos(i * 2.4), 0.5 + 0.17 * Math.sin(i * 2.4)];
    L.rot = ((i * 37) % 50) - 25;
  }
  S.layers.push(L); S.sel = S.layers.length - 1;
  return L;
}
function renderSrcs() {
  const box = $('srcs'); box.innerHTML = '';
  E.sources.forEach((s, i) => {
    const f = h('figure'), c = E.mk(96, 96), g = c.getContext('2d'), k = Math.max(96 / s.w, 96 / s.h);
    g.drawImage(s.cv, (96 - s.w * k) / 2, (96 - s.h * k) / 2, s.w * k, s.h * k);
    const b = h('button'); b.type = 'button'; b.title = 'この写真から層を足す'; b.style.cssText = 'padding:0;border:0;background:none'; b.appendChild(c);
    b.onclick = () => { const L = E.newLayer(i, false); L.pos = [0.5, 0.5]; S.layers.push(L); S.sel = S.layers.length - 1; panels(); req(); commit(); msg('写真' + (i + 1) + ' から層を足しました。'); };
    f.appendChild(b); f.appendChild(h('figcaption', '', (i + 1) + ' ' + s.name)); box.appendChild(f);
  });
  $('empty').hidden = E.sources.length > 0;
}

/* ---------------- faders ---------------- */
function fmt(v, sp) { return sp.int ? String(Math.round(v)) : (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)); }
/* A fader that can be grabbed anywhere along its track (the native slider
   on iPhone moves only when its thin thumb is caught). Horizontal drags move
   it; vertical ones still scroll the page; a tap jumps to the tapped place. */
function fader(label, sp, get, set, vertical) {
  // sp: {min, max, def, log, int, unit}; vertical: a mixer-style fader for the full view
  const el = h('div', vertical ? 'vfd' : 'fd'), lb = h('button', 'lb', label), tr = h('div', vertical ? 'trk vtrk' : 'trk'), fill = h('div', 'fill'), knob = h('div', 'knob'), nm = h('input');
  const at = (e, r) => (vertical ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width);
  lb.type = 'button'; lb.title = 'ダブルクリックで既定値 ' + fmt(sp.def, sp) + (sp.unit || '');
  tr.append(fill, knob); tr.tabIndex = 0; tr.setAttribute('role', 'slider'); tr.setAttribute('aria-label', label);
  nm.type = 'number'; nm.inputMode = 'decimal'; nm.step = sp.int ? 1 : 0.01; nm.setAttribute('aria-label', label + 'の値');
  const to01 = (v) => clamp(sp.log ? Math.log(v / sp.min) / Math.log(sp.max / sp.min) : (v - sp.min) / (sp.max - sp.min), 0, 1);
  const from01 = (t) => { t = clamp(t, 0, 1); const v = sp.log ? sp.min * Math.pow(sp.max / sp.min, t) : sp.min + (sp.max - sp.min) * t; return sp.int ? Math.round(v) : v; };
  const show = () => {
    const v = get(), t = to01(v) * 100;
    if (vertical) { knob.style.top = (100 - t) + '%'; fill.style.height = t + '%'; } else { knob.style.left = t + '%'; fill.style.width = t + '%'; }
    nm.value = fmt(v, sp); tr.setAttribute('aria-valuenow', fmt(v, sp));
  };
  const apply = (v) => { set(v); show(); req(); };
  let drag = null;
  tr.addEventListener('pointerdown', (e) => {
    const r = tr.getBoundingClientRect();
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, r, live: vertical || e.pointerType !== 'touch' };
    if (drag.live) { tr.setPointerCapture(e.pointerId); tr.classList.add('on'); beginDraft(); apply(from01(at(e, r))); }
  });
  tr.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.live) {
      const dx = Math.abs(e.clientX - drag.x0), dy = Math.abs(e.clientY - drag.y0);
      if (dx < 5 || dx < dy) return;
      drag.live = true; tr.setPointerCapture(e.pointerId); tr.classList.add('on'); beginDraft();
    }
    apply(from01(at(e, drag.r)));
  });
  const end = (e, tap) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null; tr.classList.remove('on');
    if (d.live) { endDraft(); commit(); }
    else if (tap) { apply(from01(at(e, d.r))); commit(); }
  };
  tr.addEventListener('pointerup', (e) => end(e, true));
  tr.addEventListener('pointercancel', (e) => end(e, false));
  tr.addEventListener('keydown', (e) => {
    const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    let v;
    if (dir) { const before = get(); v = from01(to01(before) + dir * (e.shiftKey ? 0.1 : 0.01)); if (sp.int && v === Math.round(before)) v = clamp(Math.round(before) + dir, sp.min, sp.max); }
    else if (e.key === 'Home') v = sp.min; else if (e.key === 'End') v = sp.max; else return;
    e.preventDefault(); apply(v); commit();
  });
  nm.onchange = () => { let v = parseFloat(nm.value); if (!isFinite(v)) { show(); return; } v = clamp(sp.int ? Math.round(v) : v, sp.min, sp.max); apply(v); commit(); };
  lb.ondblclick = () => { apply(sp.def); commit(); };
  if (vertical) { nm.readOnly = true; nm.tabIndex = -1; el.append(nm, tr, lb); } else el.append(lb, tr, nm);
  show(); el.refresh = show;
  return el;
}
const spec = (s) => ({ min: s[2], max: s[3], def: s[4], ...(s[5] || {}) });

/* brush settings (not part of the picture's state) */
$('brush').append(
  fader('大きさ', { min: 0.01, max: 0.35, def: 0.08, log: 1 }, () => ui.brush.r, (v) => { ui.brush.r = v; }),
  fader('強さ', { min: 0.05, max: 1, def: 0.85 }, () => ui.brush.k, (v) => { ui.brush.k = v; }),
);

/* ---------------- layers list ---------------- */
function layerLabel(i) { return '層' + (i + 1); }
function renderLayers() {
  const ol = $('layers'); ol.innerHTML = '';
  {
    const li = h('li', 'top' + (ui.topSel ? ' sel' : '')), nm = h('button', 'nm', '絵全体'); nm.type = 'button';
    nm.appendChild(h('small', '', S.top.fx.length ? S.top.fx.map((f) => E.FX[f.t].name + (f.strokes ? '（' + f.strokes.length + '）' : '')).join('→') : '重ねた絵に効く装置（筆・引きずり・ほか）'));
    nm.onclick = () => { ui.topSel = true; renderLayers(); renderSel(); };
    li.appendChild(nm); ol.appendChild(li);
  }
  for (let i = S.layers.length - 1; i >= 0; i--) {
    const L = S.layers[i], li = h('li', i === S.sel && !ui.topSel ? 'sel' : '');
    const eye = h('button', 'eye', '見'); eye.type = 'button'; eye.setAttribute('aria-pressed', String(L.vis)); eye.title = '表示';
    eye.onclick = () => { L.vis = !L.vis; renderLayers(); req(); commit(); };
    const nm = h('button', 'nm', layerLabel(i)); nm.type = 'button';
    const s = E.sources[L.src]; nm.appendChild(h('small', '', (s ? '写真' + (L.src + 1) : '写真なし') + (L.fx.length ? ' · ' + L.fx.map((f) => E.FX[f.t].name).join('→') : '')));
    nm.onclick = () => { S.sel = i; ui.topSel = false; panels(); };
    const up = h('button', 'btn x', '↑'); up.type = 'button'; up.title = '前へ'; up.disabled = i === S.layers.length - 1;
    up.onclick = () => { [S.layers[i], S.layers[i + 1]] = [S.layers[i + 1], S.layers[i]]; S.sel = i + 1; panels(); req(); commit(); };
    const dn = h('button', 'btn x', '↓'); dn.type = 'button'; dn.title = '後ろへ'; dn.disabled = i === 0;
    dn.onclick = () => { [S.layers[i], S.layers[i - 1]] = [S.layers[i - 1], S.layers[i]]; S.sel = i - 1; panels(); req(); commit(); };
    const del = h('button', 'btn x', '×'); del.type = 'button'; del.title = 'この層を消す';
    del.onclick = () => { S.layers.splice(i, 1); S.sel = Math.min(S.sel, S.layers.length - 1); panels(); req(); commit(); msg(layerLabel(i) + 'を消しました。戻すで元に戻せます。'); };
    li.append(eye, nm, up, dn, del); ol.appendChild(li);
  }
}
$('addLayer').onclick = () => {
  if (!E.sources.length) { $('file').click(); return; }
  const cur = selL(), L = E.newLayer(cur ? cur.src : E.sources.length - 1, false);
  S.layers.push(L); S.sel = S.layers.length - 1; panels(); req(); commit();
};

/* ---------------- the selected layer ---------------- */
function renderTop(box) {
  box.hidden = false;
  const head = h('div', 'boxHead'); head.appendChild(h('h2', '', '絵全体の設定')); box.appendChild(head);
  box.appendChild(h('p', 'note', '全部の層を重ねた絵に、上から順に効きます。「効かせる先：絵全体」で描いた筆と引きずりもここに入り、その後に足した装置は、描いた跡ごと処理します。'));
  const list = h('div', 'fxList');
  S.top.fx.forEach((fx, i) => list.appendChild(fxCard(S.top, fx, i)));
  if (!S.top.fx.length) list.appendChild(h('p', 'note', 'まだありません。'));
  const add = h('div', 'addGroups');
  for (const [grp, label] of [['cut', '鋏と数式'], ['form', '形と光'], ['sound', '音のアプリから'], ['trio', '三つから（「この層」は重ねた絵）']]) {
    const row = h('div', 'addFx'); row.appendChild(h('span', 'addLb', label));
    for (const t of E.FX_ORDER) {
      if (E.FX[t].group !== grp || t === 'paint' || t === 'drag') continue;
      const b = h('button', 'btn small', '+ ' + E.FX[t].name); b.type = 'button';
      b.onclick = () => { S.top.fx.push(E.newFx(t, E.sources.length)); renderSel(); renderLayers(); req(); commit(); };
      row.appendChild(b);
    }
    add.appendChild(row);
  }
  const sect = h('div', 'sect'); sect.append(list, add); box.appendChild(sect);
}
function renderSel() {
  const box = $('selBox'), L = selL(); box.innerHTML = '';
  if (ui.topSel) { renderTop(box); return; }
  box.hidden = !L;
  if (!L) return;
  const head = h('div', 'boxHead'); head.appendChild(h('h2', '', layerLabel(S.sel) + ' の設定')); box.appendChild(head);

  // material
  const m = h('div', 'sect'); m.appendChild(h('h3', '', '素材'));
  const sel = h('select'); sel.setAttribute('aria-label', '写真');
  sel.innerHTML = E.sources.map((s, i) => `<option value="${i}">写真${i + 1}</option>`).join('');
  sel.value = L.src; sel.onchange = () => { L.src = +sel.value; drawThumb(); req(); commit(); renderLayers(); };
  const lab = h('label', 'inline', '写真 '); lab.appendChild(sel); m.appendChild(lab);
  const cr = h('div', 'cropRow'), th = E.mk(96, 96), fs = h('div', 'faders');
  th.setAttribute('aria-label', '切り出す位置（ドラッグで動かす）');
  const thumbDims = () => { const s = E.sources[L.src]; if (!s) return [96, 96]; const k = 96 / s.w; return [96, Math.max(24, Math.min(160, Math.round(s.h * k)))]; };
  function drawThumb() {
    const s = E.sources[L.src]; const [tw, tt] = thumbDims(); th.width = tw * 2; th.height = tt * 2; th.style.height = tt + 'px';
    const g = th.getContext('2d'); g.clearRect(0, 0, th.width, th.height); if (!s) return;
    g.drawImage(s.cv, 0, 0, th.width, th.height);
    const [x, y, w, hh] = E.cropRect(L, s), k = th.width / s.w;
    g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.rect(0, 0, th.width, th.height); g.rect(x * k, y * k, w * k, hh * k); g.fill('evenodd');
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(x * k + 1, y * k + 1, w * k - 2, hh * k - 2);
  }
  let tp = null;
  th.onpointerdown = (e) => { th.setPointerCapture(e.pointerId); tp = [e.clientX, e.clientY, L.crop[0], L.crop[1]]; };
  th.onpointermove = (e) => {
    if (!tp) return; const r = th.getBoundingClientRect();
    L.crop[0] = clamp(tp[2] + (e.clientX - tp[0]) / r.width, 0, 1); L.crop[1] = clamp(tp[3] + (e.clientY - tp[1]) / r.height, 0, 1);
    drawThumb(); cropF.forEach((f) => f.refresh && f.refresh()); req();
  };
  th.onpointerup = th.onpointercancel = () => { if (tp) { tp = null; renderSel(); commit(); } };
  const cropF = [
    fader('横', { min: 0, max: 1, def: 0.5 }, () => L.crop[0], (v) => { L.crop[0] = v; drawThumb(); }),
    fader('縦', { min: 0, max: 1, def: 0.5 }, () => L.crop[1], (v) => { L.crop[1] = v; drawThumb(); }),
    fader('幅', { min: 0.02, max: 1, def: 0.5 }, () => L.crop[2], (v) => { L.crop[2] = v; drawThumb(); }),
    fader('高さ', { min: 0.02, max: 1, def: 0.5 }, () => L.crop[3], (v) => { L.crop[3] = v; drawThumb(); }),
  ];
  fs.append(...cropF); cr.append(th, fs); m.appendChild(cr); drawThumb();
  // key
  const kseg = h('div', 'seg'); kseg.setAttribute('role', 'group'); kseg.setAttribute('aria-label', '抜き方');
  for (const [k, t] of [['rect', '矩形のまま'], ['luma', '明暗で抜く']]) {
    const b = h('button', '', t); b.type = 'button'; b.setAttribute('aria-pressed', String(L.mask.k === k));
    b.onclick = () => { L.mask.k = k; renderSel(); req(); commit(); }; kseg.appendChild(b);
  }
  m.appendChild(kseg);
  if (L.mask.k === 'luma') {
    const kf = h('div', 'faders');
    kf.append(
      fader('しきい', { min: 0, max: 1, def: 0.5 }, () => L.mask.th, (v) => { L.mask.th = v; }),
      fader('やわらかさ', { min: 0, max: 0.5, def: 0.08 }, () => L.mask.soft, (v) => { L.mask.soft = v; }),
    );
    const inv = h('button', 'btn small', '明るい方を抜く'); inv.type = 'button'; inv.setAttribute('aria-pressed', String(L.mask.inv));
    inv.onclick = () => { L.mask.inv = !L.mask.inv; renderSel(); req(); commit(); };
    m.append(kf, inv);
  }
  box.appendChild(m);

  // placement
  const p = h('div', 'sect'); p.appendChild(h('h3', '', '置き方'));
  const pf = h('div', 'faders');
  pf.append(
    fader('横', { min: -0.5, max: 1.5, def: 0.5 }, () => L.pos[0], (v) => { L.pos[0] = v; }),
    fader('縦', { min: -0.5, max: 1.5, def: 0.5 }, () => L.pos[1], (v) => { L.pos[1] = v; }),
    fader('回転', { min: -180, max: 180, def: 0, int: 1, unit: '°' }, () => L.rot, (v) => { L.rot = v; }),
    fader('大きさ', { min: 0.05, max: 6, def: 1, log: 1 }, () => L.scale, (v) => { L.scale = v; }),
    fader('不透明度', { min: 0, max: 1, def: 1 }, () => L.op, (v) => { L.op = v; }),
  );
  const bl = h('select'); bl.setAttribute('aria-label', '重ね方');
  bl.innerHTML = E.BLENDS.map((b) => `<option value="${b[0]}">${b[1]}</option>`).join(''); bl.value = L.blend;
  bl.onchange = () => { L.blend = bl.value; req(); commit(); };
  const bll = h('label', 'inline', '重ね方 '); bll.appendChild(bl);
  p.append(pf, bll); box.appendChild(p);

  // chain
  const c = h('div', 'sect'); c.appendChild(h('h3', '', 'エフェクト（上から順に通る）'));
  const list = h('div', 'fxList');
  L.fx.forEach((fx, i) => list.appendChild(fxCard(L, fx, i)));
  if (!L.fx.length) list.appendChild(h('p', 'note', 'まだありません。下から足すと、この層だけに効きます。'));
  const add = h('div', 'addGroups');
  for (const [grp, label] of [['cut', '鋏と数式（二枚を切れ端にして数式の形へ）'], ['form', '形と光'], ['sound', '音のアプリから'], ['trio', '三つから（三つの絵を同時に）']]) {
    const row = h('div', 'addFx'); row.appendChild(h('span', 'addLb', label));
    for (const t of E.FX_ORDER) {
      if (E.FX[t].group !== grp) continue;
      const b = h('button', 'btn small', '+ ' + E.FX[t].name); b.type = 'button';
      b.onclick = () => { L.fx.push(E.newFx(t, E.sources.length)); renderSel(); renderLayers(); req(); commit(); };
      row.appendChild(b);
    }
    add.appendChild(row);
  }
  c.append(list, add); box.appendChild(c);

  // feedback: the chain's output through the chain again
  const fb = h('div', 'sect'); fb.appendChild(h('h3', '', '出力を入力に戻す'));
  fb.appendChild(h('p', 'note', 'この層のエフェクトの並びを、出てきた絵にもう一度通します。回すと一回ずつ増えて、どんどん崩れていきます。止めればそこで止まり、同じ回数なら同じ絵になります。'));
  const genF = fader('繰り返し', { min: 0, max: 300, def: 0, int: 1 }, () => L.gen || 0, (v) => { L.gen = v; });
  ui.genFader = genF;
  const run = h('button', 'btn small', running.has(L) ? '止める' : '回す'); run.type = 'button'; run.setAttribute('aria-pressed', String(running.has(L)));
  run.onclick = () => toggleRun(L);
  const row2 = h('div', 'row'); row2.appendChild(run);
  fb.append(genF, row2); box.appendChild(fb);
}

/* 回す: one more generation per frame until stopped (or 300) */
const running = new Set();
let runTimer = 0;
function toggleRun(L) {
  if (running.has(L)) { running.delete(L); commit(); }
  else {
    if (!L.fx.some((f) => f.on)) { msg('エフェクトが入っていないので、回しても変わりません。'); return; }
    running.add(L); if (!runTimer) runTimer = requestAnimationFrame(runStep);
  }
  renderSel();
}
function runStep() {
  runTimer = 0;
  for (const L of [...running]) {
    if (!S.layers.includes(L)) { running.delete(L); continue; }
    L.gen = (L.gen || 0) + 1;
    if (L.gen >= 300) running.delete(L);
  }
  pending = false; draw();
  if (ui.genFader) ui.genFader.refresh();
  if (running.size) runTimer = requestAnimationFrame(runStep);
  else { renderSel(); commit(); }
}
function fxCard(L, fx, i) {
  const d = E.FX[fx.t], card = h('div', 'fx' + (fx.on ? '' : ' off'));
  const head = h('div', 'fxHead'); head.appendChild(h('h3', '', (i + 1) + '. ' + d.name));
  const on = h('button', 'on', fx.on ? '入' : '切'); on.type = 'button'; on.setAttribute('aria-pressed', String(fx.on)); on.title = '効かせる／外す';
  on.onclick = () => { fx.on = !fx.on; renderSel(); req(); commit(); };
  const up = h('button', 'btn x', '↑'); up.type = 'button'; up.title = '前に通す'; up.disabled = i === 0;
  up.onclick = () => { [L.fx[i - 1], L.fx[i]] = [L.fx[i], L.fx[i - 1]]; renderSel(); renderLayers(); req(); commit(); };
  const dn = h('button', 'btn x', '↓'); dn.type = 'button'; dn.title = '後に通す'; dn.disabled = i === L.fx.length - 1;
  dn.onclick = () => { [L.fx[i + 1], L.fx[i]] = [L.fx[i], L.fx[i + 1]]; renderSel(); renderLayers(); req(); commit(); };
  const del = h('button', 'btn x', '×'); del.type = 'button'; del.title = '外す';
  del.onclick = () => { L.fx.splice(i, 1); renderSel(); renderLayers(); req(); commit(); };
  head.append(on, up, dn, del); card.appendChild(head);
  if (d.from) card.appendChild(h('p', 'from', d.from));
  card.appendChild(h('p', 'note', d.note));
  if (fx.t === 'cutout') { card.appendChild(cutoutBlock(fx, d)); card.appendChild(regionRow(fx)); return card; }
  if (fx.o && 'ord' in fx.o) {
    const seg = h('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '読む順番');
    seg.appendChild(h('span', 'segLb', '読む順番'));
    for (const [k, t] of E.ORDERS) {
      const b = h('button', '', t); b.type = 'button'; b.setAttribute('aria-pressed', String(fx.o.ord === k));
      b.onclick = () => { fx.o.ord = k; renderSel(); req(); commit(); }; seg.appendChild(b);
    }
    card.appendChild(seg);
  }
  if (fx.o && 'src' in fx.o) {
    const sel = h('select'); sel.setAttribute('aria-label', '相手の写真');
    sel.innerHTML = E.sources.map((s, j) => `<option value="${j}">写真${j + 1}</option>`).join('');
    sel.value = String(Math.min(fx.o.src, E.sources.length - 1));
    sel.onchange = () => { fx.o.src = +sel.value; req(); commit(); };
    const lab = h('label', 'inline', '相手 '); lab.appendChild(sel); card.appendChild(lab);
  }
  if (fx.o && fx.o.srcs) card.appendChild(trioBlock(fx, d));
  // 粗さ and 範囲 belong with the reading order; the device's own faders follow
  const shared = h('div', 'faders shared'), fs = h('div', 'faders');
  for (const s of d.params) {
    const sp = spec(s);
    if (sp.pad || sp.trio != null) continue;
    (['R', 'from', 'to'].includes(s[0]) ? shared : fs).appendChild(fader(s[1], sp, () => fx.p[s[0]], (v) => { fx.p[s[0]] = v; }));
  }
  if (shared.children.length) card.appendChild(shared);
  card.appendChild(fs);
  card.appendChild(regionRow(fx));
  if (fx.t === 'shift') {
    const seg = h('div', 'seg');
    for (const [k, t] of [['h', '横にずらす'], ['v', '縦にずらす']]) {
      const b = h('button', '', t); b.type = 'button'; b.setAttribute('aria-pressed', String(fx.o.dir === k));
      b.onclick = () => { fx.o.dir = k; renderSel(); req(); commit(); }; seg.appendChild(b);
    }
    card.appendChild(seg);
  }
  if (fx.t === 'drag') {
    const row = h('div', 'row');
    row.appendChild(h('span', 'note', fx.strokes.length + ' 筆'));
    const back = h('button', 'btn small', '一筆戻す'); back.type = 'button'; back.disabled = !fx.strokes.length;
    back.onclick = () => { fx.strokes.pop(); fx.__reset = (fx.__reset || 0) + 1; fx.__v++; renderSel(); req(); commit(); };
    const clr = h('button', 'btn small', '全部消す'); clr.type = 'button'; clr.disabled = !fx.strokes.length;
    clr.onclick = () => { fx.strokes = []; fx.__reset = (fx.__reset || 0) + 1; fx.__v++; renderSel(); req(); commit(); };
    const go = h('button', 'btn small', '引きずる道具へ'); go.type = 'button'; go.onclick = () => setTool('drag');
    row.append(back, clr, go); card.appendChild(row);
  }
  return card;
}
/* 切り抜きの式: pictures, scissors, the two figures with their formulas, and the motion */
function cutoutBlock(fx, d) {
  const box = h('div', 'cutBlock');
  const of = (grp) => d.params.filter((q) => (q[5] || {}).grp === grp);
  const F = {};
  const mkF = (q, after) => (F[q[0]] = fader(q[1], spec(q), () => fx.p[q[0]], (v) => { fx.p[q[0]] = v; if (after) after(); }));
  const sect = (title) => { const sc = h('div', 'cutSect'); sc.appendChild(h('h4', '', title)); box.appendChild(sc); return sc; };
  // the two pictures
  const s1 = sect('二枚');
  const row = h('div', 'corners');
  fx.o.srcs.forEach((k, i) => {
    const sel = h('select'); sel.setAttribute('aria-label', 'AB'[i] + ' の絵');
    sel.innerHTML = '<option value="-1">この層</option>' + E.sources.map((q, j) => `<option value="${j}">写真${j + 1}</option>`).join('');
    sel.value = String(k < E.sources.length ? k : -1);
    sel.onchange = () => { fx.o.srcs[i] = +sel.value; req(); commit(); };
    const lab = h('label', 'inline', 'AB'[i] + ' '); lab.appendChild(sel); row.appendChild(lab);
  });
  const base = h('button', 'btn small', '下地にこの層を残す'); base.type = 'button'; base.setAttribute('aria-pressed', String(!!fx.o.base));
  base.onclick = () => { fx.o.base = !fx.o.base; base.setAttribute('aria-pressed', String(fx.o.base)); req(); commit(); };
  row.appendChild(base);
  const f1 = h('div', 'faders'); of('pics').forEach((q) => f1.appendChild(mkF(q)));
  s1.append(row, f1);
  // scissors
  const s2 = sect('鋏');
  const f2 = h('div', 'faders'); of('scissors').forEach((q) => f2.appendChild(mkF(q)));
  s2.appendChild(f2);
  // figures
  const s3 = sect('形');
  const figRow = (which) => {
    const key = which === 1 ? 'f1' : 'f2', kk = which === 1 ? 'k1' : 'k2', wrap = h('div', 'fig');
    const sel = h('select'); sel.setAttribute('aria-label', '形' + which);
    sel.innerHTML = E.FORMS.map((f) => `<option value="${f[0]}">${f[1]}</option>`).join(''); sel.value = fx.o[key];
    const eq = h('p', 'eq', E.formula(fx.o[key], fx.p[kk]));
    sel.onchange = () => { fx.o[key] = sel.value; eq.textContent = E.formula(fx.o[key], fx.p[kk]); req(); commit(); };
    const lab = h('label', 'inline', '形' + which + ' '); lab.appendChild(sel);
    const kq = d.params.find((q) => q[0] === kk);
    wrap.append(lab, eq, mkF(kq, () => { eq.textContent = E.formula(fx.o[key], fx.p[kk]); }));
    return { wrap, refresh: () => { sel.value = fx.o[key]; eq.textContent = E.formula(fx.o[key], fx.p[kk]); F[kk].refresh(); } };
  };
  const r1 = figRow(1), r2 = figRow(2);
  s3.append(r1.wrap, r2.wrap);
  const f3 = h('div', 'faders'); of('move').forEach((q) => f3.appendChild(mkF(q)));
  const prow = h('div', 'row');
  const playing = play && play.fx === fx;
  const pb = h('button', 'btn small', playing ? '止める' : '回す'); pb.type = 'button'; pb.setAttribute('aria-pressed', String(!!playing));
  pb.title = '変化を自分で動かし続ける';
  pb.onclick = () => togglePlay(fx);
  const cy = h('button', 'btn small', '巡る'); cy.type = 'button'; cy.setAttribute('aria-pressed', String(!!fx.o.cyc));
  cy.title = '変化が 1 に届いたら、形2 を形1 にして、次の数式へ移る';
  cy.onclick = () => { fx.o.cyc = !fx.o.cyc; cy.setAttribute('aria-pressed', String(fx.o.cyc)); commit(); };
  prow.append(pb, cy);
  s3.append(f3, prow);
  if (playing) play.refresh = () => { F.v.refresh(); r1.refresh(); r2.refresh(); };
  return box;
}
/* 回す for 変化: back and forth, or on through new figures (巡る) */
let play = null;
function togglePlay(fx) {
  if (play) { const was = play.fx; cancelAnimationFrame(play.raf); play = null; endDraft(); commit(); renderSel(); if (was === fx) return; }
  play = { fx, dir: 1, last: performance.now(), raf: 0, refresh: null };
  beginDraft(); renderSel();
  play.raf = requestAnimationFrame(playStep);
}
function playStep(ts) {
  const P = play; if (!P) return;
  if (!S.layers.some((L) => L.fx.includes(P.fx))) { play = null; endDraft(); return; }
  const dt = Math.min(0.1, Math.max(0, (ts - P.last) / 1000)); P.last = ts;
  const fx = P.fx; fx.p.v += P.dir * dt / 3.5;
  if (fx.p.v >= 1) { if (fx.o.cyc) E.cycleOn(fx); else { fx.p.v = 1; P.dir = -1; } }
  else if (fx.p.v <= 0) { fx.p.v = 0; P.dir = 1; }
  pending = false; draw();
  if (P.refresh) P.refresh();
  P.raf = requestAnimationFrame(playStep);
}

/* the three corners, the triangle, and each corner's own amount */
const cornerName = (k) => (k < 0 ? 'この層' : '写真' + (k + 1));
function trioBlock(fx, d) {
  const box = h('div', 'trio');
  const row = h('div', 'corners');
  fx.o.srcs.forEach((k, i) => {
    const sel = h('select'); sel.setAttribute('aria-label', 'ABC'[i] + ' の絵');
    sel.innerHTML = '<option value="-1">この層</option>' + E.sources.map((s, j) => `<option value="${j}">写真${j + 1}</option>`).join('');
    sel.value = String(k < E.sources.length ? k : -1);
    sel.onchange = () => { fx.o.srcs[i] = +sel.value; renderSel(); req(); commit(); };
    const lab = h('label', 'inline', 'ABC'[i] + ' '); lab.appendChild(sel); row.appendChild(lab);
  });
  box.appendChild(row);
  const wrap = h('div', 'padRow');
  wrap.appendChild(triPad(fx));
  const per = d.params.filter((s) => s[5] && s[5].trio != null), keys = per.map((s) => s[0]), fs = h('div', 'faders'), F = [];
  per.forEach((s, i) => {
    const f = fader('ABC'[i] + ' ' + s[1], spec(s), () => fx.p[s[0]], (v) => {
      const dv = v - fx.p[s[0]]; fx.p[s[0]] = v;
      if (fx.o.link) keys.forEach((k2, j) => { if (j !== i) { fx.p[k2] = clamp(fx.p[k2] + dv, 0, 1); F[j] && F[j].refresh(); } });
    });
    F.push(f); fs.appendChild(f);
  });
  const link = h('button', 'btn small', '三つを連動'); link.type = 'button'; link.setAttribute('aria-pressed', String(!!fx.o.link));
  link.title = '一つを動かすと、ほかの二つも同じだけ動く';
  link.onclick = () => { fx.o.link = !fx.o.link; link.setAttribute('aria-pressed', String(fx.o.link)); commit(); };
  const side = h('div', 'perCol'); side.append(fs, link);
  wrap.appendChild(side); box.appendChild(wrap);
  return box;
}
function triPad(fx) {
  const Wd = 200, Hd = 176, P = [[100, 14], [14, 162], [186, 162]];
  const box = h('div', 'pad'), sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), read = h('p', 'padRead');
  sv.setAttribute('viewBox', `0 0 ${Wd} ${Hd}`); sv.setAttribute('role', 'img'); sv.setAttribute('aria-label', '三つの割合（点を動かす）');
  const ws = () => { const a = Math.max(0, fx.p.wa), b = Math.max(0, fx.p.wb), c = Math.max(0, 1 - fx.p.wa - fx.p.wb), t = a + b + c || 1; return [a / t, b / t, c / t]; };
  function paint() {
    const w = ws(), x = w[0] * P[0][0] + w[1] * P[1][0] + w[2] * P[2][0], y = w[0] * P[0][1] + w[1] * P[1][1] + w[2] * P[2][1];
    sv.innerHTML = `<polygon points="${P.map((q) => q.join(',')).join(' ')}" class="tri"/>` +
      P.map((q, i) => `<line x1="${x}" y1="${y}" x2="${q[0]}" y2="${q[1]}" class="spoke" style="opacity:${0.25 + 0.75 * w[i]}"/>`).join('') +
      P.map((q, i) => `<text x="${q[0] + (i === 0 ? 10 : i === 1 ? -2 : 2)}" y="${q[1] + (i === 0 ? 4 : 12)}" text-anchor="${i === 1 ? 'start' : i === 2 ? 'end' : 'start'}" class="cn">${'ABC'[i]}</text>`).join('') +
      `<circle cx="${x}" cy="${y}" r="9" class="pt"/>`;
    read.textContent = w.map((v, i) => 'ABC'[i] + '（' + cornerName(fx.o.srcs[i]) + '）' + Math.round(v * 100) + '%').join('　');
  }
  function at(e) {
    const r = sv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * Wd, y = (e.clientY - r.top) / r.height * Hd;
    const [A, B, C] = P, den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
    let a = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / den, b = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / den, c = 1 - a - b;
    a = Math.max(0, a); b = Math.max(0, b); c = Math.max(0, c); const t = a + b + c || 1;
    fx.p.wa = a / t; fx.p.wb = b / t; paint(); req();
  }
  let on = false;
  sv.addEventListener('pointerdown', (e) => { on = true; sv.setPointerCapture(e.pointerId); beginDraft(); at(e); });
  sv.addEventListener('pointermove', (e) => { if (on) at(e); });
  const up = () => { if (!on) return; on = false; endDraft(); commit(); };
  sv.addEventListener('pointerup', up); sv.addEventListener('pointercancel', up);
  paint(); box.append(sv, read);
  return box;
}
/* 領域: draw a polygon on the picture; the device works only inside it */
function regionRow(fx) {
  const row = h('div', 'row regRow'), n = fx.reg ? Math.floor(fx.reg.pts.length / 2) : 0;
  row.appendChild(h('span', 'note', n >= 3 ? '領域：' + n + ' 角形の' + (fx.reg.inv ? '外側' : '内側') : '領域：全体'));
  const draw_ = h('button', 'btn small', n >= 3 ? '描き直す' : '領域を描く'); draw_.type = 'button';
  draw_.onclick = () => { fx.reg = { pts: [], inv: fx.reg ? fx.reg.inv : false }; ui.regionFx = fx; setTool('region'); req(); };
  row.appendChild(draw_);
  if (n >= 3) {
    const inv = h('button', 'btn small', '外側に効かせる'); inv.type = 'button'; inv.setAttribute('aria-pressed', String(!!fx.reg.inv));
    inv.onclick = () => { fx.reg.inv = !fx.reg.inv; renderSel(); req(); commit(); };
    const del = h('button', 'btn small', '領域を消す'); del.type = 'button';
    del.onclick = () => { fx.reg = null; renderSel(); req(); commit(); };
    row.append(inv, del);
  }
  return row;
}
function finishRegion() {
  const fx = ui.regionFx;
  if (fx && fx.reg && fx.reg.pts.length < 6) fx.reg = null;
  ui.regionFx = null; setTool('move'); renderSel(); req(); commit();
}
$('regDone').onclick = finishRegion;
$('regBack').onclick = () => { const fx = ui.regionFx; if (fx && fx.reg) { fx.reg.pts.length = Math.max(0, fx.reg.pts.length - 2); req(); } };
function renderBoard() {
  const B = S.board, box = $('mTargets'); box.innerHTML = '';
  $('boardOn').setAttribute('aria-pressed', String(B.on)); $('boardOn').textContent = B.on ? '使っている' : '使う';
  $('boardOff').hidden = GL.ok;
  const T = boardTargets();
  B.t.forEach((x, j) => {
    const sel = h('select'); sel.setAttribute('aria-label', '動かす層 ' + (j + 1));
    sel.innerHTML = `<option value="-2">上から${j + 1}番目</option><option value="-1">なし</option>` + S.layers.map((_, i) => `<option value="${i}">層${i + 1}</option>`).join('');
    sel.value = String(x);
    sel.onchange = () => { B.t[j] = +sel.value; renderBoard(); req(); commit(); };
    const lab = h('label', 'inline', '甲乙丙'[j] + ' '); lab.appendChild(sel); box.appendChild(lab);
  });
  const P = E.macroPlan(B.n), D = E.macroDescribe(P);
  $('mread').textContent = '第' + B.n + '投・' + D.arche + '　' + D.layers.map((t, j) => '甲乙丙'[j] + '（' + (T[j] >= 0 ? '層' + (T[j] + 1) : 'なし') + '）' + t).join('　');
  const pt = $('mpt'); pt.style.left = B.x * 100 + '%'; pt.style.top = (1 - B.y) * 100 + '%';
  $('mPlay').setAttribute('aria-pressed', String(!!ui.mPlay)); $('mPlay').textContent = ui.mPlay ? '止める' : '回す';
  $('mRoll').setAttribute('aria-pressed', String(!!ui.mRoll));
}
function throwDie(step) {
  const B = S.board;
  ui.glide = { P: E.macroPlan(B.n), t0: performance.now() };
  B.n += step; if (!B.on) B.on = true;
  if (B.y < 0.05) B.y = 0.6;
  renderBoard(); req(); commit();
}
$('boardOn').onclick = () => { S.board.on = !S.board.on; renderBoard(); req(); commit(); };
$('mThrow').onclick = () => throwDie(1);
$('mBack').onclick = () => throwDie(-1);
{
  const pad = $('mpad'); let on = false;
  const at = (e) => {
    const r = pad.getBoundingClientRect();
    S.board.x = clamp((e.clientX - r.left) / r.width, 0, 1); S.board.y = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
    if (!S.board.on) S.board.on = true;
    renderBoard(); req();
  };
  pad.addEventListener('pointerdown', (e) => { on = true; pad.setPointerCapture(e.pointerId); at(e); });
  pad.addEventListener('pointermove', (e) => { if (on) at(e); });
  const up = () => { if (on) { on = false; commit(); } };
  pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
}
/* 回す: the point travels a Lissajous path over the board; 振り続ける
   throws the die again every few seconds while it travels */
$('mPlay').onclick = () => {
  if (ui.mPlay) { cancelAnimationFrame(ui.mPlay.raf); ui.mPlay = null; renderBoard(); commit(); return; }
  if (!S.board.on) S.board.on = true;
  ui.mPlay = { t: Math.asin(clamp((S.board.x - 0.5) / 0.45, -1, 1)) / 0.53, last: performance.now(), since: 0, raf: 0 };
  const step = (ts) => {
    const P = ui.mPlay; if (!P) return;
    const dt = Math.min(0.1, Math.max(0, (ts - P.last) / 1000)); P.last = ts; P.t += dt; P.since += dt;
    S.board.x = 0.5 + 0.45 * Math.sin(0.53 * P.t); S.board.y = 0.5 + 0.42 * Math.sin(0.37 * P.t + 1.2);
    if (ui.mRoll && P.since > 6) { P.since = 0; ui.glide = { P: E.macroPlan(S.board.n), t0: performance.now() }; S.board.n++; }
    renderBoard(); pending = false; draw();
    P.raf = requestAnimationFrame(step);
  };
  ui.mPlay.raf = requestAnimationFrame(step); renderBoard();
};
$('mRoll').onclick = () => { ui.mRoll = !ui.mRoll; renderBoard(); };
function panels() { renderSrcs(); renderLayers(); renderSel(); renderBoard(); }

const r4 = (v) => Math.round(v * 1e4) / 1e4;
/* ---------------- tools on the picture ---------------- */
const HINTS = {
  paint: '絵をなぞると、選んだ塗り方で色がぼけ、伸び、混ざり、櫛の線になり、刻まれ、かすれます。なぞった跡は残るので、あとから下のフェーダー（量・伸び・櫛の目・乱れ・太さ）で、描いた筆跡ぜんぶが一緒に変わります。',
  move: '選んだ層を指でドラッグして動かします。二本指でつまむと大きさと向きが変わります。',
  drag: '選んだ層の上をなぞって画素を引きずります。ねじる・つまむ・ふくらますは、押さえている間ずっと効きます。',
  scissors: '切りたい切れ端の上を横切るように線を引くと、その線で二つに切れて少し離れます。いちばん上にある切れ端が切れます。切ったあとは「動かす」で別々に動かせます。',
  region: '絵をタップして角を置きます。三つ以上置くと、その多角形の中だけにエフェクトが効きます。最初の点をもう一度タップするか「描き終える」で終わります。',
};
function setTool(t) {
  if (ui.tool === 'region' && t !== 'region' && ui.regionFx) { const fx = ui.regionFx; ui.regionFx = null; if (fx.reg && fx.reg.pts.length < 6) fx.reg = null; renderSel(); commit(); }
  ui.tool = t;
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  $('modes').hidden = t !== 'drag';
  $('brush').hidden = t !== 'drag' && t !== 'paint';
  $('paintModes').hidden = t !== 'paint';
  $('paintTo').hidden = t !== 'paint' && t !== 'drag';
  $('cutModes').hidden = t !== 'scissors';
  ui.cutLine = null;
  $('regionBar').hidden = t !== 'region';
  $('toolHint').textContent = HINTS[t];
  stage.classList.toggle('dragTool', t === 'drag' || t === 'paint'); stage.classList.toggle('moveTool', t === 'move'); stage.classList.toggle('regionTool', t === 'region' || t === 'scissors');
  if (t !== 'drag' && t !== 'paint') $('ring').hidden = true;
  renderFullFx();
  drawOverlay();
}
document.querySelectorAll('[data-tool]').forEach((b) => { b.onclick = () => setTool(b.dataset.tool); });
ui.cutMode = 'straight'; ui.pmode = 'smear'; ui.paintTo = 'all';
document.querySelectorAll('[data-pto]').forEach((b) => {
  b.onclick = () => { ui.paintTo = b.dataset.pto; document.querySelectorAll('[data-pto]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); renderFullFx(); };
});
document.querySelectorAll('[data-pmode]').forEach((b) => {
  b.onclick = () => { ui.pmode = b.dataset.pmode; document.querySelectorAll('[data-pmode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
});
/* 大きく見る: the picture fills the screen; the tools, and the 筆 faders of
   the chosen layer, sit in a bar under it */
ui.paintP = { amt: 1, len: 1, teeth: 0.4, jit: 0.25, width: 1 };
function renderFullFx() {
  const box = $('fullFx'); if (!box) return;
  box.innerHTML = '';
  if (!document.body.classList.contains('full')) return;
  const L = selL();
  const ft = ui.tool === 'drag' ? 'drag' : 'paint', toAll = ui.paintTo === 'all';
  if (!L && !toAll) return;
  const fx = toAll ? (ft === 'paint' ? finishFx() : finishDragFx()) : [...L.fx].reverse().find((f) => f.t === ft);
  // before the first stroke the faders hold the values the first 筆 will take,
  // so the bar never changes height under the finger
  const P = fx ? fx.p : ft === 'paint' ? ui.paintP : null;
  const mix = h('div', 'mixer');
  mix.append(
    fader('大きさ', { min: 0.01, max: 0.35, def: 0.08, log: 1 }, () => ui.brush.r, (v) => { ui.brush.r = v; }, true),
    fader('強さ', { min: 0.05, max: 1, def: 0.85 }, () => ui.brush.k, (v) => { ui.brush.k = v; }, true),
  );
  mix.appendChild(h('span', 'msep'));
  if (P) for (const q of E.FX[ft].params) mix.appendChild(fader(q[1], spec(q), () => P[q[0]], (v) => { P[q[0]] = v; }, true));
  const info = h('div', 'mixInfo');
  info.appendChild(h('span', 'note', (toAll ? '絵全体' : layerLabel(S.sel)) + ' の' + E.FX[ft].name + '：' + (fx ? fx.strokes.length : 0) + ' 筆'));
  const back = h('button', 'btn small', '一筆戻す'); back.type = 'button'; back.disabled = !fx || !fx.strokes.length;
  back.onclick = () => { fx.strokes.pop(); fx.__reset = (fx.__reset || 0) + 1; fx.__v++; renderFullFx(); renderSel(); req(); commit(); };
  const und = h('button', 'btn small', '戻す'); und.type = 'button'; und.disabled = hist.length < 2; und.onclick = () => { undo(); renderFullFx(); };
  info.append(back, und);
  box.append(mix, info);
}
function setFull(on) {
  document.body.classList.toggle('full', on);
  $('fullBtn').textContent = on ? '閉じる' : '大きく見る';
  $('fullBtn').setAttribute('aria-pressed', String(on));
  if (on && ui.tool === 'move') setTool('paint'); else renderFullFx();
  requestAnimationFrame(() => { fitPreview(); req(); });
}
$('fullBtn').onclick = () => setFull(!document.body.classList.contains('full'));
new ResizeObserver(() => { document.documentElement.style.setProperty('--barH', $('tools').getBoundingClientRect().height + 'px'); }).observe($('tools'));
document.querySelectorAll('[data-cut]').forEach((b) => {
  b.onclick = () => { ui.cutMode = b.dataset.cut; document.querySelectorAll('[data-cut]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
});
/* the topmost layer with something drawn at canvas fraction (fx, fy) */
function pickAt(fx, fy) {
  const px = clamp(Math.floor(fx * W), 0, W - 1), py = clamp(Math.floor(fy * H), 0, H - 1);
  for (let i = S.layers.length - 1; i >= 0; i--) {
    const L = S.layers[i]; if (!L.vis) continue;
    const out = E.layerOut(L, W, H); if (!out) continue;
    if (out.getContext('2d').getImageData(px, py, 1, 1).data[3] > 24) return i;
  }
  return -1;
}
/* scissors: split layer L along the line a→b (canvas fractions); the two
   halves are clipped by complementary regions of the same cut, so a torn
   edge on one matches the other */
const stripLayer = (L) => JSON.parse(JSON.stringify(L, (k, v) => (k.startsWith('__') ? undefined : v)));
function cutLayer(li, a, b, torn) {
  const L = S.layers[li], s = E.sources[L.src];
  if (!s) return false;
  const [, , cw, ch] = E.cropRect(L, s), f = L.scale * Math.min(S.doc[0] / s.w, S.doc[1] / s.h), dw = cw * f, dh = ch * f;
  const r = -L.rot * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  const toPx = (p) => { const X = (p[0] - L.pos[0]) * S.doc[0], Y = (p[1] - L.pos[1]) * S.doc[1]; return [X * c - Y * sn + dw / 2, X * sn + Y * c + dh / 2]; };
  const P0 = toPx(a), P1 = toPx(b);
  let dx = P1[0] - P0[0], dy = P1[1] - P0[1]; const len = Math.hypot(dx, dy);
  if (len < 3) return false;
  dx /= len; dy /= len;
  const nx = -dy, ny = dx, C4 = [[0, 0], [dw, 0], [dw, dh], [0, dh]];
  const ns = C4.map((q) => (q[0] - P0[0]) * nx + (q[1] - P0[1]) * ny), ts = C4.map((q) => (q[0] - P0[0]) * dx + (q[1] - P0[1]) * dy);
  if (Math.min(...ns) >= 0 || Math.max(...ns) <= 0) return false;
  const span = dw + dh, t0 = Math.min(...ts) - 0.2 * span, t1 = Math.max(...ts) + 0.2 * span;
  const seed = S.layers.length * 7 + li, amp = Math.min(dw, dh) * 0.022;
  // a torn edge: a slow wander, a medium waver and a fine fray, all uneven
  const steps = torn ? Math.max(24, Math.round((t1 - t0) / Math.max(1.5, Math.min(dw, dh) * 0.006))) : 1;
  const noise1 = (x, sd) => { const i = Math.floor(x), f = x - i, u = (1 - Math.cos(f * Math.PI)) / 2; return (E.hash(i, sd) * (1 - u) + E.hash(i + 1, sd) * u) * 2 - 1; };
  const scale = Math.min(dw, dh), chain = [];
  for (let k = 0; k <= steps; k++) {
    const t = t0 + (t1 - t0) * k / steps;
    let o = 0;
    if (torn && k > 0 && k < steps) {
      const q = (t - t0) / scale;
      o = amp * (1.3 * noise1(q * 2.2, seed) + 0.55 * noise1(q * 9, seed + 1) + 0.25 * noise1(q * 31, seed + 2) * (0.4 + Math.abs(noise1(q * 4, seed + 3))));
    }
    chain.push([P0[0] + dx * t + nx * o, P0[1] + dy * t + ny * o]);
  }
  const far = 4 * span;
  const side = (sg) => { const q = chain.map((p) => p.slice()); for (let k = chain.length - 1; k >= 0; k--) q.push([chain[k][0] + nx * far * sg, chain[k][1] + ny * far * sg]); return q.flatMap((p) => [p[0] / dw, p[1] / dh]); };
  const L2 = stripLayer(L); L2.fx.forEach((x) => { x.__v = 0; });
  L.clips = (L.clips || []).concat([side(1)]); L2.clips = (L2.clips || []).concat([side(-1)]);
  // part them a little along the cut's normal, in canvas space
  const rr = L.rot * Math.PI / 180, cx = nx * Math.cos(rr) - ny * Math.sin(rr), cy = nx * Math.sin(rr) + ny * Math.cos(rr), gap = 0.007 * Math.max(S.doc[0], S.doc[1]);
  L.pos = [L.pos[0] + cx * gap / S.doc[0], L.pos[1] + cy * gap / S.doc[1]];
  L2.pos = [L2.pos[0] - cx * gap / S.doc[0], L2.pos[1] - cy * gap / S.doc[1]];
  S.layers.splice(li + 1, 0, L2); S.sel = li + 1;
  return true;
}
document.querySelectorAll('[data-mode]').forEach((b) => {
  b.onclick = () => { ui.mode = b.dataset.mode; document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
});

const pts = new Map();
let gest = null, stroke = null, strokeFx = null, timer = 0, cursor = null;
const docPt = (e) => {
  const r = cv.getBoundingClientRect(), Lr = Math.max(S.doc[0], S.doc[1]);
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  return { fx, fy, u: fx * S.doc[0] / Lr, v: fy * S.doc[1] / Lr };
};
function ringAt(e) {
  if (ui.tool !== 'drag' && ui.tool !== 'paint') return;
  const r = cv.getBoundingClientRect(), sr = stage.getBoundingClientRect(), Lr = Math.max(S.doc[0], S.doc[1]);
  const d = 2 * ui.brush.r * Lr * r.width / S.doc[0], ring = $('ring');
  ring.hidden = false; ring.style.width = ring.style.height = d + 'px';
  ring.style.left = (e.clientX - sr.left) + 'px'; ring.style.top = (e.clientY - sr.top) + 'px';
}
function gestureState() {
  const a = [...pts.values()];
  if (a.length === 1) return { cx: a[0].x, cy: a[0].y, d: 1, ang: 0 };
  const [p, q] = a;
  return { cx: (p.x + q.x) / 2, cy: (p.y + q.y) / 2, d: Math.hypot(q.x - p.x, q.y - p.y) || 1, ang: Math.atan2(q.y - p.y, q.x - p.x) };
}
function startMove() {
  const L = selL(); if (!L) return;
  gest = { L, g0: gestureState(), pos: L.pos.slice(), rot: L.rot, scale: L.scale };
}
cv.addEventListener('pointerdown', (e) => {
  if (!S.layers.length) return;
  if (ui.tool === 'scissors') {
    cv.setPointerCapture(e.pointerId);
    const p = docPt(e); ui.cutLine = [[p.fx, p.fy], [p.fx, p.fy]]; ui.cutId = e.pointerId; drawOverlay(); return;
  }
  if (ui.tool === 'region') {
    const fx = ui.regionFx; if (!fx) return;
    const p = docPt(e), P = fx.reg.pts, r = cv.getBoundingClientRect();
    if (P.length >= 6 && Math.hypot((p.fx - P[0]) * r.width, (p.fy - P[1]) * r.height) < 14) { finishRegion(); return; }
    P.push(clamp(p.fx, 0, 1), clamp(p.fy, 0, 1)); req(); return;
  }
  cv.setPointerCapture(e.pointerId);
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ui.tool === 'move' && pts.size === 1) {
    const r = cv.getBoundingClientRect(), hit = pickAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    if (hit >= 0 && (hit !== S.sel || ui.topSel)) { S.sel = hit; ui.topSel = false; renderLayers(); renderSel(); }
  }
  const L = selL();
  if (ui.tool === 'move') { if (L && pts.size <= 2) startMove(); return; }
  if (pts.size > 1) return;
  if (!L && ui.paintTo !== 'all') return;
  // drag / paint tool: add to the last 引きずり or 筆 of this layer, adding one if needed;
  // the brush paints the whole picture unless 選んだ層 is chosen
  const ft = ui.tool === 'paint' ? 'paint' : 'drag';
  strokeFx = ui.paintTo === 'all' ? (ft === 'paint' ? finishFx() : finishDragFx()) : [...L.fx].reverse().find((f) => f.t === ft);
  if (ui.paintTo === 'all' && !strokeFx.strokes.length) setTimeout(() => { renderFullFx(); renderLayers(); }, 0);
  // a layer's own 筆 or 引きずり goes at the head of its chain, so the devices
  // already on the layer work on what is painted
  if (!strokeFx) { strokeFx = E.newFx(ft, E.sources.length); if (ft === 'paint') Object.assign(strokeFx.p, ui.paintP); L.fx.unshift(strokeFx); renderSel(); renderLayers(); renderFullFx(); msg(layerLabel(S.sel) + 'の先頭に' + E.FX[ft].name + 'を足しました。この層の装置は、描いた跡にも効きます。'); }
  const p = docPt(e), m = ft === 'paint' ? ui.pmode : ui.mode;
  // points are kept at the precision the state text carries, so finishing a
  // stroke never forces every stroke to be painted again
  stroke = { m, r: r4(ui.brush.r), k: Math.round(ui.brush.k * 100) / 100, pts: [r4(p.u), r4(p.v)] };
  strokeFx.strokes.push(stroke); strokeFx.__v++;
  cursor = [p.u, p.v];
  // twisting, and blurring or mixing in place, keep working while held still
  if (ft === 'drag' ? m !== 'push' : m === 'blur' || m === 'mix') timer = setInterval(() => { if (stroke) { stroke.pts.push(r4(cursor[0]), r4(cursor[1])); strokeFx.__v++; req(); } }, 40);
  // if a full drawing has been slow, draw coarsely while the finger is down
  if (ui.lastMs > 110) { ui.strokeDraft = true; beginDraft(); }
  ringAt(e); req();
});
cv.addEventListener('pointermove', (e) => {
  if (ui.tool === 'scissors') { if (ui.cutLine && e.pointerId === ui.cutId) { const p = docPt(e); ui.cutLine[1] = [p.fx, p.fy]; drawOverlay(); } return; }
  ringAt(e);
  if (!pts.has(e.pointerId)) return;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ui.tool === 'move' && gest) {
    const g = gestureState(), r = cv.getBoundingClientRect(), L = gest.L;
    const k = g.d / gest.g0.d, da = (g.ang - gest.g0.ang) * 180 / Math.PI;
    L.pos = [gest.pos[0] + (g.cx - gest.g0.cx) / r.width, gest.pos[1] + (g.cy - gest.g0.cy) / r.height];
    L.rot = gest.rot + da; L.scale = clamp(gest.scale * k, 0.02, 20);
    const t = (L.rot - gest.rot) * Math.PI / 180, ks = L.scale / gest.scale, a = ks * Math.cos(t), b = ks * Math.sin(t);
    const p0x = gest.pos[0] * W, p0y = gest.pos[1] * H, p1x = L.pos[0] * W, p1y = L.pos[1] * H;
    ghost = { layer: L, m: [a, b, -b, a, p1x - (a * p0x - b * p0y), p1y - (b * p0x + a * p0y)] };
    req(); return;
  }
  if (stroke && (stroke.m === 'push' || strokeFx.t === 'paint')) {
    const p = docPt(e), n = stroke.pts.length;
    cursor = [p.u, p.v];
    if (Math.hypot(p.u - stroke.pts[n - 2], p.v - stroke.pts[n - 1]) * 256 < 0.5) return;
    stroke.pts.push(r4(p.u), r4(p.v)); strokeFx.__v++; req();
  } else if (stroke) { const p = docPt(e); cursor = [p.u, p.v]; }
});
function endPointer(e) {
  if (ui.tool === 'scissors') {
    if (!ui.cutLine || e.pointerId !== ui.cutId) return;
    const [a, b] = ui.cutLine; ui.cutLine = null; drawOverlay();
    const r = cv.getBoundingClientRect();
    if (Math.hypot((b[0] - a[0]) * r.width, (b[1] - a[1]) * r.height) < 10) { const hit = pickAt(a[0], a[1]); if (hit >= 0) { S.sel = hit; panels(); } return; }
    // the topmost layer the stroke passes over
    let li = -1;
    for (let k = 0; k <= 20; k++) { const t = k / 20, hit = pickAt(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); if (hit > li) li = hit; }
    if (li < 0) { msg('切れ端の上を横切るように引いてください。'); return; }
    if (cutLayer(li, a, b, ui.cutMode === 'torn')) { panels(); req(); commit(); msg(layerLabel(li) + 'を二つに切りました。'); }
    else msg('線が切れ端を横切っていません。');
    return;
  }
  pts.delete(e.pointerId);
  if (ui.tool === 'move' && gest) {
    if (pts.size === 1) { startMove(); return; }
    if (pts.size === 0) { gest = null; ghost = null; req(); renderSel(); commit(); }
    return;
  }
  if (stroke) {
    clearInterval(timer); timer = 0;
    if (ui.strokeDraft) { ui.strokeDraft = false; endDraft(); }
    if (stroke.pts.length < 4 && (stroke.m === 'push' || (strokeFx.t === 'paint' && stroke.m !== 'blur' && stroke.m !== 'mix'))) { strokeFx.strokes.pop(); strokeFx.__reset = (strokeFx.__reset || 0) + 1; }
    stroke = null; renderSel(); renderFullFx(); commit(); req();
  }
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('pointerleave', () => { if (!stroke) $('ring').hidden = true; });

/* ---------------- history and state text ---------------- */
const hist = [];
function stateText() {
  const o = E.serialize(S); o.aspect = ui.aspect;
  if (S.top.fx.length) { const sh = Object.assign(shellOf(null), { fx: S.top.fx }); E.quantize({ layers: [sh] }); o.top = E.serialize({ doc: S.doc, bg: S.bg, layers: [sh] }).layers[0].fx; }
  const B = S.board; o.board = { on: B.on ? 1 : 0, n: B.n, x: Math.round(B.x * 1000) / 1000, y: Math.round(B.y * 1000) / 1000, t: B.t };
  const L = o.layers; delete o.layers;
  return JSON.stringify(o).slice(0, -1) + ',"layers":[\n' + L.map((l) => JSON.stringify(l)).join(',\n') + ']}';
}
function commit() {
  E.quantize(S);
  const s = stateText();
  if (hist[hist.length - 1] !== s) { hist.push(s); if (hist.length > 60) hist.shift(); }
  $('undo').disabled = hist.length < 2;
  $('stateText').value = s;
}
function load(o) {
  const d = E.deserialize(o);
  S.doc = d.doc; S.bg = d.bg; S.layers = d.layers; S.sel = clamp(S.sel, -1, S.layers.length - 1);
  if (S.sel < 0 && S.layers.length) S.sel = S.layers.length - 1;
  if (typeof o.aspect === 'string' && ASPECTS.some((a) => a[0] === o.aspect)) ui.aspect = o.aspect;
  const b = o.board, num = (v, d, a, z) => (typeof v === 'number' && isFinite(v) ? clamp(v, a, z) : d);
  S.board = b && typeof b === 'object'
    ? { on: !!b.on, n: num(b.n, 1, -99999, 99999) | 0, x: num(b.x, 0.5, 0, 1), y: num(b.y, 0, 0, 1), t: Array.isArray(b.t) && b.t.length === 3 ? b.t.map((v) => num(v, -2, -2, 999) | 0) : [-2, -2, -2] }
    : { on: false, n: 1, x: 0.5, y: 0, t: [-2, -2, -2] };
  ui.glide = null;
  ui.comp = null; ui.topC = null;
  let topList = Array.isArray(o.top) ? o.top : [o.finish, o.finishDrag].filter(Array.isArray); // older texts kept 筆 and 引きずり apart
  try { S.top = { fx: topList.length ? E.deserialize({ tsugime: 1, layers: [{ src: 0, fx: topList }] }).layers[0].fx : [] }; } catch (_) { S.top = { fx: [] }; }
  ui.long = Math.max(S.doc[0], S.doc[1]);
  $('aspect').value = ui.aspect; $('long').value = [1600, 2400, 3200].includes(ui.long) ? ui.long : 1600; $('bg').value = S.bg;
  fitPreview(); panels(); req();
  const miss = S.layers.filter((L) => !E.sources[L.src]).length;
  return miss;
}
function undo() {
  if (hist.length < 2) return;
  hist.pop();
  load(JSON.parse(hist[hist.length - 1]));
  $('undo').disabled = hist.length < 2; $('stateText').value = hist[hist.length - 1];
}
$('undo').onclick = undo;
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); undo(); }
});
$('copyState').onclick = async () => {
  const t = $('stateText').value;
  try { await navigator.clipboard.writeText(t); msg('状態をコピーしました。'); }
  catch (_) { $('stateText').select(); try { document.execCommand('copy'); msg('状態をコピーしました。'); } catch (__) { msg('コピーできませんでした。欄の文字を選んでコピーしてください。'); } }
};
$('applyState').onclick = () => {
  let o;
  try { o = JSON.parse($('stateText').value); } catch (_) { msg('読めませんでした。状態の文字列をそのまま貼ってください。'); return; }
  try {
    const miss = load(o); commit();
    msg(miss ? '読み込みました。ただし ' + miss + ' つの層の写真がまだ入っていません（写真は入れた順の番号で指します）。' : '読み込みました。');
  } catch (err) { msg(err.message); }
};

/* ---------------- A / B ---------------- */
$('memA').onclick = () => {
  if (!S.layers.length) return;
  ui.A = E.mk(W, H); ui.A.getContext('2d').drawImage(boardOn() ? GL.canvas : cv, 0, 0, W, H);
  $('showA').disabled = false; msg('今の絵を A として覚えました。');
};
$('showA').onclick = () => {
  ui.showA = !ui.showA; $('showA').setAttribute('aria-pressed', String(ui.showA)); $('abBadge').hidden = !ui.showA; req();
};

/* ---------------- full-size render, export, back to material ---------------- */
function renderFull() {
  const [w, hh] = S.doc, c = E.mk(w, hh);
  const g = c.getContext('2d');
  if (S.board.on && GL.ok) { g.drawImage(GL.composite(boardItems(w, hh, false), S.bg, w, hh), 0, 0, w, hh); req(); }
  else E.render(S, g, w, hh, null, false);
  if (finishOn()) {
    let out = E.premul(g.getImageData(0, 0, w, hh).data);
    for (const fx of S.top.fx) { if (!topActive(fx)) continue; const keep = fx.__P; out = E.runFx(fx, out, w, hh, { doc: S.doc }); if (fx.__P) fx.__P = keep; }
    const id = g.createImageData(w, hh), d = id.data;
    for (let i = 0; i < out.length; i += 4) { const a = out[i + 3]; if (!a) continue; const q = 255 / a; d[i] = out[i] * q; d[i + 1] = out[i + 1] * q; d[i + 2] = out[i + 2] * q; d[i + 3] = a; }
    g.putImageData(id, 0, 0);
  }
  return c;
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
let exportN = 0;
$('export').onclick = async () => {
  if (!S.layers.length) { msg('まだ層がありません。'); return; }
  msg('元の大きさで描いています…'); await nextFrame();
  const c = renderFull();
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const name = 'tsugime-' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '') + '-' + (++exportN) + '.png';
  if (!window.claude) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); msg(S.doc.join('×') + ' で書き出しました。'); return; }
  let dl = null;
  try { dl = await window.claude.use('downloads'); } catch (_) { dl = null; }
  if (dl) {
    try { await dl.save({ filename: name, data: blob }); msg(S.doc.join('×') + ' で保存しました。'); return; }
    catch (err) { if (err && err.code === 'declined') { msg('保存を取りやめました。'); return; } }
  }
  showSheet(blob);
};
function showSheet(blob) {
  const img = $('sheetImg'); if (img.src) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(blob); $('sheet').hidden = false; msg('');
}
$('sheetClose').onclick = () => { $('sheet').hidden = true; };
$('toSrc').onclick = async () => {
  if (!S.layers.length) { msg('まだ層がありません。'); return; }
  msg('元の大きさで描いています…'); await nextFrame();
  const c = renderFull();
  const si = E.addSource(c, '書き出し' + (E.sources.length + 1));
  const L = E.newLayer(si, true); S.layers.push(L); S.sel = S.layers.length - 1;
  panels(); req(); commit(); msg('今の絵を写真' + (si + 1) + ' として入れ、いちばん上の層にしました。下の層を消すか隠すと、これだけを素材に続けられます。');
};

/* ---------------- start ---------------- */
setTool('move'); fitPreview(); panels(); commit(); req();
window.__tsugime = { S, ui, E, load, commit, panels, req, renderNow: () => { pending = false; draw(); }, addSourceAsLayer, stateText, renderFull, setTool, size: () => [W, H] };
}
