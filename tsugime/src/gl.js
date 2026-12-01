/* gl.js — the 連動盤 stage, on the GPU. The layers' finished pictures (from
   the CPU chains, cached) are laid over the ground here, each one melted,
   blurred, drawn into lines, broken into grains, moved, scaled and turned by
   the values the board gives it. Nothing upstream is recomputed while the
   board moves, so it stays light. WebGL 1 for the widest reach. */
const GL = (() => {
'use strict';
const cv = document.createElement('canvas');
let gl = null;
try { gl = cv.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, alpha: false }); } catch (_) { gl = null; }
if (!gl) return { ok: false };

const VS = 'attribute vec2 p;varying vec2 vUv;void main(){vUv=p;gl_Position=vec4(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);}';
const FS_LAYER = `precision highp float;
varying vec2 vUv;
uniform sampler2D uLayer; uniform sampler2D uAcc;
uniform vec2 uRes; uniform vec2 uCenter; uniform vec2 uOff;
uniform float uScale; uniform float uRot; uniform float uOp;
uniform float uMelt; uniform float uBlur; uniform float uLine; uniform float uGrain; uniform float uAng; uniform float uSeed;
uniform int uBlend;
float h21(vec2 p){p=fract(p*vec2(234.34,435.345));p+=dot(p,p+34.23);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h21(i),h21(i+vec2(1.0,0.0)),f.x),mix(h21(i+vec2(0.0,1.0)),h21(i+vec2(1.0,1.0)),f.x),f.y);}
vec2 asp(){return vec2(uRes.x/uRes.y,1.0);}
vec2 xf(vec2 uv){vec2 a=asp();vec2 q=(uv-uCenter-uOff)*a;float c=cos(-uRot),s=sin(-uRot);q=vec2(c*q.x-s*q.y,s*q.x+c*q.y)/uScale;return q/a+uCenter;}
vec4 tx(vec2 uv){if(uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0)return vec4(0.0);return texture2D(uLayer,uv);}
float lum(vec4 c){return c.a>0.0?dot(c.rgb/c.a,vec3(0.2126,0.7152,0.0722)):0.0;}
vec4 look(vec2 uv){
  if(uBlur<0.001&&uLine<0.001)return tx(uv);
  vec2 a=asp();vec2 dir=vec2(cos(uAng),sin(uAng))/a;
  float R=uBlur*0.045,L=uLine*0.22;vec4 acc=vec4(0.0);
  for(int k=0;k<24;k++){float fk=float(k);float t=(fk+0.5)/24.0-0.5;float an=fk*2.39996+uSeed;float rr=sqrt((fk+0.5)/24.0);
    acc+=tx(uv+vec2(cos(an),sin(an))*rr*R/a+dir*t*L);}
  return acc/24.0;
}
void main(){
  vec2 uv=xf(vUv);
  // 溶け (1): the picture drips down, unevenly across its width
  float n=vn(vec2(uv.x*9.0+uSeed*3.1,0.5+uSeed));
  uv.y-=uMelt*0.16*n*n;
  vec4 c=look(uv);
  // 粒: the picture breaks into dots that shrink with their own light and drift off
  if(uGrain>0.001){
    float cs=mix(30.0,7.0,uGrain);vec2 px=vUv*uRes;vec2 cell=floor(px/cs);vec4 g=vec4(0.0);
    for(int j=-1;j<=1;j++){for(int i=-1;i<=1;i++){
      vec2 cc=cell+vec2(float(i),float(j));
      float h3=h21(cc*2.3+uSeed),h4=h21(cc*3.1+7.7),h5=h21(cc*0.7+1.9);
      vec2 home=(cc+0.5+(vec2(h21(cc+uSeed),h21(cc*1.7+3.1+uSeed))-0.5)*0.8)*cs;
      vec2 ctr=home+(vec2(h21(cc+9.2),h21(cc+4.7))-0.5)*uGrain*cs*1.2;
      vec2 su=xf(home/uRes);su.y-=uMelt*0.16*pow(vn(vec2(su.x*9.0+uSeed*3.1,0.5+uSeed)),2.0);
      vec4 sc=tx(su);float l=lum(sc);
      // uneven grains: sizes vary, shapes lean, the dark thins out
      if(h4>mix(1.0,0.3+0.7*l,uGrain))continue;
      float r=cs*0.5*mix(1.2,(0.3+0.9*h3)*(0.35+0.6*l),uGrain);
      float an=h5*6.2832,el=mix(1.0,0.55+0.9*h21(cc+2.2),uGrain);
      vec2 d=px-ctr;d=vec2(cos(an)*d.x+sin(an)*d.y,-sin(an)*d.x+cos(an)*d.y);d.x*=el;d.y/=el;
      float m=1.0-smoothstep(r-1.0,r+0.5,length(d));
      g+=sc*m*(1.0-g.a);
    }}
    c=mix(c,g,smoothstep(0.0,0.25,uGrain));
  }
  // 線: the picture drawn as lines whose width follows its light
  if(uLine>0.35){
    vec2 nrm=vec2(-sin(uAng),cos(uAng));float period=mix(15.0,5.0,uLine);
    float f=abs(fract(dot(vUv*uRes,nrm)/period)-0.5)*2.0;float w=clamp(lum(c)*0.95+0.05,0.0,1.0);
    float m=1.0-smoothstep(w-0.08,w+0.08,f);
    c*=mix(1.0,m,smoothstep(0.35,0.9,uLine));
  }
  // 溶け (2): light and uneven parts give way first, showing what is below
  if(uMelt>0.001){
    float k=lum(c)*0.55+vn(vUv*uRes/22.0+uSeed)*0.45;
    c*=smoothstep(uMelt*1.1-0.12,uMelt*1.1+0.02,1.0-k);
  }
  c*=uOp;
  vec3 cb=texture2D(uAcc,vec2(vUv.x,1.0-vUv.y)).rgb;float as=c.a;vec3 cs=as>0.0?c.rgb/as:vec3(0.0);vec3 B=cs;
  if(uBlend==1)B=max(cb,cs);else if(uBlend==2)B=min(cb,cs);else if(uBlend==3)B=cb*cs;else if(uBlend==4)B=cb+cs-cb*cs;
  else if(uBlend==5)B=mix(2.0*cb*cs,1.0-2.0*(1.0-cb)*(1.0-cs),step(0.5,cb));else if(uBlend==6)B=abs(cb-cs);
  gl_FragColor=vec4(cb*(1.0-as)+as*B,1.0);
}`;
const FS_SHOW = 'precision mediump float;varying vec2 vUv;uniform sampler2D uAcc;void main(){gl_FragColor=texture2D(uAcc,vec2(vUv.x,1.0-vUv.y));}';

