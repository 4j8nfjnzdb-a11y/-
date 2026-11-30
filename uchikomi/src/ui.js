(() => {
const $ = (id) => document.getElementById(id);
const cv = $('cv');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) { const v = attrs[k]; if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
let msgT = 0;
function msg(t, err) { const m = $('msg'); m.textContent = t || ''; m.classList.toggle('err', !!err); clearTimeout(msgT); if (t && !err) msgT = setTimeout(() => { if (m.textContent === t) m.textContent = ''; }, 9000); }

let E = null;
try { E = UchiEngine(cv); } catch (e) { console.error(e); }
if (!E) { msg('この画面では WebGL2 が使えないため動きません。新しめの Chrome、Safari、Firefox で開いてください。', true); return; }
const U = UchiPads();
const phone = Math.min(screen.width, screen.height) < 700;
const S = { tempo: 96, playing: false, step: -1, acc: 0, start: 'a', under: 'paper', res: 1080, sel: 0, paper: [.93, .915, .875], started: false };
let pads = U.defaults(), pst = pads.map(() => ({}));
let dirty = true, gridCache = null, gridStale = true, hits = 0;

// ---------- the sheet ----------
const sheetAsp = () => { const s = E.slots.find((x) => x.el); return s ? clamp(s.w / s.h, .4, 2.5) : 4 / 3; };
function sizeFor() { const a = sheetAsp(), L = S.res; let w = a >= 1 ? L : L * a, hh = a >= 1 ? L / a : L; return [Math.max(2, Math.round(w / 2) * 2), Math.max(2, Math.round(hh / 2) * 2)]; }
function freshSheet(note) {
  const [w, hh] = sizeFor(); E.resize(w, hh);
  document.documentElement.style.setProperty('--asp', (w / hh).toFixed(4));
  E.blank(S.start, S.paper); dirty = true; gridStale = true;
  for (const s of pst) { delete s.x; delete s.y; }
  if (note) msg(note);
}
function gridNow() { if (gridStale || !gridCache) { const [w, hh] = E.size; gridCache = E.grid(48, Math.max(8, Math.round(48 * hh / w))); gridStale = false; } return gridCache; }
const NEEDS_GRID = new Set(['bright', 'dark', 'edge']);
function srcAsp() { const o = {}; ['a', 'b', 'c'].forEach((k, i) => { const s = E.slots[i]; if (s.el) o[k] = s.w / s.h; }); return o; }
function fire(i, o = {}) {
  const pd = pads[i]; if (!pd || !pd.ops.length || !E.slots.some((s) => s.el)) return false;
  const g = NEEDS_GRID.has(pd.where) || pd.dir === 'contour' || pd.dir === 'slope' ? gridNow() : null;
  const w = U.where(pd, pst[i], g, Math.random, o.touch);
  const ang = U.direction(pd, w.st, g, Math.random, w.x, w.y, o.ang);
  const [W, H] = E.size;
  for (const e of U.hit(pd, w.x, w.y, ang, W / H, Math.random, srcAsp())) E.apply(e, { paper: S.paper, under: S.under });
  dirty = true; gridStale = true; hits++;
  if (!o.quiet) { mark(w.x, w.y, pd.color); const b = padEls[i]; if (b) { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); } }
  return true;
}
function mark(x, y, color) {
  const cr = cv.getBoundingClientRect(), sr = $('stage').getBoundingClientRect();
  const m = h('i', { style: `left:${cr.left - sr.left + x * cr.width}px;top:${cr.top - sr.top + y * cr.height}px;--c:${color}` });
  $('marks').append(m); setTimeout(() => m.remove(), 800);
}
// one bar of the pattern, all at once
function oneBar() {
  if (!E.slots.some((s) => s.el)) return;
  E.snapshot(); let n = 0;
  for (let st = 0; st < 16; st++) pads.forEach((pd, i) => { if (pd.steps[st] && Math.random() < pd.prob) n += fire(i, { quiet: true }) ? 1 : 0; });
  msg(`一小節ぶん、${n} 打を打ち込みました。元に戻すで一小節まるごと消えます。`);
}

// ---------- materials ----------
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
  const fail = () => { URL.revokeObjectURL(url); msg(`「${file.name}」を開けませんでした。`, true); };
  if (isVid) {
    const v = document.createElement('video'); v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.preload = 'auto';
    v.addEventListener('loadeddata', () => { place(i, v, 'video', v.videoWidth, v.videoHeight, url, file.name); if ('requestVideoFrameCallback' in v) { const cb = () => { if (E.slots[i].el !== v) return; E.slots[i].fresh = true; v.requestVideoFrameCallback(cb); }; v.requestVideoFrameCallback(cb); } else v._poll = true; }, { once: true });
    v.addEventListener('error', fail, { once: true }); v.src = url; v.play().catch(() => {});
  } else {
    const img = new Image();
    img.onload = () => { let w = img.naturalWidth, hh = img.naturalHeight, src = img; const max = 2400;
      if (Math.max(w, hh) > max) { const k = max / Math.max(w, hh), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(hh * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c; w = c.width; hh = c.height; }
      place(i, src, 'image', w, hh, url, file.name, img); };
    img.onerror = fail; img.src = url;
  }
}
function place(i, el, kind, w, hh, url, name, thumb) {
  const old = E.slots[i].el; if (old && old.tagName === 'VIDEO') { old.pause(); old.removeAttribute('src'); old.load(); }
  if (URLS[i]) URL.revokeObjectURL(URLS[i]); URLS[i] = url;
  E.setSource(i, el, kind, w, hh); E.upload();
  const u = slotUI[i]; u.drop.querySelectorAll('img,video,canvas').forEach((n) => n.remove()); u.drop.querySelector('.ph').hidden = true;
  u.drop.append(thumb || el); u.drop.classList.add('full'); u.nm.textContent = name; u.nm.title = name; u.x.hidden = false;
  refresh();
  if (!S.started) { S.started = true; if (!E.slots[{ a: 0, b: 1, c: 2 }[S.start]]?.el) S.start = LET[i].toLowerCase(); $('start').value = S.start; freshSheet(); oneBar(); }
  else msg(`${LET[i]} に「${name}」を入れました。`);
}
function clearSlot(i) {
  const old = E.slots[i].el; if (old && old.tagName === 'VIDEO') { old.pause(); old.removeAttribute('src'); old.load(); }
  E.setSource(i, null); if (URLS[i]) { URL.revokeObjectURL(URLS[i]); URLS[i] = null; }
  const u = slotUI[i]; u.drop.querySelectorAll('img,video,canvas').forEach((n) => n.remove()); u.drop.querySelector('.ph').hidden = false; u.drop.classList.remove('full'); u.nm.textContent = '空き'; u.x.hidden = true; refresh();
}
function refresh() { const any = E.slots.some((s) => s.el); $('empty').hidden = any; $('stage').classList.toggle('loaded', any); for (const id of ['still', 'rec', 'undo', 'fresh', 'bar', 'play']) $(id).disabled = !any || (id === 'rec' && mime === null); }
document.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => files[+b.dataset.pick].click()));
dropZone($('stage'), (fl) => { let k = 0; for (const f of fl) { while (k < 3 && E.slots[k].el) k++; if (k >= 3) break; loadFile(k, f); k++; } });
const avail = () => { const a = ['a', 'b', 'c'].filter((k, i) => E.slots[i].el); return a.length ? a : ['a']; };
$('start').addEventListener('change', () => { S.start = $('start').value; });
$('under').addEventListener('change', () => { S.under = $('under').value; });
$('res').value = String(S.res);
$('res').addEventListener('change', () => { S.res = +$('res').value; if (E.slots.some((s) => s.el)) freshSheet('長辺を変えたので、新しい紙にしました。'); });
$('fresh').addEventListener('click', () => { E.snapshot(); E.blank(S.start, S.paper); dirty = true; gridStale = true; msg('新しい紙にしました。元に戻すで前の紙に戻せます。'); });
$('undo').addEventListener('click', () => { if (E.undo()) { dirty = true; gridStale = true; msg(`一つ前に戻しました（あと ${E.depth} 回）。`); } else msg('これ以上は戻せません。'); });

