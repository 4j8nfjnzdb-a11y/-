// Uchikomi engine: one persistent sheet, changed only where it is hit.
//
// Each operation is a single pass that leaves the sheet untouched outside a
// local, ragged region. Edges clamp: nothing outside the page is ever
// mirrored back in. Snapshots before each hit make undo exact.

function UchiEngine(cv) {
  const gl = cv.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
  if (!gl) return null;

  const VS = `#version 300 es
in vec2 aPos; out vec2 vUv;
void main(){ vUv = aPos*.5+.5; gl_Position = vec4(aPos,0.,1.); }`;
  const COMMON = `
float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i=0;i<4;i++) { s += a*vnoise(p); p = p*2.03+17.1; a *= .5; } return s/.9375; }
mat2 rot(float a){ return mat2(cos(a),sin(a),-sin(a),cos(a)); }`;

  // a blank sheet: paper with a little fibre, black, or a source
  const FS_SHEET = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform int uKind; uniform vec3 uPaper; uniform sampler2D uSrc; uniform vec4 uXF; uniform float uLod; uniform vec2 uRes;
${COMMON}
void main(){
  if (uKind==1) { o = vec4(vec3(.035),1.); return; }
  if (uKind==2) { o = vec4(textureLod(uSrc, vUv*uXF.xy+uXF.zw, uLod).rgb,1.); return; }
  vec2 p = vUv*uRes;
  float f = fbm(p*vec2(.02,.08))*.5 + vnoise(p*.7)*.5;
  o = vec4(uPaper*(.965+.05*f),1.);
}`;

  const FS_OP = `#version 300 es
precision highp float; precision highp int;
in vec2 vUv; out vec4 o;
uniform sampler2D uSheet, uSrc, uUnder;
uniform vec2 uRes; uniform float uAsp;
uniform vec2 uC; uniform float uTh; uniform vec2 uHalf; uniform int uShape, uOp, uUnderKind, uSrcPlace;
uniform float uK, uSeed, uSrcS, uSrcAsp, uSrcLod; uniform vec4 uP; uniform vec2 uSrcC;
uniform vec4 uXF, uXU; uniform vec3 uPaper;
${COMMON}
vec2 toQ(vec2 uv){ return rot(-uTh)*((uv-uC)*vec2(uAsp,1.)); }
vec2 toUv(vec2 q){ return uC+(rot(uTh)*q)*vec2(1./uAsp,1.); }
vec3 S(vec2 uv){ return textureLod(uSheet, uv, 0.).rgb; }
float sdBox(vec2 p, vec2 b){ vec2 d = abs(p)-b; return length(max(d,0.))+min(max(d.x,d.y),0.); }
// the region of a hit: ragged, never a clean circle
float maskAt(vec2 q){
  vec2 n = q/uHalf; float px = 1.5/uRes.y;
  if (uShape==1) { float r = length(n)+(fbm(n*2.1+uSeed*7.)-.5)*.6; return 1.-smoothstep(.78,1.,r); }
  if (uShape==3) { float w = uHalf.y*(1.-pow(clamp(abs(n.x),0.,1.),1.6))*(.75+.5*vnoise(vec2(q.x*30.,uSeed)));
    float d = max(abs(q.y)-w, abs(q.x)-uHalf.x) + (vnoise(q*260.+uSeed)-.5)*px*3.; return 1.-smoothstep(-px, px, d); }
  float rough = uShape==2 ? .35 : 1.;
  float d = sdBox(q, uHalf) + (fbm(q*55.+uSeed*9.)-.5)*.03*rough + (vnoise(q*420.+uSeed)-.5)*.004;
  return 1.-smoothstep(-px, px, d);
}
vec3 under(vec2 uv){
  if (uUnderKind==1) return vec3(.035);
  if (uUnderKind==2) return textureLod(uUnder, uv*uXU.xy+uXU.zw, 0.).rgb;
  return uPaper*(.95+.06*vnoise(uv*uRes*.6));
}
vec3 srcAt(vec2 uv, vec2 q){
  if (uSrcPlace==1) return textureLod(uSrc, uv*uXF.xy+uXF.zw, uSrcLod).rgb;
  return textureLod(uSrc, uSrcC + q*vec2(1./uSrcAsp,1.)*uSrcS, uSrcLod).rgb;
}
void main(){
  vec2 uv = vUv; vec3 base = S(uv), col = base;
  vec2 q = toQ(uv);
  if (abs(q.x) > uHalf.x*1.5+.06 || abs(q.y) > uHalf.y*1.5+.06) { o = vec4(base,1.); return; }
  float m = maskAt(q);
  vec2 sh = vec2(.006,-.009);
  if (uOp==0) {                       // stamp a cut piece, with its shadow
    float ms = maskAt(toQ(uv - sh*vec2(1./uAsp,1.)*(.4+uP.x)));
    col *= 1.-ms*(1.-m)*uP.x*.5;
    col = mix(col, srcAt(uv,q), m*uK);
  } else if (uOp==1) {                // tear and slide
    float t = (fbm(vec2(q.x*7.+uSeed*3.,uSeed))-.5)*uHalf.y*.6;
    vec2 shift = vec2((uP.x-.5)*uHalf.x*.9, uP.y*uHalf.y*.6);
    if (m>0.) {
      if (q.y > t) {
        vec2 qs = q-shift; float ts = (fbm(vec2(qs.x*7.+uSeed*3.,uSeed))-.5)*uHalf.y*.6;
        float e = qs.y-ts;
        col = e>0. ? S(toUv(qs)) : under(uv);
        float fib = e>0. ? 1.-smoothstep(0., .003+.007*vnoise(vec2(qs.x*240.,uSeed)), e) : 0.;
        col = mix(col, uPaper*1.03, fib*.9);
        float sd = smoothstep(.0,.012,-e)*(1.-smoothstep(.012,.03,-e));
        col *= 1.-sd*.25;
      } else { float e = t-q.y; col = mix(col, uPaper, (1.-smoothstep(0., .002+.004*vnoise(vec2(q.x*260.,uSeed+3.)), e))*.7); }
      col = mix(base, col, m);
    }
  } else if (uOp==2) {                // drag along the direction
    vec2 n = q/uHalf; float f = exp(-dot(n,n)*1.6)*smoothstep(0.,.3,m+.3*exp(-dot(n,n)*3.));
    vec2 dir = rot(uTh)*vec2(1.,0.)*vec2(1./uAsp,1.);
    float reach = uHalf.x*(.4+uP.x*1.6)*uK;
    vec3 acc = vec3(0.); float w = 0.;
    for (int i=0;i<10;i++) { float s = float(i)/9., ww = mix(1., exp(-s*3.), uP.y); acc += S(uv-dir*reach*f*(.25+.75*s))*ww; w += ww; }
    col = mix(base, acc/w, clamp(f*2.,0.,1.));
  } else if (uOp==3) {                // scrape rows
    float rowH = mix(1.5,16.,uP.x)/uRes.y, row = floor(q.y/rowH);
    float h1 = hash12(vec2(row,uSeed)), x0 = (hash12(vec2(row,uSeed+7.))*1.6-.9)*uHalf.x;
    if (m>0. && h1<uP.y && q.x>x0) col = mix(base, S(toUv(vec2(x0,(row+.5)*rowH))), m*uK);
  } else if (uOp==4) {                // stutter: one slice, repeated
    float w = mix(.015,.35,uP.x)*uHalf.x*2., x0 = -uHalf.x*(.9-.5*hash12(vec2(uSeed,1.)));
    if (m>0. && q.x>x0) { float k = floor((q.x-x0)/w), xs = x0+mod(q.x-x0,w);
      vec3 rc = S(toUv(vec2(xs, q.y-k*uP.z*.004*sign(hash12(vec2(uSeed,4.))-.5))));
      col = mix(base, rc, m*uK*pow(1.-uP.y*.6, k)); }
  } else if (uOp==5) {                // stretch from a point on
    float x0 = (hash12(vec2(uSeed,2.))-.65)*uHalf.x, s = 1.+uP.x*uP.x*12.;
    if (m>0. && q.x>x0) col = mix(base, S(toUv(vec2(x0+(q.x-x0)/s, q.y))), m*uK);
  } else if (uOp==6) {                // burn a piece in
    vec3 sc = srcAt(uv,q); int bm = int(uP.x*3.+.5);
    vec3 b = bm==0 ? 1.-(1.-base)*(1.-sc) : bm==1 ? base*sc*1.15 : bm==2 ? abs(base-sc) : max(base,sc);
    col = mix(base, b, m*uK);
  } else if (uOp==7) {                // crush into tilted cells
    float cs = mix(3.,44.,uP.x*uP.x)/uRes.y; vec2 cell = (floor(q/cs)+.5)*cs;
    vec3 c = S(toUv(cell)); float lv = mix(12.,2.,uP.y); c = floor(c*lv+.5)/lv;
    col = mix(base, c, m*uK);
  } else if (uOp==8) {                // punch a hole: the source shows through in place
    float ms = maskAt(toQ(uv + sh*vec2(1./uAsp,1.)*.8));
    vec3 hole = srcAt(uv,q)*(1.-(1.-ms)*uP.x*.45);
    col = mix(base, hole, m);
  } else if (uOp==9) {                // bleed like wet paper
    vec2 j = (vec2(fbm(q*24.+uSeed), fbm(q*24.+uSeed+5.))-.5)*.02*(.3+uP.x);
    vec3 bl = textureLod(uSheet, uv+j, 1.+uP.x*3.5).rgb;
    vec2 n = q/uHalf; float r = length(n)+(fbm(n*2.1+uSeed*7.)-.5)*.6;
    float soft = 1.-smoothstep(.55,1.,r), rim = smoothstep(.6,.88,r)*(1.-smoothstep(.88,1.02,r));
    col = mix(base, bl, soft*uK);
    col *= 1.-rim*uP.y*.35*uK;
  } else if (uOp==10) {               // crumple
    float fr = mix(10.,46.,uP.x), e = .003;
    vec2 p = q*fr+uSeed;
    float n0 = 1.-abs(2.*fbm(p)-1.), nx = 1.-abs(2.*fbm(p+vec2(e*fr,0.))-1.), ny = 1.-abs(2.*fbm(p+vec2(0.,e*fr))-1.);
    vec2 g = vec2(nx-n0, ny-n0)/(e*fr);
    vec3 nm = normalize(vec3(-g*.35*uP.y*2., 1.));
    float shade = dot(nm, normalize(vec3(-.55,.55,.65)));
    vec3 c = S(toUv(q+g*.004*uP.y))*(.62+.55*shade);
    col = mix(base, c, m*uK);
  } else if (uOp==11) {               // erase down to the paper, in strokes
    float streak = vnoise(vec2(q.x*6.+uSeed, q.y*140./(.2+uHalf.y)));
    float a = m*uK*smoothstep(.25, .75, streak*(.6+uP.x*.6)+.2);
    col = mix(base, uPaper*(.94+.07*vnoise(uv*uRes*.5)), a);
  } else {                            // databend: XOR with a source
    vec3 sc = srcAt(uv,q);
    uvec3 ia = uvec3(clamp(base,0.,1.)*255.+.5), ib = uvec3(clamp(sc,0.,1.)*255.+.5);
    uint s = uint(uP.x*7.99); ib = ((ib<<s)|(ib>>(8u-s)))&255u;
    col = mix(base, vec3(ia^ib)/255., m*uK);
  }
  o = vec4(clamp(col,0.,1.),1.);
}`;

  const FS_COPY = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform float uLod; uniform int uFlip;
void main(){ vec2 u = uFlip==1 ? vec2(vUv.x,1.-vUv.y) : vUv; o = vec4(textureLod(uTex,u,uLod).rgb,1.); }`;

  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s)); return s; }
  function program(fs) {
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  const PR = { sheet: program(FS_SHEET), op: program(FS_OP), copy: program(FS_COPY) };
  let cur = null;
  const use = (pr) => { gl.useProgram(pr.p); cur = pr; };
  const f1 = (n, v) => { const l = cur.u[n]; if (l) gl.uniform1f(l, v); };
  const i1 = (n, v) => { const l = cur.u[n]; if (l) gl.uniform1i(l, v); };
  const f2 = (n, a, b) => { const l = cur.u[n]; if (l) gl.uniform2f(l, a, b); };
  const f3 = (n, v) => { const l = cur.u[n]; if (l) gl.uniform3f(l, v[0], v[1], v[2]); };
  const f4 = (n, v) => { const l = cur.u[n]; if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]); };
  const bind = (unit, name, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); i1(name, unit); };
  const draw = (fb, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  function target(w, h, mip) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, mip ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, fb, w, h, mip };
  }
  function free(r) { if (r) { gl.deleteTexture(r.t); gl.deleteFramebuffer(r.fb); } }
  const mipmap = (r) => { gl.bindTexture(gl.TEXTURE_2D, r.t); gl.generateMipmap(gl.TEXTURE_2D); };
  const dummy = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, dummy);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

  // ---------- sources (clamped at the edges, never mirrored) ----------
  const slots = [0, 1, 2].map(() => ({ el: null, kind: null, w: 1, h: 1, tex: null, fresh: false, ready: false }));
  function setSource(i, el, kind, w, h) {
    const s = slots[i];
    if (!el) { if (s.tex) gl.deleteTexture(s.tex); Object.assign(s, { el: null, kind: null, tex: null, fresh: false, ready: false }); return; }
    if (!s.tex) { s.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, s.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
    Object.assign(s, { el, kind, w, h, fresh: true });
  }
  function upload() {
    for (const s of slots) {
      if (!s.el || !s.fresh) continue;
      gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.el); gl.generateMipmap(gl.TEXTURE_2D); s.ready = true; } catch (e) {}
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); s.fresh = false;
    }
  }
  const slotOf = (k) => slots[{ a: 0, b: 1, c: 2 }[k]];

  // ---------- the sheet ----------
  let W = 0, H = 0, A = null, B = null, tiny = null;
  const hist = [], HMAX = 14;
  function cover(sw, sh) { const ca = W / H, sa = sw / sh; let sx = 1, sy = 1; if (sa > ca) sx = ca / sa; else sy = sa / ca; return [sx, sy, (1 - sx) / 2, (1 - sy) / 2]; }
  function resize(w, h) {
    if (w === W && h === H) return false;
    W = w; H = h; cv.width = w; cv.height = h; free(A); free(B); A = target(w, h, true); B = target(w, h, true);
    for (const s of hist) free(s); hist.length = 0;
    return true;
  }
  // kind: 'paper' | 'black' | 'a' | 'b' | 'c'
  function blank(kind, paper) {
    upload();
    use(PR.sheet); f2('uRes', W, H); f3('uPaper', paper);
    const s = slotOf(kind);
    if (s && s.ready) { const xf = cover(s.w, s.h); i1('uKind', 2); bind(0, 'uSrc', s.tex); f4('uXF', xf); f1('uLod', Math.max(0, Math.log2(s.h * xf[1] / H))); }
    else { i1('uKind', kind === 'black' ? 1 : 0); bind(0, 'uSrc', dummy); }
    draw(A.fb, W, H); mipmap(A);
  }
  function apply(e, opts) {
    upload();
    use(PR.op);
    f2('uRes', W, H); f1('uAsp', W / H); f2('uC', e.c[0], e.c[1]); f1('uTh', e.th); f2('uHalf', e.half[0], e.half[1]);
    i1('uShape', e.shape); i1('uOp', e.op); f1('uK', e.k); f1('uSeed', e.seed); f4('uP', e.p); f3('uPaper', opts.paper);
    bind(0, 'uSheet', A.t);
    let src = dummy, place = 0, sa = W / H, lod = 0;
    if (e.src === 'sheet') { src = A.t; sa = W / H; if (!e.srcC) { place = 1; f4('uXF', [1, 1, 0, 0]); } }
    else { let s = slotOf(e.src); if (!s || !s.ready) s = slots.find((x) => x.ready); if (s && s.ready) { src = s.tex; sa = s.w / s.h; if (!e.srcC) { place = 1; const xf = cover(s.w, s.h); f4('uXF', xf); lod = Math.max(0, Math.log2(s.h * xf[1] / H)); } else lod = Math.max(0, Math.log2(s.h * (e.srcS || 1) / H)); } }
    bind(1, 'uSrc', src); i1('uSrcPlace', place); f1('uSrcAsp', sa); f1('uSrcS', e.srcS || 1); f1('uSrcLod', lod); f2('uSrcC', ...(e.srcC || [.5, .5]));
    const us = slotOf(opts.under);
    if (us && us.ready) { i1('uUnderKind', 2); bind(2, 'uUnder', us.tex); f4('uXU', cover(us.w, us.h)); }
    else { i1('uUnderKind', opts.under === 'black' ? 1 : 0); bind(2, 'uUnder', dummy); }
    draw(B.fb, W, H); mipmap(B);
    const t = A; A = B; B = t;
  }
  function snapshot() {
    let s = hist.length >= HMAX ? hist.shift() : null;
    if (!s || s.w !== W || s.h !== H) { free(s); s = target(W, H, false); }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, A.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, s.fb);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    hist.push(s);
  }
  function undo() {
    const s = hist.pop(); if (!s) return false;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, A.fb);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    mipmap(A); free(s); return true;
  }
  function show() { use(PR.copy); bind(0, 'uTex', A.t); f1('uLod', 0); i1('uFlip', 0); draw(null, W, H); }
  // the page, small, for the rules that follow the picture (rows top to bottom)
  function grid(w, h) {
    if (!tiny || tiny.w !== w || tiny.h !== h) { free(tiny); tiny = target(w, h, false); }
    use(PR.copy); bind(0, 'uTex', A.t); f1('uLod', Math.max(0, Math.log2(H / h) - .5)); i1('uFlip', 1); draw(tiny.fb, w, h);
    const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const lum = new Float32Array(w * h); for (let i = 0; i < w * h; i++) lum[i] = (.2126 * px[i * 4] + .7152 * px[i * 4 + 1] + .0722 * px[i * 4 + 2]) / 255;
    return { lum, w, h };
  }
  return { gl, slots, setSource, upload, resize, blank, apply, snapshot, undo, show, grid, get size() { return [W, H]; }, get depth() { return hist.length; } };
}
