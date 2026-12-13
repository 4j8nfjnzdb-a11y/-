// Offline tests for the Orikaeshi DSP. Usage: node tools/test.js
const D = require('../src/dsp.js')();
const SR = 48000;
const results = [];
const test = (label, ok, info) => results.push([ok ? 'ok  ' : 'FAIL', label, info]);

// strongest frequencies of the last 8192 samples
function peaks(sig, count = 3) {
  const N = 8192, fft = D.makeFFT(N), re = new Float64Array(N), im = new Float64Array(N);
  for (let n = 0; n < N; n++) re[n] = sig[sig.length - N + n] * (0.5 - 0.5 * Math.cos(2 * Math.PI * n / N));
  fft(re, im, false);
  const m = []; for (let k = 1; k < N / 2; k++) m.push([Math.hypot(re[k], im[k]), k * SR / N]);
  m.sort((a, b) => b[0] - a[0]);
  const out = []; for (const [a, f] of m) { if (out.every(o => Math.abs(o.f - f) > 40)) out.push({ f, a }); if (out.length >= count) break; }
  return out.map(o => ({ f: o.f, db: 20 * Math.log10(o.a / out[0].a) }));
}
const rms = (a, from = 0) => { let s = 0; for (let i = from; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / (a.length - from)); };

// --- the morph moves mass instead of mixing it ---
function morphSines(t, geo, fa = 440, fb = 1320) {
  const S = new D.Spectral(SR), n = SR, out = new Float64Array(n), P = { t, spread: 0, steer: 0, geo };
  for (let i = 0; i < n; i++) { S.tick(0.3 * Math.sin(2 * Math.PI * fa * i / SR), 0.3 * Math.sin(2 * Math.PI * fb * i / SR), P); out[i] = S.o[0]; }
  return out;
}
for (const [t, geo, want, label] of [
  [0, 1, 440, 'at 0 it is A'], [1, 1, 1320, 'at 1 it is B'],
  [0.5, 1, Math.sqrt(440 * 1320), 'halfway on the log axis is the geometric mean, one peak'],
  [0.5, 0, 880, 'halfway on the linear axis is the arithmetic mean, one peak'],
  [-1, 1, 440 * 440 / 1320, 'at -1 it overshoots past A'],
]) {
  const o = morphSines(t, geo), p = peaks(o);
  const near = Math.abs(p[0].f - want) < 12, alone = p.length < 2 || p[1].db < -30;
  test(`morph ${label} (t ${t}, ${geo ? 'log' : 'linear'})`, near && alone, `peak ${p[0].f.toFixed(0)} Hz (want ${want.toFixed(0)}), next ${p[1] ? p[1].db.toFixed(0) + ' dB' : '-'}`);
}
{
  const o = morphSines(0.5, 1), p = peaks(o, 6);
  const at = f => { const q = p.find(x => Math.abs(x.f - f) < 15); return q ? q.db : -99; };
  test('halfway there is no trace of the two ends (not a crossfade)', at(440) < -30 && at(1320) < -30, `440 Hz ${at(440).toFixed(0)} dB, 1320 Hz ${at(1320).toFixed(0)} dB`);
  const r = rms(o, SR / 2);
  test('loudness holds through the morph', r > 0.17 && r < 0.25, `rms ${r.toFixed(3)} (sources 0.212)`);
}

// --- the loop: fixed point, oscillation, irregular ---
function loopOut(p, sec = 2.5) {
  const L = new D.Loop(SR, 0.013), q = { tauS: p.tau * SR / 1000, g: p.gain, ph: p.bias, warp: p.warp || 0, a: 1 - Math.exp(-2 * Math.PI * p.band / SR) };
  L.tau = q.tauS; L.g = q.g; L.ph = q.ph; L.a = q.a; L.wp = q.warp;
  const n = SR * sec, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = L.tick(0, q, 0.001); return o;
}
function periodicity(o) {
  const s = o.subarray(o.length - 12000), N = 6000; let best = 0;
  for (let L = 20; L < 4800; L++) { let c = 0, e1 = 0, e2 = 0; for (let i = 0; i < N; i++) { c += s[i] * s[i + L]; e1 += s[i] * s[i]; e2 += s[i + L] * s[i + L]; } const v = c / Math.sqrt(e1 * e2 + 1e-20); if (v > best) best = v; }
  return best;
}
{
  const base = { tau: 3.1, bias: 0.35, band: 2600 };
  const dead = loopOut({ ...base, gain: 1.2 }), per = loopOut({ ...base, gain: 2.2 }), irr = loopOut({ ...D.LOOP_A });
  test('low gain: the loop settles on a fixed point (silence)', rms(dead, SR) < 1e-3, `rms ${rms(dead, SR).toExponential(1)}`);
  const pp = periodicity(per), pi = periodicity(irr);
  test('gain 2.2: a periodic oscillation', rms(per, SR) > 0.05 && pp > 0.97, `rms ${rms(per, SR).toFixed(3)}, self-similarity ${pp.toFixed(3)}`);
  test('default A: sounding but not periodic', rms(irr, SR) > 0.05 && pi < 0.8, `rms ${rms(irr, SR).toFixed(3)}, self-similarity ${pi.toFixed(3)}`);
  const ib = loopOut({ ...D.LOOP_B });
  test('default B: sounding but not periodic', rms(ib, SR) > 0.05 && periodicity(ib) < 0.8, `rms ${rms(ib, SR).toFixed(3)}, self-similarity ${periodicity(ib).toFixed(3)}`);
}