// ---------- pads ----------
const padEls = [];
function buildPads() {
  const box = $('pads'); box.textContent = ''; padEls.length = 0;
  pads.forEach((pd, i) => {
    const b = h('button', { class: 'pad', type: 'button', style: `--c:${pd.color}`, 'aria-pressed': String(i === S.sel), 'aria-label': `${pd.name}：${U.label(pd)}を打つ` },
      h('b', {}, pd.name), h('span', {}, U.label(pd)), h('small', {}, (U.WHERE.find((w) => w[0] === pd.where) || [, ''])[1]));
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!E.slots.some((s) => s.el)) { msg('先に素材を入れてください。'); return; } E.snapshot(); fire(i); if (S.sel !== i) { S.sel = i; buildPads(); buildEditor(); } });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); E.snapshot(); fire(i); S.sel = i; buildPads(); buildEditor(); } });
    padEls.push(b); box.append(b);
  });
}

// ---------- the step pattern ----------
let cellEls = [];
function buildSeq() {
  const g = $('seq'); g.textContent = ''; cellEls = [];
  pads.forEach((pd, i) => {
    g.append(h('div', { class: 'rh', style: `--c:${pd.color}` }, h('i'), pd.name));
    const row = [];
    for (let s = 0; s < 16; s++) {
      const c = h('button', { class: 'cell' + (s % 4 === 0 ? ' beat' : ''), type: 'button', style: `--c:${pd.color}`, 'aria-pressed': String(!!pd.steps[s]), 'aria-label': `${pd.name} ${s + 1} 拍目` });
      c.addEventListener('click', () => { pd.steps[s] = pd.steps[s] ? 0 : 1; c.setAttribute('aria-pressed', String(!!pd.steps[s])); });
      row.push(c); g.append(c);
    }
    cellEls.push(row);
    const k = pd.steps.reduce((a, b) => a + b, 0);
    g.append(h('div', { class: 'rc' },
      h('button', { type: 'button', title: 'ユークリッド：打数を一つ減らして均等に並べ直す', onclick: () => { pd.steps = U.euclid(Math.max(0, k - 1), 16); buildSeq(); } }, 'E−'),
      h('button', { type: 'button', title: 'ユークリッド：打数を一つ増やして均等に並べ直す', onclick: () => { pd.steps = U.euclid(Math.min(16, k + 1), 16); buildSeq(); } }, 'E+'),
      h('button', { type: 'button', title: '一つ右へ回す', onclick: () => { pd.steps.unshift(pd.steps.pop()); buildSeq(); } }, '↻')));
  });
}
function showStep(s) { cellEls.forEach((row) => row.forEach((c, k) => c.classList.toggle('now', k === s))); }

