(() => {
const $ = (id) => document.getElementById(id);
const cv = $('cv'), ctx = cv.getContext('2d');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) { const v = attrs[k]; if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const N = ShikakeNumbers(), DV = ShikakeDevices(N);
const S = { dev: DV.LIST[0].id, p: {}, renders: 0 };
for (const d of DV.LIST) { S.p[d.id] = {}; for (const f of d.faders) S.p[d.id][f.id] = f.d; for (const c of d.choices) S.p[d.id][c.id] = c.d; }
const dev = () => DV.LIST.find((d) => d.id === S.dev);

// ---------- materials ----------
const slots = [null, null, null]; // { el, w, h, video }
const files = [0, 1, 2].map((i) => $('file' + i)), slotUI = [], URLS = [null, null, null], LET = ['A', 'B', 'C'];
function buildSlots() {
  for (let i = 0; i < 3; i++) {
    const drop = h('button', { class: 'drop', type: 'button', 'aria-label': `${LET[i]} に写真か動画を入れる`, onclick: () => files[i].click() }, h('span', { class: 'ltr' }, LET[i]), h('span', { class: 'ph' }, '入れる'));
    const nm = h('span', {}, '空き'), x = h('button', { class: 'x', type: 'button', hidden: true, onclick: () => clearSlot(i) }, '外す');
    $('slots').append(h('div', { class: 'slot' }, drop, h('div', { class: 'meta' }, nm, x)));
    slotUI.push({ drop, nm, x });
    files[i].addEventListener('change', () => { const f = files[i].files[0]; if (f) loadFile(i, f); files[i].value = ''; });
    dropZone(drop, (fl) => loadFile(i, fl[0]));
  }
}
function dropZone(el, onFiles) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('on'); });
  el.addEventListener('dragleave', () => el.classList.remove('on'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('on'); const fl = [...(e.dataTransfer?.files || [])].filter((f) => /^(image|video)\//.test(f.type) || /\.(mp4|mov|m4v|webm|jpe?g|png|gif|webp|heic|avif)$/i.test(f.name)); if (fl.length) onFiles(fl); });
}
function loadFile(i, file) {
  const isVid = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name), url = URL.createObjectURL(file);
  const fail = () => { URL.revokeObjectURL(url); note(`「${file.name}」を開けませんでした。`); };
  if (isVid) { const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
    v.addEventListener('loadeddata', () => { v.pause(); place(i, { el: v, w: v.videoWidth, h: v.videoHeight, video: true }, url, file.name, v); }, { once: true });
    v.addEventListener('error', fail, { once: true }); v.src = url; v.play().then(() => v.pause()).catch(() => {}); }
  else { const img = new Image(); img.onload = () => place(i, { el: img, w: img.naturalWidth, h: img.naturalHeight }, url, file.name, img.cloneNode()); img.onerror = fail; img.src = url; }
}
function place(i, s, url, name, thumb) {
  if (URLS[i]) URL.revokeObjectURL(URLS[i]); URLS[i] = url; slots[i] = s;
  const u = slotUI[i]; u.drop.querySelectorAll('img,video,canvas').forEach((n) => n.remove()); u.drop.querySelector('.ph').hidden = true;
  if (thumb) u.drop.append(thumb); u.drop.classList.add('full'); u.nm.textContent = name; u.nm.title = name; u.x.hidden = false;
  refresh(); layersDirty = true; schedule();
}
function clearSlot(i) {
  slots[i] = null; if (URLS[i]) { URL.revokeObjectURL(URLS[i]); URLS[i] = null; }
  const u = slotUI[i]; u.drop.querySelectorAll('img,video,canvas').forEach((n) => n.remove()); u.drop.querySelector('.ph').hidden = false; u.drop.classList.remove('full'); u.nm.textContent = '空き'; u.x.hidden = true;
  refresh(); layersDirty = true; schedule();
}
function refresh() { const any = slots.some(Boolean); $('empty').hidden = any; $('stage').classList.toggle('loaded', any); }
document.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => files[+b.dataset.pick].click()));
dropZone($('stage'), (fl) => { let k = 0; for (const f of fl) { while (k < 3 && slots[k]) k++; if (k >= 3) break; loadFile(k, f); k++; } });
// put the current result back in as a source, so devices can be chained by hand
document.querySelectorAll('[data-bounce]').forEach((b) => b.addEventListener('click', () => {
  if (!slots.some(Boolean)) return;
  const i = +b.dataset.bounce, c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; c.getContext('2d').drawImage(cv, 0, 0);
  const t = document.createElement('canvas'); t.width = 160; t.height = Math.round(160 * cv.height / cv.width); t.getContext('2d').drawImage(cv, 0, 0, t.width, t.height);
  place(i, { el: c, w: c.width, h: c.height }, null, `${dev().k}の結果`, t);
  note(`いまの結果を ${LET[i]} に入れました。別の装置に通すと、装置をつなげられます。`);
}));