// --- whole engine ---
function render(set, sec = 6) {
  const e = new D.Engine(SR); e.handle({ t: 'run', v: true }); if (set) e.handle({ t: 'set', v: set });
  const B = 128, L = new Float32Array(B), R = new Float32Array(B), out = new Float32Array(sec * SR);
  let nan = 0, pk = 0, s = 0, c = 0; const t0 = Date.now();
  for (let k = 0; k < sec * SR / B; k++) {
    e.render(L, R, B);
    for (let i = 0; i < B; i++) { if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) nan++; pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); if (k * B > SR) { s += L[i] * L[i] + R[i] * R[i]; c += 2; } out[k * B + i] = L[i]; }
    if (k % 12 === 0) e.status();
  }
  return { nan, pk, rms: Math.sqrt(s / c), ms: Date.now() - t0, out, e };
}
{
  const r = render(null, 10);
  test('defaults: sound, no NaN, under the ceiling', r.nan === 0 && r.rms > 0.05 && r.pk < 0.95, `rms ${r.rms.toFixed(3)}, peak ${r.pk.toFixed(2)}`);
  test('runs well under real time', r.ms < 10000 * 0.25, `${r.ms} ms for 10 s`);
  const st = r.e.status();
  test('status carries quantiles, spectra and portraits', st.qA && st.qA.length === 64 && st.bO.length === 96 && st.pa.length === 2048, `dist ${st.dist.toFixed(2)} oct`);
  const a = render(null, 2).out, b = render(null, 2).out; let same = true; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { same = false; break; }
  test('deterministic: no random numbers anywhere', same, '');
  const x = render({ a: { gain: 14, warp: 2, tau: 0.05, band: 20000 }, b: { gain: 14, warp: 2, tau: 800, band: 20 }, m: { reentry: 2, couple: 1, steer: 1, t: -1, spread: 1 } }, 8);
  test('every fader at an extreme: still bounded', x.nan === 0 && x.pk < 1, `rms ${x.rms.toFixed(3)}, peak ${x.pk.toFixed(2)}`);
  const re = render({ m: { reentry: 1.2 } }, 6), base = render(null, 6);
  let diff = 0; for (let i = SR; i < base.out.length; i++) diff += (re.out[i] - base.out[i]) ** 2;
  test('reentry changes the loops (the morph is inside the recursion)', Math.sqrt(diff / (base.out.length - SR)) > 0.02, `rms difference ${Math.sqrt(diff / (base.out.length - SR)).toFixed(3)}`);
  const sp = render({ m: { spread: 0.4 } }, 4); let lr = 0; { const e = sp.e; const L = new Float32Array(128), R = new Float32Array(128); for (let k = 0; k < 200; k++) { e.render(L, R, 128); for (let i = 0; i < 128; i++) lr += (L[i] - R[i]) ** 2; } }
  test('spread opens left and right', lr > 1, `L-R energy ${lr.toFixed(1)}`);
}
{
  const e = new D.Engine(SR), L = new Float32Array(128), R = new Float32Array(128);
  e.render(L, R, 128); test('stopped engine is silent and idle', L.every(v => v === 0), '');
}

let fail = 0;
for (const [s, l, i] of results) { console.log(s, l, i ? `— ${i}` : ''); if (s === 'FAIL') fail++; }
console.log(fail ? `${fail} failed` : `all ${results.length} passed`);
process.exit(fail ? 1 : 0);