// ---------- editor for the chosen pad ----------
function slider(id, label, get, set, fmt) {
  const out = h('output', {}), inp = h('input', { type: 'range', id, min: 0, max: 1000, value: Math.round(get() * 1000), 'aria-label': label });
  const upd = () => { out.textContent = fmt ? fmt(get()) : get().toFixed(2); };
  inp.addEventListener('input', () => { set(inp.value / 1000); upd(); }); upd();
  return h('div', { class: 'sl' }, h('label', { for: id }, h('span', {}, label), out), inp);
}
function seg(opts, get, set) {
  const w = h('div', { class: 'seg', role: 'group' });
  const sync = () => w.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(get()))));
  for (const [v, t] of opts) w.append(h('button', { type: 'button', 'data-v': v, onclick: () => { set(v); sync(); } }, t));
  sync(); return w;
}
const fld = (label, node) => h('div', { class: 'fld' }, h('span', {}, label), node);
function buildEditor() {
  const pd = pads[S.sel], el = $('editor'); el.textContent = ''; el.style.setProperty('--c', pd.color);
  const re = () => { buildEditor(); buildPads(); };
  el.append(h('div', { class: 'eh' }, h('h2', {}, `${pd.name}のパッド`), h('span', { class: 'grow' }),
    h('button', { class: 'btn small', type: 'button', onclick: () => { const r = U.rollPad(S.sel, Math.random, avail()); r.steps = pd.steps; r.prob = pd.prob; pads[S.sel] = r; pst[S.sel] = {}; re(); msg(`${r.name}を振りました：${U.label(r)}。`); } }, 'このパッドを振る')));
  const chain = h('div', { class: 'chain' });
  pd.ops.forEach((o, k) => {
    const d = U.OP[o.id];
    const head = h('div', { class: 'sh' }, h('em', {}, `${k + 1}`), h('b', {}, d.k), h('span', { class: 'grow' }));
    if (d.src) { const sel = h('select', { 'aria-label': '素材' }); for (const [v, t] of U.SRCS) sel.append(h('option', { value: v }, t)); sel.value = o.src; sel.addEventListener('change', () => { o.src = sel.value; delete o._pick; }); head.append(sel); }
    head.append(
      h('button', { type: 'button', disabled: k === 0, title: '前へ', onclick: () => { [pd.ops[k - 1], pd.ops[k]] = [pd.ops[k], pd.ops[k - 1]]; re(); } }, '↑'),
      h('button', { type: 'button', disabled: k === pd.ops.length - 1, title: '後へ', onclick: () => { [pd.ops[k + 1], pd.ops[k]] = [pd.ops[k], pd.ops[k + 1]]; re(); } }, '↓'),
      h('button', { type: 'button', title: 'この手を外す', onclick: () => { pd.ops.splice(k, 1); re(); } }, '×'));
    const ps = h('div', { class: 'params' });
    for (const q of d.params) {
      if (q.choice) ps.append(fld(q.n, seg(q.choice.map((c, j) => [String(j), c]), () => String(U.choice(q, o.p[q.id])), (v) => { o.p[q.id] = +v / Math.max(1, q.choice.length - 1); delete o._pick; })));
      else ps.append(slider(`p${k}${q.id}`, q.n, () => o.p[q.id], (v) => { o.p[q.id] = v; }));
    }
    chain.append(h('div', { class: 'step' }, head, h('p', {}, d.desc), ps));
  });
  if (pd.ops.length < 3) {
    const sel = h('select', { 'aria-label': '足す手' }, h('option', { value: '' }, '選ぶ…'), U.OPS.map((d) => h('option', { value: d.id }, `${d.k}`)));
    sel.addEventListener('change', () => { if (!sel.value) return; pd.ops.push(U.op(sel.value, avail()[Math.floor(Math.random() * avail().length)])); re(); });
    chain.append(h('div', { class: 'addOp' }, `手を足す（${pd.ops.length}/3、上から順に打ちます）`, sel));
  }
  el.append(chain);
  el.append(fld('形', seg(U.SHAPES, () => pd.shape, (v) => { pd.shape = v; })));
  el.append(h('div', { class: 'params' },
    slider('esize', '大きさ', () => clamp((pd.size - .03) / .8, 0, 1), (v) => { pd.size = .03 + v * .8; }, () => `${Math.round(pd.size * 100)}%`),
    slider('easp', '細さ', () => clamp((pd.aspect - .04) / 1.2, 0, 1), (v) => { pd.aspect = .04 + v * 1.2; }, () => pd.aspect.toFixed(2)),
    slider('ek', '強さ', () => pd.strength, (v) => { pd.strength = v; }),
    slider('ej', 'ばらつき', () => pd.jitter, (v) => { pd.jitter = v; }),
    slider('ep', '確率', () => pd.prob, (v) => { pd.prob = v; }, () => `${Math.round(pd.prob * 100)}%`)));
  el.append(fld('打つ場所', seg(U.WHERE, () => pd.where, (v) => { pd.where = v; pst[S.sel] = {}; re(); })));
  if (pd.where === 'fixed') el.append(h('div', { class: 'params' }, slider('ex', '横', () => pd.x, (v) => { pd.x = v; }), slider('ey', '縦', () => pd.y, (v) => { pd.y = v; })));
  el.append(fld('向き', seg(U.DIRS, () => pd.dir, (v) => { pd.dir = v; re(); })));
  if (pd.dir === 'fixed') el.append(h('div', { class: 'params' }, slider('ea', '角度', () => pd.angle, (v) => { pd.angle = v; }, () => `${Math.round(pd.angle * 180)}°`)));
}

