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
let msgTimer = 0, undoPatch = null;
function msg(text, err, undo) {
  const m = $('msg'); m.textContent = text || ''; m.classList.toggle('err', !!err);
  $('undo').hidden = !undo;
  clearTimeout(msgTimer); if (text && !err) msgTimer = setTimeout(() => { if (m.textContent === text) { m.textContent = ''; $('undo').hidden = true; } }, undo ? 15000 : 8000);
}

let E = null;
try { E = KairoEngine(cv); } catch (e) { console.error(e); }
if (!E) { msg('この画面では WebGL2 が使えないため動きません。新しめの Chrome、Safari、Firefox で開いてください。', true); return; }
const K = KairoModules(), D = K.D;
const phone = Math.min(screen.width, screen.height) < 700;
const S = { aspect: 'a', res: phone ? 540 : 720, playing: true, cue: null };
let patch = K.preset('engrave', ['a', 'b']);
let rt = { state: {}, out: {}, eff: {} };
let comp = null, dirty = true;

// ---------- sizing ----------
function aspectValue() {
  if (S.aspect !== 'a') { const [w, hh] = S.aspect.split(':').map(Number); return w / hh; }
  const s = E.slots.find((x) => x.el); return s ? clamp(s.w / s.h, .4, 2.5) : 4 / 3;
}
function applySize() {
  const a = aspectValue(), L = S.res;
  let w = a >= 1 ? L : L * a, hh = a >= 1 ? L / a : L;
  w = Math.max(2, Math.round(w / 2) * 2); hh = Math.max(2, Math.round(hh / 2) * 2);
  E.resize(w, hh); dirty = true;
  document.documentElement.style.setProperty('--asp', (w / hh).toFixed(4));
}
$('res').value = String(S.res);
$('res').addEventListener('change', () => { S.res = +$('res').value; applySize(); });
$('aspect').addEventListener('change', () => { S.aspect = $('aspect').value; applySize(); });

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
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('on'); const fl = [...(e.dataTransfer?.files || [])].filter((f) => /^(image|video)\//.test(f.type) || /\.(mp4|mov|m4v|webm|mkv|jpe?g|png|gif|webp|heic|avif)$/i.test(f.name)); if (fl.length) onFiles(fl); });
}
function loadFile(i, file) {
  const isVid = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name), url = URL.createObjectURL(file);
  const fail = () => { URL.revokeObjectURL(url); msg(`「${file.name}」を開けませんでした。${isVid ? 'MP4 か WebM で試してください。' : 'JPEG か PNG で試してください。'}`, true); };
  if (isVid) {
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.preload = 'auto';
    v.addEventListener('loadeddata', () => {
      place(i, v, 'video', v.videoWidth, v.videoHeight, url, file.name);
      if ('requestVideoFrameCallback' in v) { const cb = () => { if (E.slots[i].el !== v) return; E.slots[i].fresh = true; v.requestVideoFrameCallback(cb); }; v.requestVideoFrameCallback(cb); } else v._poll = true;
      if (!S.playing) v.pause();
    }, { once: true });
    v.addEventListener('error', fail, { once: true });
    v.src = url; v.play().catch(() => {});
  } else {
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth, hh = img.naturalHeight, src = img; const max = 2048;
      if (Math.max(w, hh) > max) { const k = max / Math.max(w, hh), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(hh * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c; w = c.width; hh = c.height; }
      place(i, src, 'image', w, hh, url, file.name, img);
    };
    img.onerror = fail; img.src = url;
  }
}
function place(i, el, kind, w, hh, url, name, thumb) {
  const old = E.slots[i].el; if (old && old.tagName === 'VIDEO') { old.pause(); old.removeAttribute('src'); old.load(); }
  if (URLS[i]) URL.revokeObjectURL(URLS[i]); URLS[i] = url;
  E.setSource(i, el, kind, w, hh);
  const u = slotUI[i]; u.drop.querySelectorAll('img,video,canvas').forEach((n) => n.remove()); u.drop.querySelector('.ph').hidden = true;
  u.drop.append(thumb || el); u.drop.classList.add('full'); u.nm.textContent = name; u.nm.title = name; u.x.hidden = false;
  msg(`${LET[i]} に「${name}」を入れました。`); refresh(); applySize();
}
function clearSlot(i) {
  const old = E.slots[i].el; if (old && old.tagName === 'VIDEO') { old.pause(); old.removeAttribute('src'); old.load(); }
  E.setSource(i, null); if (URLS[i]) { URL.revokeObjectURL(URLS[i]); URLS[i] = null; }
  const u = slotUI[i]; u.drop.querySelectorAll('img,video,canvas').forEach((n) => n.remove()); u.drop.querySelector('.ph').hidden = false; u.drop.classList.remove('full');
  u.nm.textContent = '空き'; u.x.hidden = true; refresh(); applySize();
}
function refresh() {
  const any = E.slots.some((s) => s.el);
  $('empty').hidden = any; $('stage').classList.toggle('loaded', any);
  $('still').disabled = !any; $('rec').disabled = !any || mime === null; dirty = true;
}
document.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => files[+b.dataset.pick].click()));
dropZone($('stage'), (fl) => { let k = 0; for (const f of fl) { while (k < 3 && E.slots[k].el) k++; if (k >= 3) { msg('空いている枠がありません。素材の枠に直接ドロップすると差し替えます。'); break; } loadFile(k, f); k++; } });
const avail = () => { const a = ['a', 'b', 'c'].filter((k, i) => E.slots[i].el); return a.length ? a : ['a', 'b']; };