// ---------- layers: every source fitted to the sheet, plus its light at half size ----------
let L = null, layersDirty = true;
function sheetSize() { const s = slots.find(Boolean); const a = s ? clamp(s.w / s.h, .45, 2.4) : 4 / 3, long = 1200; return a >= 1 ? [long, Math.round(long / a)] : [Math.round(long * a), long]; }
function fit(s, W, H) {
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  if (!s) { g.fillStyle = '#8a8c88'; g.fillRect(0, 0, W, H); return c; }
  const sa = s.w / s.h, ca = W / H; let sw = s.w, sh = s.h, sx = 0, sy = 0;
  if (sa > ca) { sw = s.h * ca; sx = (s.w - sw) / 2; } else { sh = s.w / ca; sy = (s.h - sh) / 2; }
  g.drawImage(s.el, sx, sy, sw, sh, 0, 0, W, H); return c;
}
function buildLayers() {
  const [W, H] = sheetSize(), first = slots.find(Boolean);
  const lw = Math.round(W / 2), lh = Math.round(H / 2);
  const out = { W, H, lw, lh, lum: {} };
  const t = document.createElement('canvas'); t.width = lw; t.height = lh; const tg = t.getContext('2d', { willReadFrequently: true });
  ['A', 'B', 'C'].forEach((k, i) => {
    out[k] = fit(slots[i] || first, W, H);
    tg.drawImage(out[k], 0, 0, lw, lh); const d = tg.getImageData(0, 0, lw, lh).data, a = new Float32Array(lw * lh);
    for (let j = 0; j < a.length; j++) a[j] = (.2126 * d[j * 4] + .7152 * d[j * 4 + 1] + .0722 * d[j * 4 + 2]) / 255;
    out.lum[k] = a;
  });
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  document.documentElement.style.setProperty('--asp', (W / H).toFixed(4));
  L = out; layersDirty = false;
}

// ---------- render: only when something changed ----------
let pending = false;
function schedule() { if (pending) return; pending = true; requestAnimationFrame(render); }
function render() {
  pending = false;
  if (!slots.some(Boolean)) { $('readout').textContent = ''; return; }
  if (layersDirty || !L) buildLayers();
  const info = [];
  try { dev().render(ctx, L, S.p[S.dev], info); } catch (e) { console.error(e); info.push('この設定では描けませんでした：' + e.message); }
  S.renders++;
  const ro = $('readout'); ro.textContent = ''; for (const line of info) ro.append(h('div', {}, line));
}
let noteT = 0;
function note(t) { const ro = $('readout'); const n = h('div', {}, t); ro.prepend(n); clearTimeout(noteT); noteT = setTimeout(() => n.remove(), 6000); }