// ---------- touching the sheet ----------
let stroke = null;
function sheetPoint(e) { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]; }
cv.addEventListener('pointerdown', (e) => {
  if (!E.slots.some((s) => s.el)) return;
  e.preventDefault(); cv.setPointerCapture(e.pointerId);
  const p = sheetPoint(e); E.snapshot(); stroke = { last: p, moved: false, n: 0, id: e.pointerId };
});
cv.addEventListener('pointermove', (e) => {
  if (!stroke || e.pointerId !== stroke.id) return;
  const p = sheetPoint(e), [W, H] = E.size, a = W / H, pd = pads[S.sel];
  const dx = (p[0] - stroke.last[0]) * a, dy = p[1] - stroke.last[1], dist = Math.hypot(dx, dy), gap = Math.max(.012, pd.size * .45);
  if (dist >= gap) { stroke.moved = true; fire(S.sel, { touch: p, ang: Math.atan2(dy, dx) }); stroke.last = p; stroke.n++; }
});
const strokeEnd = (e) => {
  if (!stroke || e.pointerId !== stroke.id) return;
  if (!stroke.moved) fire(S.sel, { touch: stroke.last });
  stroke = null;
};
cv.addEventListener('pointerup', strokeEnd); cv.addEventListener('pointercancel', strokeEnd);

