// Shikake numbers: where the decisions come from instead of a random generator.
// Digits of π, e, √2 and φ (exact, computed with BigInt), Champernowne's
// counting string, the Thue–Morse and Fibonacci words, primes, a
// low-discrepancy sequence, the Hilbert curve, and permutations of four.
// Everything here is deterministic: the same numbers give the same picture.

function ShikakeNumbers() {
  const cache = {};
  // fixed-point arctan(1/x) * 10^n (Machin)
  function atanInv(x, one) { const xx = x * x; let term = one / x, sum = term, k = 1n, sign = -1n; while (term !== 0n) { term /= xx; const t = term / (2n * k + 1n); if (t === 0n) break; sum += sign * t; sign = -sign; k++; } return sum; }
  function isqrt(n) { if (n < 2n) return n; let x = BigInt(Math.floor(Math.sqrt(Number(n.toString().slice(0, 15))))) * 10n ** BigInt(Math.max(0, Math.floor((n.toString().length - 15) / 2))); if (x === 0n) x = 1n; for (;;) { const y = (x + n / x) >> 1n; if (y >= x - 1n && y <= x + 1n) { let r = y; while (r * r > n) r--; while ((r + 1n) * (r + 1n) <= n) r++; return r; } x = y; } }
  function digits(name, n) {
    const key = name + ':' + n; if (cache[key]) return cache[key];
    for (const k in cache) if (k.startsWith(name + ':') && +k.split(':')[1] >= n) return cache[k].slice(0, n);
    const g = 12n, N = BigInt(n) + g, one = 10n ** N;
    let v;
    if (name === 'pi') v = 4n * (4n * atanInv(5n, one) - atanInv(239n, one));
    else if (name === 'e') { v = 0n; let t = one, k = 1n; while (t !== 0n) { v += t; t /= k; k++; } }
    else if (name === 'sqrt2') v = isqrt(2n * one * one);
    else if (name === 'phi') v = (one + isqrt(5n * one * one)) / 2n;
    const s = v.toString();
    const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = s.charCodeAt(i) - 48;
    cache[key] = out; return out;
  }
  const popcount = (x) => { let c = 0; while (x) { c += x & 1; x >>>= 1; } return c; };
  const PHI = (1 + Math.sqrt(5)) / 2;
  let sieve = null;
  function isPrime(n) { if (!sieve || sieve.length <= n) { const m = Math.max(n + 1, 20000), s = new Uint8Array(m).fill(1); s[0] = s[1] = 0; for (let i = 2; i * i < m; i++) if (s[i]) for (let j = i * i; j < m; j += i) s[j] = 0; sieve = s; } return sieve[n] === 1; }
  function champernowne(n) { let s = ''; for (let k = 0; s.length < n; k++) s += k; return Uint8Array.from(s.slice(0, n), (c) => c.charCodeAt(0) - 48); }

  // a stream of n values 0..9 (or 0/1 for the binary words) from a named source
  const STREAMS = [['pi', '円周率 π'], ['e', 'ネイピア数 e'], ['sqrt2', '√2'], ['phi', '黄金比 φ'], ['champ', 'チャンパーノウン数'], ['thue', 'トゥエ＝モース列'], ['fib', 'フィボナッチ語'], ['prime', '素数かどうか'], ['image', '画像自身の明暗']];
  function stream(name, n, offset = 0, img = null) {
    const m = n + offset;
    let a;
    if (['pi', 'e', 'sqrt2', 'phi'].includes(name)) a = digits(name, m + 1).slice(1);
    else if (name === 'champ') a = champernowne(m);
    else if (name === 'thue') a = Uint8Array.from({ length: m }, (_, i) => popcount(i) & 1);
    else if (name === 'fib') a = Uint8Array.from({ length: m }, (_, i) => 2 + Math.floor((i + 1) * PHI) - Math.floor((i + 2) * PHI) === 0 ? 0 : 1);
    else if (name === 'prime') a = Uint8Array.from({ length: m }, (_, i) => isPrime(i + 1) ? 1 : 0);
    else if (name === 'image' && img) a = Uint8Array.from({ length: m }, (_, i) => Math.min(9, Math.floor(img[i % img.length] * 10)));
    else a = new Uint8Array(m);
    return a.slice(offset, offset + n);
  }
  const binary = (name) => name === 'thue' || name === 'fib' || name === 'prime';

  // the order in which cells of a cols x rows grid are read
  const ORDERS = [['rows', '行（左→右）'], ['snake', '蛇行'], ['cols', '列（上→下）'], ['diag', '斜め'], ['hilbert', 'ヒルベルト曲線']];
  function hilbertD2xy(n, d) { let rx, ry, t = d, x = 0, y = 0; for (let s = 1; s < n; s *= 2) { rx = 1 & (t / 2); ry = 1 & (t ^ rx); if (ry === 0) { if (rx === 1) { x = s - 1 - x; y = s - 1 - y; } const tmp = x; x = y; y = tmp; } x += s * rx; y += s * ry; t = Math.floor(t / 4); } return [x, y]; }
  function order(name, cols, rows) {
    const out = [];
    if (name === 'snake') for (let y = 0; y < rows; y++) for (let k = 0; k < cols; k++) out.push([y % 2 ? cols - 1 - k : k, y]);
    else if (name === 'cols') for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) out.push([x, y]);
    else if (name === 'diag') for (let s = 0; s < cols + rows - 1; s++) for (let y = 0; y < rows; y++) { const x = s - y; if (x >= 0 && x < cols) out.push([x, y]); }
    else if (name === 'hilbert') { let n = 1; while (n < Math.max(cols, rows)) n *= 2; for (let d = 0; d < n * n; d++) { const [x, y] = hilbertD2xy(n, d); if (x < cols && y < rows) out.push([x, y]); } }
    else for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) out.push([x, y]);
    return out;
  }

  // R2 low-discrepancy sequence: evenly spread, never random
  const G = 1.32471795724474602596;
  const r2 = (i) => [(.5 + i / G) % 1, (.5 + i / (G * G)) % 1];
  const frac = (x) => x - Math.floor(x);

  // the 24 orderings of four quadrants, as images of positions 0..3 (TL, TR, BL, BR)
  const PERMS = [];
  (function gen(a, rest) { if (!rest.length) { PERMS.push(a); return; } rest.forEach((v, i) => gen([...a, v], rest.filter((_, j) => j !== i))); })([], [0, 1, 2, 3]);
  const permName = (p) => '1234→' + p.map((v) => v + 1).join('');

  return { digits, stream, STREAMS, binary, order, ORDERS, hilbertD2xy, r2, frac, PERMS, permName, isPrime, PHI };
}
if (typeof module !== 'undefined') module.exports = ShikakeNumbers;