function prog(fs) {
  const mkS = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram(); gl.attachShader(p, mkS(gl.VERTEX_SHADER, VS)); gl.attachShader(p, mkS(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
  return { p, u };
}
let PL, PS;
try { PL = prog(FS_LAYER); PS = prog(FS_SHOW); } catch (err) { console.warn('連動盤: WebGL が使えません', err); return { ok: false }; }
const quad = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, quad);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
const MAX = gl.getParameter(gl.MAX_TEXTURE_SIZE);

function newTex(w, h) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (w) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return t;
}
let fw = 0, fh = 0;
const fbo = [null, null], ftx = [null, null];
function ensure(W, H) {
  if (W === fw && H === fh) return;
  fw = W; fh = H; cv.width = W; cv.height = H;
  for (let i = 0; i < 2; i++) {
    if (ftx[i]) gl.deleteTexture(ftx[i]); if (fbo[i]) gl.deleteFramebuffer(fbo[i]);
    ftx[i] = newTex(W, H); fbo[i] = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[i]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ftx[i], 0);
  }
}
/* layer pictures as textures, re-sent only when the picture changed */
const texOf = new WeakMap();
function upload(src) {
  let e = texOf.get(src);
  const ver = src.__ver || 0;
  if (e && e.ver === ver) return e.t;
  if (!e) { e = { t: newTex(0, 0), ver: -1 }; texOf.set(src, e); }
  gl.bindTexture(gl.TEXTURE_2D, e.t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  e.ver = ver;
  return e.t;
}
const BL = { 'source-over': 0, lighten: 1, darken: 2, multiply: 3, screen: 4, overlay: 5, difference: 6 };
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);

/* items: [{cv, L, v}] in drawing order; v: the board's values for that layer
   (or null). Returns the WebGL canvas, W×H. */
function composite(items, bg, W, H) {
  W = Math.min(W, MAX); H = Math.min(H, MAX);
  ensure(W, H);
  gl.viewport(0, 0, W, H);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[0]);
  const b = hex(bg); gl.clearColor(b[0], b[1], b[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
  let s = 0;
  gl.useProgram(PL.p); const u = PL.u;
  gl.uniform1i(u.uLayer, 0); gl.uniform1i(u.uAcc, 1); gl.uniform2f(u.uRes, W, H);
  for (const it of items) {
    const v = it.v || {}, L = it.L;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[1 - s]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, upload(it.cv));
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ftx[s]);
    gl.uniform2f(u.uCenter, L.pos[0], L.pos[1]); gl.uniform2f(u.uOff, v.dx || 0, v.dy || 0);
    gl.uniform1f(u.uScale, v.scale || 1); gl.uniform1f(u.uRot, v.rot || 0); gl.uniform1f(u.uOp, L.op * (1 - (v.fade || 0)));
    gl.uniform1f(u.uMelt, v.melt || 0); gl.uniform1f(u.uBlur, v.blur || 0); gl.uniform1f(u.uLine, v.line || 0); gl.uniform1f(u.uGrain, v.grain || 0);
    gl.uniform1f(u.uAng, v.ang || 0); gl.uniform1f(u.uSeed, v.seed || 0); gl.uniform1i(u.uBlend, BL[L.blend] || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    s = 1 - s;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.useProgram(PS.p); gl.uniform1i(PS.u.uAcc, 0);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ftx[s]);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  return cv;
}
return { ok: true, composite, max: MAX, canvas: cv };
})();