// ---------- tabs and the device card ----------
function buildTabs() {
  const box = $('tabs'); box.textContent = '';
  DV.LIST.forEach((d, i) => box.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(d.id === S.dev), onclick: () => { S.dev = d.id; buildTabs(); buildCard(); schedule(); } }, h('i', {}, String(i + 1)), d.k)));
}
const sweeps = new Map(); // fader id -> true
function fader(f) {
  const P = S.p[S.dev], span = f.max - f.min;
  const out = h('output', {}), cap = h('i'), slot = h('div', { class: 'slot2', role: 'slider', tabindex: 0, 'aria-label': f.n, 'aria-valuemin': f.min, 'aria-valuemax': f.max });
  slot.append(cap);
  const show = () => { const v = P[f.id]; out.textContent = f.fmt ? f.fmt(v) : String(v); slot.style.setProperty('--v', ((v - f.min) / span).toFixed(4)); slot.setAttribute('aria-valuenow', v); };
  const set = (v) => { v = clamp(Math.round((v - f.min) / f.step) * f.step + f.min, f.min, f.max); if (v === P[f.id]) return; P[f.id] = v; show(); schedule(); };
  const fromY = (e) => { const r = slot.getBoundingClientRect(); return f.min + (1 - clamp((e.clientY - r.top - 6) / (r.height - 12), 0, 1)) * span; };
  let drag = null;
  slot.addEventListener('pointerdown', (e) => { e.preventDefault(); slot.setPointerCapture(e.pointerId); drag = true; set(fromY(e)); });
  slot.addEventListener('pointermove', (e) => { if (drag) set(fromY(e)); });
  slot.addEventListener('pointerup', () => { drag = null; }); slot.addEventListener('pointercancel', () => { drag = null; });
  slot.addEventListener('dblclick', () => set(f.d));
  slot.addEventListener('wheel', (e) => { e.preventDefault(); set(P[f.id] - Math.sign(e.deltaY) * f.step * (e.shiftKey ? 10 : 1)); }, { passive: false });
  slot.addEventListener('keydown', (e) => { const k = e.shiftKey ? 10 : 1; if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { set(P[f.id] + f.step * k); e.preventDefault(); } if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { set(P[f.id] - f.step * k); e.preventDefault(); } });
  const key = S.dev + ':' + f.id;
  const sw = h('button', { class: 'sweep', type: 'button', 'aria-pressed': String(sweeps.has(key)), title: '一目盛りずつ進み続ける', onclick: () => { if (sweeps.has(key)) sweeps.delete(key); else sweeps.set(key, f); sw.setAttribute('aria-pressed', String(sweeps.has(key))); } }, '走');
  show(); slot._set = set; slot._show = show;
  return h('div', { class: 'fd', 'data-f': f.id }, out, slot, h('label', {}, f.n), sw);
}
function buildCard() {
  const d = dev(), el = $('card'), P = S.p[d.id]; el.textContent = '';
  el.append(h('h2', {}, d.k), h('p', { class: 'from' }, h('b', {}, '出どころ'), d.from), h('p', { class: 'rule' }, h('b', {}, '制約'), d.rule));
  el.append(h('div', { class: 'faders' }, d.faders.map(fader)));
  if (d.choices.length) el.append(h('div', { class: 'choices' }, d.choices.map((c) => {
    const w = h('div', { class: 'seg', role: 'group', 'aria-label': c.n });
    const sync = () => w.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === P[c.id])));
    for (const [v, t] of c.opts) w.append(h('button', { type: 'button', 'data-v': v, onclick: () => { P[c.id] = v; sync(); schedule(); } }, t));
    sync(); return h('div', { class: 'ch' }, h('span', {}, c.n), w);
  })));
  el.append(h('div', { class: 'acts' },
    h('button', { class: 'btn', type: 'button', onclick: () => { for (const f of d.faders) P[f.id] = f.d; for (const c of d.choices) P[c.id] = c.d; buildCard(); schedule(); } }, '初期値に戻す'),
    h('button', { class: 'btn', type: 'button', onclick: savePng }, '静止画を保存')));
}
// sweeping faders step on their own, one notch at a time
setInterval(() => {
  if (!sweeps.size) return;
  let any = false;
  for (const [key, f] of sweeps) {
    const [devId] = key.split(':'); if (devId !== S.dev) continue;
    const P = S.p[devId], inc = Math.max(f.step, Math.round((f.max - f.min) / 160 / f.step) * f.step);
    P[f.id] = P[f.id] + inc > f.max ? f.min : P[f.id] + inc; any = true;
    const el = document.querySelector(`.fd[data-f="${f.id}"] .slot2`); if (el && el._show) el._show();
  }
  if (any) schedule();
}, 140);

// ---------- saving ----------
const inViewer = !!(window.claude && typeof window.claude.use === 'function');
const DLP = inViewer ? window.claude.use('downloads').catch(() => null) : null;
function stamp() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }
async function deliver(name, blob) {
  if (inViewer) { const dl = await DLP; if (!dl) { note('この表示ではファイルを保存できません。'); return; }
    try { await dl.save({ filename: name, data: blob }); note(`「${name}」を保存しました。`); } catch (e) { const c = e && e.code; note(c === 'declined' ? '保存をやめました。' : 'この表示ではファイルを保存できません。'); } return; }
  const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  note(`「${name}」を書き出しました。`);
}
function savePng() { if (!slots.some(Boolean)) return; cv.toBlob((b) => b && deliver(`shikake-${dev().id}-${stamp()}.png`, b), 'image/png'); }

buildSlots(); buildTabs(); buildCard(); refresh();
window.__shikake = { S, N, DV, render, schedule, get L() { return L; }, get renders() { return S.renders; }, setDev: (id) => { S.dev = id; buildTabs(); buildCard(); schedule(); }, set: (k, v) => { S.p[S.dev][k] = v; buildCard(); schedule(); } };
})();