// ---------- transport ----------
function setPlaying(p) {
  S.playing = p; const b = $('play'); b.setAttribute('aria-pressed', String(p)); $('playLabel').textContent = p ? '止める' : '打ち込む';
  if (!p) { showStep(-1); msg('止めました。紙はこのまま止まっています。'); } else { S.acc = 1e9; S.step = -1; }
}
$('play').addEventListener('click', () => setPlaying(!S.playing));
$('tempo').addEventListener('input', () => { S.tempo = +$('tempo').value; $('tempoOut').textContent = S.tempo; });
$('bar').addEventListener('click', oneBar);
$('rollPads').addEventListener('click', () => { const keep = pads.map((p) => [p.steps, p.prob]); pads = pads.map((_, i) => Object.assign(U.rollPad(i, Math.random, avail()), { steps: keep[i][0], prob: keep[i][1] })); pst = pads.map(() => ({})); buildPads(); buildSeq(); buildEditor(); msg('パッドを振りました：' + pads.map((p) => `${p.name} ${U.label(p)}`).join('、') + '。パターンはそのままです。'); });
$('rollPattern').addEventListener('click', () => { U.rollPattern(pads, Math.random); buildSeq(); msg('パターンを振りました（ユークリッド・リズムを回して重ねたもの）。'); });