// ---------- the rack ----------
const rack = $('rack'), wrap = $('rackWrap'), svg = $('cables');
const refs = new Map(); // id -> { el, scope, trace, dials: { pid: { dial, out } }, steps: [] }
const label = (m) => D[m.type].k + (patch.mods.filter((x) => x.type === m.type).length > 1 ? ' ' + (patch.mods.filter((x) => x.type === m.type).indexOf(m) + 1) : '');
function fmtVal(pd, v) { return pd.fmt ? pd.fmt(v) : v.toFixed(2); }
function jack(m, port, t, dir, n) { return h('button', { type: 'button', class: `jk ${t} ${dir}`, 'data-m': m.id, 'data-p': port, 'data-dir': dir, 'data-t': t, 'aria-label': `${label(m)}の${dir === 'out' ? '出力' : '入力'}「${n}」`, title: n }); }
function knob(m, pd, mini) {
  const r = refs.get(m.id), wrapEl = h('div', { class: 'kn' + (pd.choice ? ' choice' : '') });
  wrapEl.append(jack(m, 'p:' + pd.id, 'cv', 'in', pd.n));
  if (pd.choice) {
    const sel = h('select', { 'aria-label': pd.n });
    pd.choice.forEach((c, i) => sel.append(h('option', { value: i }, c)));
    sel.value = String(K.choiceIndex(pd, m.p[pd.id]));
    sel.addEventListener('change', () => { m.p[pd.id] = pd.choice.length > 1 ? +sel.value / (pd.choice.length - 1) : 0; dirty = true; });
    wrapEl.append(sel, h('label', { title: pd.n }, pd.n));
  } else {
    const dial = h('div', { class: 'dial', role: 'slider', tabindex: 0, 'aria-label': pd.n, 'aria-valuemin': 0, 'aria-valuemax': 100 });
    const out = h('output', {});
    const set = (v) => { m.p[pd.id] = clamp(v, 0, 1); dial.style.setProperty('--v', m.p[pd.id].toFixed(3)); dial.setAttribute('aria-valuenow', Math.round(m.p[pd.id] * 100)); out.textContent = fmtVal(pd, m.p[pd.id]); dirty = true; };
    set(m.p[pd.id]);
    let drag = null;
    dial.addEventListener('pointerdown', (e) => { e.preventDefault(); dial.setPointerCapture(e.pointerId); drag = { y: e.clientY, v: m.p[pd.id] }; });
    dial.addEventListener('pointermove', (e) => { if (drag) set(drag.v + (drag.y - e.clientY) / (e.shiftKey ? 600 : 150)); });
    const end = () => { drag = null; }; dial.addEventListener('pointerup', end); dial.addEventListener('pointercancel', end);
    dial.addEventListener('dblclick', () => set(pd.d));
    dial.addEventListener('wheel', (e) => { e.preventDefault(); set(m.p[pd.id] - e.deltaY * .0008); }, { passive: false });
    dial.addEventListener('keydown', (e) => { const s = e.shiftKey ? .1 : .01; if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { set(m.p[pd.id] + s); e.preventDefault(); } if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { set(m.p[pd.id] - s); e.preventDefault(); } });
    wrapEl.append(dial, h('label', { title: pd.n }, pd.n), out);
    r.dials[pd.id] = { dial, out };
  }
  const c = K.cableInto(patch, m.id, 'p:' + pd.id);
  if (c) wrapEl.append(h('input', { type: 'range', class: 'amt', min: -100, max: 100, value: Math.round(c.amt * 100), title: '変調の量（左で逆向き）', 'aria-label': `${pd.n}の変調の量`, oninput: (e) => { c.amt = +e.target.value / 100; dirty = true; } }));
  return wrapEl;
}
function panel(m) {
  const d = D[m.type], img = d.cat !== 'ctl';
  const r = { dials: {}, steps: [] }; refs.set(m.id, r);
  const el = h('section', { class: `mod cat-${d.cat}`, 'data-id': m.id });
  const head = h('header', {}, h('b', {}, label(m)), h('i', {}, d.r), h('span', { class: 'grow' }));
  if (img && m.type !== 'out') head.append(h('button', { class: 'cueB', type: 'button', 'aria-pressed': String(S.cue === m.id), title: 'この部品の出力を画面に出す', onclick: () => cue(m.id) }, '聴く'));
  if (m.type !== 'out') head.append(h('button', { class: 'x', type: 'button', 'aria-label': `${label(m)}を外す`, onclick: () => { snapshot(); K.removeModule(patch, m.id); if (S.cue === m.id) S.cue = null; bump(); msg(`${label(m)}を外しました。`, false, true); } }, '×'));
  el.append(head, h('p', { class: 'desc' }, d.desc));
  if (img) { r.scope = h('canvas', { class: 'scope', width: 120, height: 90 }); el.append(r.scope); }
  else if (d.pad) {
    const dot = h('i'), pad = h('div', { class: 'pad', role: 'slider', 'aria-label': 'x と y', tabindex: 0 }, dot);
    const s = () => rt.state[m.id] || (rt.state[m.id] = {});
    const place = () => { dot.style.left = m.p.x * 100 + '%'; dot.style.top = (1 - m.p.y) * 100 + '%'; };
    const at = (e) => { const b = pad.getBoundingClientRect(); m.p.x = clamp((e.clientX - b.left) / b.width, 0, 1); m.p.y = clamp(1 - (e.clientY - b.top) / b.height, 0, 1); place(); };
    pad.addEventListener('pointerdown', (e) => { e.preventDefault(); pad.setPointerCapture(e.pointerId); at(e); const st = s(); st.gate = Math.round(m.p.latch) ? !st.gate : true; pad.classList.toggle('down', st.gate); });
    pad.addEventListener('pointermove', (e) => { if (e.buttons) at(e); });
    pad.addEventListener('pointerup', () => { const st = s(); if (!Math.round(m.p.latch)) { st.gate = false; pad.classList.remove('down'); } });
    place(); r.pad = pad; el.append(pad);
  } else { r.trace = h('canvas', { class: 'trace', width: 240, height: 34 }); el.append(r.trace); }
  const ins = d.ins; if (ins.length) el.append(h('div', { class: 'jrow ins' }, ins.map((p) => h('span', { class: 'jl' }, jack(m, p.id, p.t, 'in', p.n), p.n))));
  if (d.button) el.append(h('button', { class: 'mbtn', type: 'button', onclick: () => { (rt.state[m.id] || (rt.state[m.id] = {})).btn = true; dirty = true; } }, d.button[1]));
  if (d.latch) { const b = h('button', { class: 'mbtn', type: 'button', 'aria-pressed': 'false', onclick: () => { const st = rt.state[m.id] || (rt.state[m.id] = {}); st.latch = !st.latch; b.setAttribute('aria-pressed', String(st.latch)); dirty = true; } }, d.latch[1]); el.append(b); }
  if (d.params.length) {
    const steps = m.type === 'seq' ? d.params.filter((p) => /^s\d$/.test(p.id)) : [];
    const main = d.params.filter((p) => !steps.includes(p));
    el.append(h('div', { class: 'knobs' }, main.map((p) => knob(m, p))));
    if (steps.length) { const g = h('div', { class: 'knobs mini' }, steps.map((p) => knob(m, p, true))); el.append(g); r.steps = [...g.children]; }
  }
  if (d.outs.length) el.append(h('div', { class: 'jrow outs' }, d.outs.map((p) => h('span', { class: 'jl' }, p.n, jack(m, p.id, p.t, 'out', p.n)))));
  r.el = el;
  return el;
}
function buildRack() {
  rack.textContent = ''; refs.clear();
  for (const m of patch.mods) rack.append(panel(m));
  for (const m of patch.mods) for (const pd of D[m.type].params) { const c = K.cableInto(patch, m.id, 'p:' + pd.id), r = refs.get(m.id).dials[pd.id]; if (c && r) r.dial.classList.add('cvon'); }
  observeScopes(); scheduleCables();
}
let cableRaf = 0;
function scheduleCables() { cancelAnimationFrame(cableRaf); cableRaf = requestAnimationFrame(drawCables); }
function jackAt(id, port, dir) { return rack.querySelector(`.jk[data-m="${id}"][data-p="${CSS.escape(port)}"][data-dir="${dir}"]`); }
function center(el, wr) { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2 - wr.left, y: b.top + b.height / 2 - wr.top }; }
const NS = 'http://www.w3.org/2000/svg';
function cablePath(a, b) { const sag = 26 + Math.hypot(b.x - a.x, b.y - a.y) * .28; return `M${a.x.toFixed(1)},${a.y.toFixed(1)} C${a.x.toFixed(1)},${(a.y + sag).toFixed(1)} ${b.x.toFixed(1)},${(b.y + sag).toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`; }
function drawCables() {
  const wr = wrap.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${wr.width} ${wr.height}`); svg.textContent = '';
  rack.querySelectorAll('.jk.on').forEach((j) => { j.classList.remove('on'); j.style.removeProperty('--c'); });
  for (const c of patch.cables) {
    const a = jackAt(c.from[0], c.from[1], 'out'), b = jackAt(c.to[0], c.to[1], 'in'), m = K.mod(patch, c.from[0]);
    if (!a || !b || !m) continue;
    const pa = center(a, wr), pb = center(b, wr), col = `hsl(${m.hue.toFixed(0)} 72% 56%)`, isImg = a.dataset.t === 'img', d = cablePath(pa, pb);
    const sh = document.createElementNS(NS, 'path'); sh.setAttribute('d', d); sh.setAttribute('class', 'shadow'); sh.setAttribute('stroke-width', isImg ? 7 : 4.5); svg.append(sh);
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('stroke', col); p.setAttribute('stroke-width', isImg ? 4.5 : 2.5); if (!isImg) p.setAttribute('stroke-dasharray', '1 0'); p.setAttribute('opacity', isImg ? .95 : .85); svg.append(p);
    for (const j of [a, b]) { j.classList.add('on'); j.style.setProperty('--c', col); }
  }
  if (tempLine) svg.append(tempLine);
}
new ResizeObserver(scheduleCables).observe(rack);
window.addEventListener('resize', scheduleCables);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleCables);
function bump() { comp = null; dirty = true; buildRack(); }

// ---------- patching: tap one jack, then another; or drag between them ----------
let armed = null, press = null, tempLine = null;
const jinfo = (j) => ({ id: +j.dataset.m, port: j.dataset.p, dir: j.dataset.dir, t: j.dataset.t });
function arm(j) {
  disarm(); armed = j; j.classList.add('armed'); rack.classList.add('arming');
  const a = jinfo(j);
  rack.querySelectorAll('.jk').forEach((x) => { const b = jinfo(x); if (b.dir !== a.dir && b.t === a.t) x.classList.add('ok'); });
  msg(a.dir === 'out' ? 'つなぐ先の入力を押してください（もう一度押すと取りやめ）。' : 'つなぐ元の出力を押してください（もう一度押すと取りやめ）。');
}
function disarm() { if (armed) armed.classList.remove('armed'); armed = null; rack.classList.remove('arming'); rack.querySelectorAll('.jk.ok').forEach((x) => x.classList.remove('ok')); }
function tryConnect(j1, j2) {
  const a = jinfo(j1), b = jinfo(j2);
  if (a.dir === b.dir || a.t !== b.t) return false;
  const o = a.dir === 'out' ? a : b, i = a.dir === 'out' ? b : a;
  snapshot();
  if (!K.connect(patch, [o.id, o.port], [i.id, i.port], .5)) return false;
  const om = K.mod(patch, o.id), im = K.mod(patch, i.id);
  const ip = K.inPorts(im).find((x) => x.id === i.port);
  bump(); msg(`${label(om)} → ${label(im)}の${ip ? ip.n : ''}${o.id === i.id || compileLater(o.id, i.id) ? '（帰還：一こま遅れで回ります）' : ''}`, false, true);
  return true;
}
function compileLater(from, to) { const c = K.compile(patch, S.cue); return [...c.back].some((x) => x.from[0] === from && x.to[0] === to); }
function tapJack(j) {
  if (armed) { if (armed === j) { disarm(); msg(''); return; } if (tryConnect(armed, j)) { disarm(); return; } arm(j); return; }
  const a = jinfo(j);
  if (a.dir === 'in' && K.cableInto(patch, a.id, a.port)) { snapshot(); K.disconnect(patch, [a.id, a.port]); bump(); msg('線を外しました。', false, true); return; }
  arm(j);
}
rack.addEventListener('pointerdown', (e) => {
  const j = e.target.closest('.jk'); if (!j) { if (armed && !e.target.closest('.dial,select,input,button,.pad')) { disarm(); msg(''); } return; }
  e.preventDefault(); press = { j, x: e.clientX, y: e.clientY, moved: false, id: e.pointerId }; j.setPointerCapture(e.pointerId);
});
rack.addEventListener('pointermove', (e) => {
  if (!press || e.pointerId !== press.id) return;
  if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) return;
  press.moved = true;
  const wr = wrap.getBoundingClientRect();
  if (!tempLine) { tempLine = document.createElementNS(NS, 'path'); tempLine.setAttribute('stroke', 'var(--hot)'); tempLine.setAttribute('stroke-width', 3); tempLine.setAttribute('stroke-dasharray', '6 5'); svg.append(tempLine); }
  tempLine.setAttribute('d', cablePath(center(press.j, wr), { x: e.clientX - wr.left, y: e.clientY - wr.top }));
});
const pressEnd = (e) => {
  if (!press || e.pointerId !== press.id) return;
  const p = press; press = null;
  if (tempLine) { tempLine.remove(); tempLine = null; }
  if (p.moved) { const t = document.elementFromPoint(e.clientX, e.clientY)?.closest('.jk'); if (t && t !== p.j) { disarm(); if (!tryConnect(p.j, t)) msg('その二つはつなげません（画像と制御は別の線です）。'); } }
  else tapJack(p.j);
};
rack.addEventListener('pointerup', pressEnd); rack.addEventListener('pointercancel', pressEnd);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && armed) { disarm(); msg(''); } });

// ---------- cue: listen to one module on the screen ----------
function cue(id) {
  S.cue = S.cue === id ? null : id; comp = null; dirty = true;
  rack.querySelectorAll('.mod').forEach((el) => el.classList.toggle('cue', +el.dataset.id === S.cue));
  rack.querySelectorAll('.cueB').forEach((b) => b.setAttribute('aria-pressed', String(+b.closest('.mod').dataset.id === S.cue)));
  const t = $('cueTag'); t.hidden = S.cue == null; if (S.cue != null) t.textContent = `${label(K.mod(patch, S.cue))}を聴いています`;
}

// ---------- palette, examples, dice ----------
function snapshot() { undoPatch = JSON.parse(JSON.stringify(patch)); }
$('undo').addEventListener('click', () => { if (!undoPatch) return; const p = undoPatch; undoPatch = null; patch = p; rt = { state: {}, out: {}, eff: {} }; S.cue = null; cue(null); bump(); msg('元に戻しました。'); });
function loadPatch(p, text) { snapshot(); patch = p; rt = { state: {}, out: {}, eff: {} }; S.cue = null; cue(null); bump(); msg(text, false, true); }
function buildPalette() {
  const pal = $('palette'); pal.textContent = '';
  for (const [cat, name] of K.CATS) {
    const list = Object.values(D).filter((d) => d.cat === cat); if (!list.length) continue;
    pal.append(h('h3', {}, name));
    for (const d of list) pal.append(h('button', { type: 'button', style: `--k:var(--${cat})`, onclick: () => {
      if (d.single && patch.mods.some((m) => m.type === d.type)) { msg('出力は一つだけです。'); return; }
      snapshot(); const m = K.newModule(patch, d.type); bump(); togglePalette(false);
      const el = rack.querySelector(`.mod[data-id="${m.id}"]`); if (el) { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); el.classList.add('flash'); }
      msg(`${label(m)}を足しました。端子を押して線をつないでください。`, false, true);
    } }, h('b', {}, d.k), h('span', {}, d.desc)));
  }
}
function togglePalette(on) { const p = $('palette'); p.hidden = on === undefined ? !p.hidden : !on; $('addBtn').setAttribute('aria-expanded', String(!p.hidden)); }
$('addBtn').addEventListener('click', () => togglePalette());
$('clearBtn').addEventListener('click', () => { const p = { mods: [], cables: [] }; K.newModule(p, 'out'); loadPatch(p, '全部外しました。＋ 部品を足すから組み直せます。'); });
for (const pr of K.PRESETS) $('presets').append(h('button', { type: 'button', title: pr.desc, onclick: () => loadPatch(K.preset(pr.id, avail()), `例「${pr.n}」：${pr.desc}`) }, pr.n));
$('rollPatch').addEventListener('click', () => { const { patch: p, desc } = K.dice(Math.random, avail()); loadPatch(p, '振りました。' + desc + '。'); });
$('rollKnobs').addEventListener('click', () => {
  snapshot(); const R = Math.random;
  for (const m of patch.mods) for (const pd of D[m.type].params) {
    if (m.type === 'src' && pd.id === 'which') continue;
    if (pd.choice) { if (R() < .3) m.p[pd.id] = Math.floor(R() * pd.choice.length) / Math.max(1, pd.choice.length - 1); }
    else m.p[pd.id] = clamp(pd.d + (R() - .5) * .8, 0, 1);
  }
  for (const c of patch.cables) if (c.to[1].startsWith('p:')) c.amt = clamp(c.amt + (R() - .5) * .5, -1, 1);
  bump(); msg('配線はそのままで、つまみだけ振りました。', false, true);
});

// ---------- transport and saving ----------
function setPlaying(p) {
  S.playing = p; const b = $('play'); b.setAttribute('aria-pressed', String(p)); b.textContent = p ? '一時停止' : '再生';
  for (const s of E.slots) if (s.el && s.el.tagName === 'VIDEO') { if (p) s.el.play().catch(() => {}); else s.el.pause(); }
}
$('play').addEventListener('click', () => setPlaying(!S.playing));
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
$('still').addEventListener('click', () => cv.toBlob((b) => { if (b) deliver(`kairo-${stamp()}.png`, b); else msg('静止画を作れませんでした。', true); }, 'image/png'));
function pickMime() { if (!window.MediaRecorder || !cv.captureStream) return null; for (const m of ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {} } return ''; }
const mime = pickMime();
let rec = null, recChunks = [], recStart = 0;
$('rec').addEventListener('click', () => {
  if (rec) { rec.stop(); return; }
  if (mime === null) { msg('このブラウザは録画に対応していません。', true); return; }
  const stream = cv.captureStream(30), [W] = E.size;
  try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: W >= 1000 ? 12e6 : 8e6 } : { videoBitsPerSecond: 8e6 }); } catch (e) { msg('録画を始められませんでした：' + e.message, true); rec = null; return; }
  recChunks = []; const r = rec;
  r.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  r.onstop = () => { stream.getTracks().forEach((t) => t.stop()); const type = r.mimeType || mime || 'video/webm', blob = new Blob(recChunks, { type }); rec = null; recChunks = [];
    $('rec').setAttribute('aria-pressed', 'false'); $('recLabel').textContent = '録画'; $('recBadge').hidden = true;
    if (blob.size) deliver(`kairo-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`, blob); else msg('録画が空でした。', true); };
  r.start(500); recStart = performance.now();
  $('rec').setAttribute('aria-pressed', 'true'); $('recLabel').textContent = '止めて保存'; $('recBadge').hidden = false;
});

// ---------- scopes only for panels on screen ----------
const visible = new Set();
const io = new IntersectionObserver((es) => { for (const e of es) { const id = +e.target.dataset.id; if (e.isIntersecting) visible.add(id); else visible.delete(id); } });
function observeScopes() { io.disconnect(); visible.clear(); rack.querySelectorAll('.mod').forEach((el) => io.observe(el)); }

// ---------- the loop ----------
let last = performance.now(), clock = 0, fpsN = 0, fpsT = 0, fps = 0, roT = 0, thT = 0, trT = 0;
function stepFor(id) {
  const m = K.mod(patch, id), d = D[m.type], e = rt.eff[id] || m.p;
  const P = new Float32Array(12); d.params.forEach((pd, k) => { if (k < 12) P[k] = e[pd.id]; });
  const ins = [null, null, null, null]; let k = 0;
  for (const port of d.ins) { if (port.t !== 'img') continue; const c = K.cableInto(patch, id, port.id); ins[k++] = c ? { id: c.from[0], back: comp.back.has(c) } : null; }
  const s = rt.state[id] || (rt.state[id] = {}), flags = {};
  let which = 0;
  if (m.type === 'src') {
    const g = K.gateIn(patch, rt, m, 'hold'); flags.hold = !!s.latch || (g != null && g > .5);
    which = K.choiceIndex(d.params[0], e.which); if (!E.slots[which].el) { const f = E.slots.findIndex((x) => x.el); if (f >= 0) which = f; }
  }
  if (d.flow) { const g = K.gateIn(patch, rt, m, 'rf'), edge = g != null && g > .5 && !(s.lg > .5); s.lg = g;
    const auto = e.auto > .02 && clock - (s.lastRf || 0) > .4 + (1 - e.auto) * 8;
    flags.refresh = edge || !!s.btn || auto; if (flags.refresh) { s.lastRf = clock; s.btn = false; } }
  if (d.rd) { const g = K.gateIn(patch, rt, m, 'rs'), edge = g != null && g > .5 && !(s.lg > .5); s.lg = g; flags.reset = edge || !!s.btn; s.btn = false; }
  return { id, type: m.type, def: d, P, ins, prev: comp.prevNeeded.has(id), flags, seed: m.seed, which, started: !!s.started };
}
function tick(now, dtFixed) {
  // never negative: the clock a caller passes in can be behind the one used last
  const dt = dtFixed ?? clamp((now - last) / 1000, 0, .1); last = Math.max(last, now);
  if (S.playing) clock += dt;
  for (let i = 0; i < 3; i++) { const s = E.slots[i]; if (s.el && s.el._poll && !s.el.paused) s.fresh = true; }
  K.runControls(patch, rt, S.playing ? dt : 0);
  const any = E.slots.some((s) => s.el);
  if (any && (S.playing || dirty)) {
    if (!comp) comp = K.compile(patch, S.cue);
    const steps = comp.order.map(stepFor);
    const outMod = patch.mods.find((m) => m.type === 'out');
    const follows = patch.mods.filter((m) => m.type === 'follow').map((m) => { const c = K.cableInto(patch, m.id, 'img'); return c ? { id: m.id, src: c.from[0] } : null; }).filter(Boolean);
    const wantThumbs = now - thT > 250; if (wantThumbs) thT = now;
    const res = E.render({ time: clock, steps, all: patch.mods.map((m) => m.id), show: S.cue != null && K.mod(patch, S.cue) ? S.cue : outMod ? outMod.id : null, follows,
      thumbs: wantThumbs ? comp.order.filter((id) => visible.has(id)) : [], tw: 120 });
    for (const st of steps) (rt.state[st.id] || (rt.state[st.id] = {})).started = true;
    for (const id in res.follows) { const px = res.follows[id], s = rt.state[id] || (rt.state[id] = {}), m = K.mod(patch, +id), zone = Math.round((rt.eff[id] || m.p).zone * 5);
      const inZone = (x, y) => zone === 0 || (zone === 1 && x > 0 && x < 3 && y > 0 && y < 3) || (zone === 2 && y >= 2) || (zone === 3 && y < 2) || (zone === 4 && x < 2) || (zone === 5 && x >= 2);
      let l = 0, mo = 0, n = 0; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { if (!inZone(x, y)) continue; const o = (y * 4 + x) * 4, v = (.2126 * px[o] + .7152 * px[o + 1] + .0722 * px[o + 2]) / 255; l += v; if (s.prevPx) mo += Math.abs(v - s.prevPx[y * 4 + x]); n++; }
      s.prevPx = Array.from({ length: 16 }, (_, k) => (.2126 * px[k * 4] + .7152 * px[k * 4 + 1] + .0722 * px[k * 4 + 2]) / 255);
      s.read = { lum: l / Math.max(1, n), motion: mo / Math.max(1, n) }; }
    for (const id in res.thumbs) { const r = refs.get(+id); if (!r || !r.scope) continue; const t = res.thumbs[id]; if (r.scope.width !== t.w || r.scope.height !== t.h) { r.scope.width = t.w; r.scope.height = t.h; } r.scope.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.px.buffer), t.w, t.h), 0, 0); }
    dirty = false;
  }
  // traces, modulation needles, the sequencer's current step
  rt.hist = rt.hist || {};
  for (const m of patch.mods) {
    const d = D[m.type]; if (d.cat !== 'ctl') continue;
    const o = rt.out[m.id] || {}, hs = rt.hist[m.id] || (rt.hist[m.id] = d.outs.map(() => new Float32Array(120)));
    d.outs.forEach((p, k) => { hs[k].copyWithin(0, 1); hs[k][119] = o[p.id] ?? 0; });
  }
  if (now - trT > 50) {
    trT = now;
    for (const m of patch.mods) {
      const r = refs.get(m.id), d = D[m.type]; if (!r || !visible.has(m.id)) continue;
      if (r.trace) { const g = r.trace.getContext('2d'), W = r.trace.width, Ht = r.trace.height, hs = rt.hist[m.id]; g.fillStyle = '#1d1c19'; g.fillRect(0, 0, W, Ht);
        hs.forEach((a, k) => { g.strokeStyle = ['#f2b13a', '#7fc6e8', '#e87fb5'][k % 3]; g.lineWidth = 1.5; g.beginPath(); for (let i = 0; i < 120; i++) { const x = i / 119 * W, y = Ht - 2 - a[i] * (Ht - 4); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }); }
      if (m.type === 'seq' && r.steps.length) { const st = (rt.out[m.id] || {}).step; r.steps.forEach((el, k) => el.classList.toggle('now', k === st)); }
      for (const pid in r.dials) { const dd = r.dials[pid]; if (dd.dial.classList.contains('cvon')) dd.dial.style.setProperty('--e', ((rt.eff[m.id] || m.p)[pid] ?? 0).toFixed(3)); }
      if (r.pad && Math.round(m.p.latch) === 0 && !(rt.state[m.id] || {}).gate) r.pad.classList.remove('down');
    }
  }
  fpsN++; fpsT += dt; if (fpsT > .5) { fps = fpsN / fpsT; fpsN = 0; fpsT = 0; }
  if (now - roT > 300) {
    roT = now; const [W, H] = E.size, c = comp || K.compile(patch, S.cue);
    $('readout').textContent = `${W}×${H} · 部品 ${patch.mods.length} · 線 ${patch.cables.length} · 帰還 ${c.back.size} · ${fps.toFixed(0)} fps${E.half ? '' : ' · 浮動小数の描画なし（増殖が粗くなります）'}`;
    if (rec) { const s = Math.floor((now - recStart) / 1000); $('recTime').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  }
}
function loop(now) { try { tick(now); } catch (e) { console.error(e); } requestAnimationFrame(loop); }

cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); msg('描画が止まりました（GPU の都合）。ページを読み込み直してください。', true); });
buildSlots(); buildPalette(); buildRack(); applySize(); refresh();
if (mime === null) $('rec').title = 'このブラウザは録画に対応していません';
requestAnimationFrame(loop);

// handle for the offline tests (tools/test.js)
window.__kairo = { K, E, S, get rt() { return rt; }, get patch() { return patch; }, loadPatch, bump, cue, tick: (dt) => tick(performance.now(), dt), setPlaying, get clock() { return clock; } };
})();