const inViewer = !!(window.claude && typeof window.claude.use === 'function');
const DLP = inViewer ? window.claude.use('downloads').catch(() => null) : null;
function stamp() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }
async function deliver(name, blob) {
  if (inViewer) {
    const dl = await DLP; if (!dl) { msg('この表示ではファイルを保存できません。', true); return; }
    try { await dl.save({ filename: name, data: blob }); msg(`「${name}」を保存しました。`); }
    catch (e) { const c = e && e.code; msg(c === 'declined' ? '保存をやめました。' : c === 'rate_limited' ? '保存の確認がまだ開いています。閉じてからもう一度押してください。' : c === 'host_unavailable' ? 'このアプリでは保存できません。ブラウザかパソコンで開いてください。' : 'この表示ではファイルを保存できません。', c !== 'declined'); }
    return;
  }
  const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  msg(`「${name}」を書き出しました。`);
}
$('still').addEventListener('click', () => { E.show(); cv.toBlob((b) => { if (b) deliver(`uchikomi-${stamp()}.png`, b); else msg('静止画を作れませんでした。', true); }, 'image/png'); });
function pickMime() { if (!window.MediaRecorder || !cv.captureStream) return null; for (const m of ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {} } return ''; }
const mime = pickMime();
let rec = null, recChunks = [], recStart = 0;
$('rec').addEventListener('click', () => {
  if (rec) { rec.stop(); return; }
  if (mime === null) { msg('このブラウザは録画に対応していません。', true); return; }
  const stream = cv.captureStream(30);
  try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 10e6 } : { videoBitsPerSecond: 10e6 }); } catch (e) { msg('録画を始められませんでした：' + e.message, true); rec = null; return; }
  recChunks = []; const r = rec;
  r.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  r.onstop = () => { stream.getTracks().forEach((t) => t.stop()); const type = r.mimeType || mime || 'video/webm', blob = new Blob(recChunks, { type }); rec = null; recChunks = [];
    $('rec').setAttribute('aria-pressed', 'false'); $('recLabel').textContent = '録画'; $('recBadge').hidden = true;
    if (blob.size) deliver(`uchikomi-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`, blob); else msg('録画が空でした。', true); };
  r.start(500); recStart = performance.now();
  $('rec').setAttribute('aria-pressed', 'true'); $('recLabel').textContent = '止めて保存'; $('recBadge').hidden = false;
});

// ---------- the loop: the sheet is drawn only when it changed ----------
let last = performance.now();
function tick(now, dtFixed) {
  const dt = dtFixed ?? clamp((now - last) / 1000, 0, .25); last = Math.max(last, now);
  for (let i = 0; i < 3; i++) { const s = E.slots[i]; if (s.el && s.el._poll && !s.el.paused) s.fresh = true; }
  if (S.playing) {
    const stepDur = 60 / S.tempo / 4;
    S.acc = Math.min(S.acc + dt, stepDur * 2);
    while (S.acc >= stepDur) {
      S.acc -= stepDur; S.step = (S.step + 1) % 16;
      const due = pads.map((pd, i) => pd.steps[S.step] && Math.random() < pd.prob ? i : -1).filter((i) => i >= 0);
      if (due.length) { E.snapshot(); for (const i of due) fire(i); }
      showStep(S.step);
    }
  }
  if (dirty || rec) { E.show(); dirty = false; }
  if (rec) { const s = Math.floor((now - recStart) / 1000); $('recTime').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
}
function loop(now) { try { tick(now); } catch (e) { console.error(e); } requestAnimationFrame(loop); }
cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); msg('描画が止まりました（GPU の都合）。ページを読み込み直してください。', true); });

buildSlots(); buildPads(); buildSeq(); buildEditor(); refresh();
{ const [w, hh] = sizeFor(); E.resize(w, hh); document.documentElement.style.setProperty('--asp', (w / hh).toFixed(4)); }
requestAnimationFrame(loop);

// handle for the offline tests (tools/test.js)
window.__uchi = { U, E, S, get pads() { return pads; }, set pads(v) { pads = v; pst = v.map(() => ({})); buildPads(); buildSeq(); buildEditor(); }, fire, oneBar, freshSheet, setPlaying, tick: (dt) => tick(performance.now(), dt), get hits() { return hits; } };
})();
