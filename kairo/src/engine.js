// Kairo engine: runs a patch of image modules on WebGL2, one pass (or a few)
// per module per frame, in the order the patch compiler gives. Cables that
// run backwards read the producer's previous frame.

function KairoEngine(cv) {
  const gl = cv.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  let HALF = !!gl.getExtension('EXT_color_buffer_float');

  const VS = `#version 300 es
in vec2 aPos; out vec2 vUv;
void main(){ vUv = aPos*.5+.5; gl_Position = vec4(aPos,0.,1.); }`;

  const COMMON = `float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3 += dot(p3, p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s/.9375; }
vec3 toYCC(vec3 c){ float y=dot(c,vec3(.299,.587,.114)); return vec3(y, (c.b-y)*.564+.5, (c.r-y)*.713+.5); }
vec3 fromYCC(vec3 v){ float y=v.x, cb=v.y-.5, cr=v.z-.5; return vec3(y+1.403*cr, y-.344*cb-.714*cr, y+1.773*cb); }
// Sample a texture through a fit transform. lod is a blur level in OUTPUT
// pixels; the source's own extra resolution is added so a 4000px photo is
// not aliased onto a 1080px frame.
vec3 sampT(sampler2D s, vec4 x, vec2 uv, float lod){
  vec2 u = uv*x.xy + x.zw;
  vec2 ts = vec2(textureSize(s,0));
  float L = max(0., log2(ts.y*x.y/uRes.y)) + lod;
  if (lod < .5) return textureLod(s,u,L).rgb;
  vec2 d = exp2(L)/ts*.7;
  return .25*(textureLod(s,u+vec2(d.x,d.y*.35),L).rgb + textureLod(s,u+vec2(-d.x*.35,d.y),L).rgb
            + textureLod(s,u-vec2(d.x,d.y*.35),L).rgb + textureLod(s,u-vec2(-d.x*.35,d.y),L).rgb);
}`;

  const FS_MOD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
in vec2 vUv; out vec4 o;
uniform vec2 uRes;
uniform sampler2D uI0, uI1, uI2, uI3, uSelf, uFlow, uPerm, uST;
uniform sampler2DArray uHist;
uniform ivec4 uC;
uniform float uP[12];
uniform int uMode;
uniform float uAsp, uTime, uSeed, uHead, uHN, uRange, uLB;
uniform vec4 uXF;
${COMMON}
float bayer4(vec2 p){ int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return float(m[int(p.y)*4+int(p.x)]); }
vec3 T(int k, vec2 u, float l){ if (k==0) return textureLod(uI0,u,l).rgb; if (k==1) return textureLod(uI1,u,l).rgb; if (k==2) return textureLod(uI2,u,l).rgb; return textureLod(uI3,u,l).rgb; }
bool has(int k){ return uC[k]==1; }
vec3 I(int k, vec2 u){ return has(k) ? T(k,u,0.) : vec3(0.); }
vec3 IB(int k, vec2 u, float l){ if (!has(k)) return vec3(0.); if (l<.5) return T(k,u,l); vec2 d = exp2(l)/uRes*.7;
  return .25*(T(k,u+vec2(d.x,d.y*.35),l)+T(k,u+vec2(-d.x*.35,d.y),l)+T(k,u-vec2(d.x,d.y*.35),l)+T(k,u-vec2(-d.x*.35,d.y),l)); }
float Pm(int i){ return uP[i]; }
int ch(int i, int n){ return int(clamp(uP[i],0.,1.)*float(n-1)+.5); }
vec2 asp(vec2 v){ return v*vec2(1./uAsp,1.); }
mat2 rot(float a){ return mat2(cos(a),sin(a),-sin(a),cos(a)); }
vec3 hueRot(vec3 c, float a){ float y = dot(c,vec3(.299,.587,.114)), i = dot(c,vec3(.596,-.274,-.322)), q = dot(c,vec3(.211,-.523,.312));
  float ci = cos(a)*i-sin(a)*q, cq = sin(a)*i+cos(a)*q; return vec3(y+.956*ci+.621*cq, y-.272*ci-.647*cq, y-1.106*ci+1.703*cq); }
float wave(float x, float s){ float f = fract(x), si = .5+.5*sin(6.2831853*x), tr = 1.-abs(2.*f-1.), sa = f, sq = step(.5,f);
  return s<1./3. ? mix(si,tr,s*3.) : s<2./3. ? mix(tr,sa,(s-1./3.)*3.) : mix(sa,sq,(s-2./3.)*3.); }
float fold1(float v){ return 1.-abs(mod(v,2.)-1.); }
vec2 fold2(vec2 v){ return vec2(fold1(v.x), fold1(v.y)); }
vec3 carrier(vec2 uv){
  if (has(1)) return T(1,uv,0.);
  float f = exp2(Pm(0)*7.), a = Pm(1)*3.14159; vec2 c = vec2((uv.x-.5)*uAsp, uv.y-.5);
  return vec3(.5+.5*sin(6.2832*(dot(c,vec2(cos(a),sin(a)))*f + uTime*.15)));
}
void main(){
  vec2 uv = vUv; vec3 col = vec3(0.);
  if (uMode==0) {                     // source
    float zf = exp2((Pm(1)-.5)*4.);
    vec2 u = .5+(uv-.5)/zf+vec2(Pm(2)-.5, Pm(3)-.5);
    col = has(0) ? textureLod(uI0, u*uXF.xy+uXF.zw, max(0., uLB-log2(zf))).rgb : vec3(0.);
    if (Pm(11)>.5) col = textureLod(uSelf, uv, 0.).rgb;
  } else if (uMode==1) {              // oscillator, with FM from an image
    float f = exp2(Pm(0)*7.), a = Pm(1)*3.14159;
    vec2 c = vec2((uv.x-.5)*uAsp, uv.y-.5);
    float x = dot(c, vec2(cos(a),sin(a)))*f + Pm(3) + uTime*(Pm(6)-.5)*1.5;
    float fm = has(0) ? (lum(T(0,uv,0.))-.5)*Pm(4)*6. : 0.;
    for (int k=0;k<3;k++) col[k] = wave(x+fm+float(k)*Pm(5)*.33, Pm(2));
  } else if (uMode==2) {              // noise fields
    float sc = exp2(Pm(0)*5.)*.8, t = uTime*Pm(1)*.6;
    vec2 p = vec2(uv.x*uAsp, uv.y)*sc + uSeed*13.;
    int kind = ch(3,3), oct = 1+int(Pm(2)*5.);
    for (int k=0;k<3;k++) {
      vec2 q = p + float(k)*vec2(5.2,1.3)*Pm(4);
      float v = 0., amp = .5, norm = 0.;
      for (int j=0;j<6;j++) {
        if (j>=oct) break;
        float n;
        if (kind==1) { vec2 ip = floor(q), fp = fract(q); float d = 9.;
          for (int yy=-1;yy<=1;yy++) for (int xx=-1;xx<=1;xx++) { vec2 g = vec2(xx,yy), h = hash22(ip+g), r = g+.5+.45*sin(t*1.7+6.283*h)-fp; d = min(d,dot(r,r)); }
          n = sqrt(d); }
        else { n = vnoise(q+t*vec2(.7,-.5)); if (kind==2) n = 1.-abs(2.*n-1.); }
        v += n*amp; norm += amp; amp *= .5; q = q*2.03+17.1;
      }
      col[k] = v/norm;
    }
    if (kind!=1) col = clamp((col-.5)*1.8+.5,0.,1.);
  } else if (uMode==3) {              // tape echo
    vec3 x = I(0,uv);
    vec2 c = rot((Pm(2)-.5)*.25)*((uv-.5)*vec2(uAsp,1.))/(1.+(Pm(1)-.5)*.16);
    vec2 su = c*vec2(1./uAsp,1.)+.5-vec2(Pm(3)-.5, Pm(4)-.5)*.06;
    vec3 pr = clamp(hueRot(textureLod(uSelf,su,0.).rgb, (Pm(5)-.5)*1.6)*Pm(0)*1.02, 0., 1.);
    int way = ch(6,3);
    col = way==0 ? 1.-(1.-x)*(1.-pr) : way==1 ? max(x,pr) : abs(x-pr);
  } else if (uMode==4) {              // comb filter
    int taps = 2+int(Pm(0)*10.);
    float gap = Pm(1)*Pm(1)*.25, a = Pm(2)*3.14159, pitch = (Pm(5)-.5)*.16;
    vec2 dir = asp(vec2(cos(a),sin(a)));
    bool alt = ch(4,2)==1;
    vec3 acc = vec3(0.); float w = 0.;
    for (int k=0;k<12;k++) { if (k>=taps) break; float fk = float(k);
      vec2 u = .5+(uv-.5)/(1.+pitch*fk)-dir*gap*fk;
      float g = pow(Pm(3),fk)*((alt && k%2==1) ? -1. : 1.);
      acc += (I(0,u)-.5)*g; w += abs(g); }
    col = clamp(.5+acc/max(w,1e-3)*(alt ? 2.5 : 1.), 0., 1.);
  } else if (uMode==5) {              // granular
    float sz = mix(4.,160.,Pm(0)*Pm(0)), spray = Pm(1)*.6, zf = exp2((Pm(4)-.5)*3.), rate = Pm(6)*Pm(6)*25., win = Pm(7);
    vec2 px = uv*uRes, scan = vec2(Pm(2),Pm(3));
    int lat = win<.05 ? 1 : 2;
    vec3 acc = vec3(0.); float ws = 0.;
    for (int l=0;l<2;l++) { if (l>=lat) break;
      vec2 g = px/sz+float(l)*.5, cid = floor(g), f = fract(g)-.5;
      float ep = floor(uTime*rate+hash12(cid+float(l)*17.3+uSeed)*7.);
      vec2 h = hash22(cid*1.37+ep*3.17+float(l)*9.1);
      float on = step(hash12(cid*.71+ep*5.3+2.2), Pm(5));
      vec2 src = scan+(h-.5)*2.*spray+f*sz/uRes*zf;
      float hann = pow(max(0.,cos(f.x*3.14159)*cos(f.y*3.14159)),2.);
      float wv = mix(1.,hann,win)*on;
      acc += I(0,src)*wv; ws += wv; }
    col = acc/max(ws,1e-4)*clamp(ws*1.6,0.,1.);
  } else if (uMode==6) {              // bitcrush
    float levels = exp2(1.+floor(Pm(0)*6.99))-1., bs = 1.+floor(Pm(1)*Pm(1)*63.), ang = Pm(4)*1.5708;
    vec2 px = rot(ang)*(uv*uRes), cell = floor(px/bs);
    vec2 jit = (hash22(cell+uSeed)-.5)*Pm(2)*bs*2.;
    vec3 c = I(0, (rot(-ang)*((cell+.5)*bs+jit))/uRes);
    float d = (bayer4(mod(floor(px),4.))/16.-.47)*Pm(3);
    col = floor(c*levels+.5+d)/levels;
  } else if (uMode==7) {              // wavefolder
    int wh = ch(2,3); vec2 u = uv;
    if (wh>=1) u = fold2((uv-.5)*(1.+Pm(3)*6.)+.5+(Pm(1)-.5)*.5);
    vec3 c = I(0,u);
    if (wh!=1) { vec3 v = c*(1.+Pm(0)*Pm(0)*14.)+(Pm(1)-.5)*2.+Pm(4)*vec3(0.,.33,.66); col = vec3(fold1(v.r),fold1(v.g),fold1(v.b)); }
    else col = c;
  } else if (uMode==8) {              // waveshaper
    vec3 c = I(0,uv), x = (c-.5)*2.+(Pm(3)-.5)*2.;
    float dr = 1.+Pm(0)*Pm(0)*30.; int cv = ch(1,3);
    vec3 y = cv==0 ? tanh(x*dr) : cv==1 ? clamp(x*dr,-1.,1.) : sin(x*dr);
    float as = (Pm(2)-.5)*1.8;
    y = max(y,0.)*(1.+as)+min(y,0.)*(1.-as);
    col = mix(.5+.5*clamp(y,-1.,1.), c, Pm(4));
  } else if (uMode==9) {              // ring modulation
    vec3 x = I(0,uv), r; int way = ch(2,3);
    if (way==2) { float l = lum(x)*6.2832; r = carrier(uv+asp(vec2(cos(l),sin(l)))*.05); }
    else { vec3 c = carrier(uv); r = way==0 ? .5+(x-.5)*(c-.5)*4. : x*c*1.6; }
    col = mix(x, clamp(r,0.,1.), Pm(3));
  } else if (uMode==10) {             // resonant filter
    float L = Pm(0)*7.;
    vec3 x = I(0,uv), b1 = IB(0,uv,L), b2 = IB(0,uv,L+1.4);
    vec3 lp = b1, bp = b1-b2+.5, hp = x-b1+.5;
    float ty = Pm(2);
    vec3 r = ty<.5 ? mix(lp,bp,ty*2.) : mix(bp,hp,(ty-.5)*2.);
    r += (b1-b2)*Pm(1)*Pm(1)*8.;
    col = clamp(.5+(r-.5)*(.4+Pm(3)*2.), 0., 1.);
  } else if (uMode==11) {             // vocoder
    float L = 1.+Pm(0)*6.;
    vec3 m = I(0,uv), mL = IB(0,uv,L), m2 = IB(0,uv,L*.5);
    vec3 cL = has(1) ? IB(1,uv,L) : vec3(lum(mL));
    float det = lum(m-mL)+lum(m2-mL)*Pm(2);
    col = clamp(cL+det*(.5+Pm(1)*4.), 0., 1.);
  } else if (uMode==12) {             // gate / sidechain
    vec3 x = I(0,uv), k = has(1) ? T(1,uv,0.) : x, alt = I(2,uv);
    float kl = lum(k); if (ch(3,2)==1) kl = 1.-kl;
    float s = Pm(1)*.5+.002;
    col = ch(2,2)==0 ? mix(alt, x, smoothstep(Pm(0)-s, Pm(0)+s, kl)) : mix(x, alt, smoothstep(Pm(0)-.5-s, Pm(0)+.5+s, kl));
  } else if (uMode==13) {             // databending
    vec3 a = I(0,uv), b;
    if (has(1)) b = T(1,uv,0.);
    else { vec2 px = floor(uv*uRes/exp2(Pm(3)*5.)); uint xy = uint(px.x)^uint(px.y); b = vec3(float(xy&255u), float((xy>>1u)&255u), float((xy*3u)&255u))/255.; }
    uvec3 ia = uvec3(clamp(a,0.,1.)*255.+.5), ib = uvec3(clamp(b,0.,1.)*255.+.5);
    uint sh = uint(Pm(2)*7.99); ib = ((ib<<sh)|(ib>>(8u-sh)))&255u;
    int op = ch(0,6); uvec3 r;
    if (op==0) r = ia^ib; else if (op==1) r = ia&ib; else if (op==2) r = ia|ib; else if (op==3) r = (ia+ib)&255u; else if (op==4) r = (ia-ib)&255u;
    else { uvec3 s = ib&7u; r = ((ia<<s)|(ia>>(8u-s)))&255u; }
    uint keep = uint(1.+floor(Pm(1)*7.99)); r &= (255u<<(8u-keep))&255u;
    vec3 c = vec3(r)/255.; int chn = ch(4,3);
    col = chn==1 ? c.gbr : chn==2 ? vec3(lum(c)) : c;
  } else if (uMode==14) {             // datamosh
    vec3 x = I(0,uv);
    vec2 fl = (texture(uFlow,uv).rg-.5)*2.5*uRange; fl.x /= uAsp;
    vec3 pr = textureLod(uSelf, uv-fl*(.4+Pm(1)*2.5), 0.).rgb;
    col = Pm(11)>.5 ? x : mix(pr, x, Pm(0)*Pm(0)*.4);
  } else if (uMode==15) {             // reaction-diffusion, coloured
    float v = clamp(texture(uST,uv).g*3.,0.,1.);
    col = mix(vec3(v), I(0,uv)*(.35+v*1.2), Pm(5));
  } else if (uMode==16) {             // ink carried by a curl field
    float t = uTime*.07, sc = exp2(Pm(2)*3.5)*.8, e = .02;
    vec2 p = vec2(uv.x*uAsp, uv.y)*sc;
    vec2 v = vec2(fbm(p+vec2(0.,e)+t)-fbm(p-vec2(0.,e)+t), -(fbm(p+vec2(e,0.)+t)-fbm(p-vec2(e,0.)+t)))/(2.*e);
    vec2 su = uv-asp(v)*Pm(1)*Pm(1)*.012, d = (1.+Pm(4)*3.)/uRes;
    vec3 pr = .25*(textureLod(uSelf,su+vec2(d.x,0.),0.).rgb+textureLod(uSelf,su-vec2(d.x,0.),0.).rgb+textureLod(uSelf,su+vec2(0.,d.y),0.).rgb+textureLod(uSelf,su-vec2(0.,d.y),0.).rgb);
    pr *= 1.-Pm(3)*Pm(3)*.1;
    vec3 x = I(0,uv);
    col = ch(5,2)==0 ? 1.-(1.-pr)*(1.-x*Pm(0)*.6) : mix(pr, x, Pm(0)*smoothstep(.25,.75,lum(x)));
  } else if (uMode==17) {             // coordinate maps
    int way = ch(0,5); vec2 c = vec2(Pm(2),Pm(3)); float rep = 1.+floor(Pm(4)*7.), amt = Pm(1), sp = uTime*(Pm(5)-.5)*.6;
    vec2 d = (uv-c)*vec2(uAsp,1.); float r = length(d), a = atan(d.y,d.x); vec2 u;
    if (way==0) u = vec2(fract(a/6.2832*rep+.5+sp), clamp(r*(.6+amt*2.4),0.,1.));
    else if (way==1) { float aa = (uv.x+sp)*6.2832*rep, rr = uv.y*(.2+amt)*.9; u = c+asp(vec2(cos(aa),sin(aa))*rr); }
    else if (way==2) { float lr = log(max(r,1e-4)); u = vec2(fract(lr*(.3+amt*1.2)-sp*2.), fract(a/6.2832*rep+lr*.15)); }
    else if (way==3) { float tw = amt*8.*(1.-smoothstep(0.,.8,r))+sp*3.; u = c+asp(rot(tw)*d); }
    else u = fold2((uv-c)*(1.+amt*3.)*rep*.5+.5+sp*.2);
    col = I(0,u);
  } else if (uMode==18) {             // slit-scan time
    int sh = ch(1,5);
    float f = sh==0 ? uv.y : sh==1 ? uv.x : sh==2 ? clamp(length((uv-.5)*vec2(uAsp,1.))*1.4,0.,1.) : sh==3 ? (has(1) ? lum(T(1,uv,0.)) : uv.y) : clamp((fbm(vec2(uv.x*uAsp,uv.y)*3.+uTime*.05)-.5)*2.2+.5,0.,1.);
    if (Pm(2)>.01) { float s = floor(mix(24.,2.,Pm(2))); f = min(floor(f*s)/(s-1.),1.); }
    float dd = min(f*Pm(0)*(uHN-1.), uHN-1.001), d0 = floor(dd), fr = dd-d0;
    col = mix(texture(uHist,vec3(uv,mod(uHead-d0+uHN*4.,uHN))).rgb, texture(uHist,vec3(uv,mod(uHead-d0-1.+uHN*4.,uHN))).rgb, fr);
  } else if (uMode==19) {             // sample and hold along rows
    float ang = Pm(2)*3.14159;
    vec2 c = rot(-ang)*vec2((uv.x-.5)*uAsp, uv.y-.5);
    float th = mix(1.,40.,Pm(4)*Pm(4))/uRes.y, row = floor(c.y/th);
    float ep = floor(uTime*Pm(3)*12.+hash12(vec2(row,3.))*5.);
    float h1 = hash12(vec2(row,ep)), h2 = hash12(vec2(row,ep+7.1));
    float span = Pm(1)*uAsp*1.2, xs = (h2-.5)*uAsp*1.2;
    col = I(0,uv);
    if (h1<Pm(0) && c.x>xs && c.x<xs+span) {
      vec2 hp = rot(ang)*vec2(xs,(row+.5)*th);
      vec3 hc = I(0, vec2(hp.x/uAsp+.5, hp.y+.5));
      if (lum(hc)>=Pm(5)) col = hc;
    }
  } else if (uMode==20) {             // four-channel mixer
    int way = ch(4,5); vec3 acc = way==4 ? vec3(1.) : vec3(0.); int n = 0;
    for (int k=0;k<4;k++) { if (!has(k)) continue; n++; vec3 v = T(k,uv,0.)*Pm(k)*1.5;
      if (way==0) acc += v; else if (way==1) acc = 1.-(1.-acc)*(1.-clamp(v,0.,1.)); else if (way==2) acc = max(acc,v); else if (way==3) acc = abs(acc-v); else acc *= v*1.3; }
    col = n==0 ? vec3(0.) : clamp(acc,0.,1.);
  } else if (uMode==22) {             // sorted cells
    float n = floor(mix(4.,32.,Pm(0)));
    vec2 cell = min(floor(uv*n), vec2(n-1.));
    vec2 src = floor(texelFetch(uPerm, ivec2(cell), 0).rg*255.+.5);
    col = I(0, (src+fract(uv*n))/n);
  } else {                            // output
    col = I(0,uv);
  }
  o = vec4(clamp(col,0.,1.),1.);
}`;

  const FS_RD = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uS, uIn; uniform vec2 uSz; uniform float uF, uK, uInf, uTime; uniform int uInit, uHasIn;
float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
void main(){
  vec2 px = 1./uSz;
  float il = uHasIn==1 ? lum(textureLod(uIn, vUv, 2.).rgb) : .5;
  if (uInit==1) { float v = step(.985, hash12(floor(vUv*uSz/3.)+fract(uTime)*91.)) + (uHasIn==1 ? step(.62,il)*step(.9,hash12(floor(vUv*uSz)+7.)) : 0.); o = vec4(1.,clamp(v,0.,1.),0.,1.); return; }
  vec2 s = texture(uS,vUv).rg;
  vec2 lap = -s + .2*(texture(uS,vUv+vec2(px.x,0.)).rg+texture(uS,vUv-vec2(px.x,0.)).rg+texture(uS,vUv+vec2(0.,px.y)).rg+texture(uS,vUv-vec2(0.,px.y)).rg)
           + .05*(texture(uS,vUv+px).rg+texture(uS,vUv-px).rg+texture(uS,vUv+vec2(px.x,-px.y)).rg+texture(uS,vUv+vec2(-px.x,px.y)).rg);
  float f = uF+(il-.5)*uInf*.03, uvv = s.x*s.y*s.y;
  float u = s.x + lap.x - uvv + f*(1.-s.x);
  float v = s.y + .5*lap.y + uvv - (uK+f)*s.y + uInf*il*il*.002;
  o = vec4(clamp(u,0.,1.), clamp(v,0.,1.), 0., 1.);
}`;

  const FS_COPY = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform vec2 uRes; uniform sampler2D uP; uniform vec4 uXP;
${COMMON}
void main(){ o = vec4(sampT(uP,uXP,vUv,0.), 1.); }`;

  const FS_SHOW = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform int uFlip;
void main(){ vec2 u = uFlip==1 ? vec2(vUv.x,1.-vUv.y) : vUv; o = vec4(textureLod(uTex,u,0.).rgb,1.); }`;

  // the next three shaders are Kishimi's, unchanged: its mixing modes and its block-matching flow
  const FS_STAGE = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec2 vUv; out vec4 o;
uniform vec2 uRes;
uniform sampler2D uP, uQ, uF, uFlow;
uniform sampler2DArray uHist;
uniform vec4 uXP, uXQ, uXF;
uniform int uKP, uKQ, uKF, uMode;
uniform float uT, uA, uB, uC, uTime, uAsp, uHead, uHN, uRange, uSeed;
${COMMON}
vec3 P(vec2 uv, float l){ return uKP==1 ? vec3(0.) : sampT(uP,uXP,uv,l); }
vec3 Q(vec2 uv, float l){ return uKQ==1 ? vec3(0.) : sampT(uQ,uXQ,uv,l); }
vec3 Fc(vec2 uv, float l){
  if (uKF==0) return sampT(uF,uXF,uv,l);
  if (uKF==2) return vec3(clamp((fbm(vec2(uv.x*uAsp,uv.y)*3.+vec2(uTime*.031,-uTime*.023)+uSeed*7.)-.5)*2.2+.5,0.,1.));
  if (uKF==3) return vec3(uv.y);
  if (uKF==4) return vec3(clamp(length((uv-.5)*vec2(uAsp,1.))*1.35,0.,1.));
  return vec3(0.);
}
float F(vec2 uv, float l){ return lum(Fc(uv,l)); }
vec2 asp(vec2 v){ return v*vec2(1./uAsp,1.); }
float bayer4(vec2 p){
  int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
  return float(m[int(p.y)*4+int(p.x)]);
}
void main(){
  vec2 uv = vUv; float t = uT; vec3 col;
  if (uMode==0) {            // flow: carry P's shapes onto Q's along matched patches
    vec2 fl = (texture(uFlow,uv).rg-.5)*2.5*uRange; fl.x /= uAsp;
    vec3 a = P(uv-fl*t,0.), b = Q(uv+fl*(1.-t),0.);
    // with the noise field the switch is a fine stipple (a few px) that grows
    // into blobs as 混ざり方 rises, so the warp stays visible underneath
    float n;
    if (uKF==2) { float g = mix(1.5,70.,smoothstep(0.,.7,uC)); n = clamp((fbm(uv*uRes/g+uSeed*7.)-.5)*2.2+.5,0.,1.); }
    else n = F(uv,1.);
    float s = mix(.015,.35,uC), tt = t*(1.+2.*s)-s;
    float m = 1.-smoothstep(tt-s,tt+s,n);
    m = mix(m, t, smoothstep(.75,1.,uC));
    col = mix(a,b,m);
  } else if (uMode==1) {     // threshold: F's brightness is the order of replacement
    float f = F(uv,0.), bands = 1.+floor(uA*9.99);
    float g = abs(fract(f*bands*.5+.5)*2.-1.);
    float s = mix(.003,.2,uB*uB), tt = t*(1.+2.*s)-s;
    float m = 1.-smoothstep(tt-s,tt+s,g);
    vec3 p = P(uv,0.), q = Q(uv,0.);
    col = mix(p,q,m);
    float sw = .004+.06*uC;
    float seam = (1.-smoothstep(0.,sw,abs(g-tt)))*step(.001,uC)*step(.001,t)*step(t,.999);
    col = mix(col, clamp(abs(p-q)*1.8,0.,1.), seam);
  } else if (uMode==2) {     // displace: F pushes P; F itself is not shown
    float L = uC*5., f = F(uv,L);
    vec2 e = exp2(L+1.)/uRes;
    vec2 g = vec2(F(uv+vec2(e.x,0.),L)-F(uv-vec2(e.x,0.),L), F(uv+vec2(0.,e.y),L)-F(uv-vec2(0.,e.y),L));
    float gm = length(g);
    vec2 gv = gm>1e-5 ? g/gm*min(gm*12.,1.) : vec2(0.);
    float a = f*12.5664;
    vec2 v = mix(vec2(cos(a),sin(a)), gv, uB);
    col = P(uv+asp(v)*t*uA*.22, 0.);
  } else if (uMode==3) {     // frequency: P's broad colour under Q's fine detail
    float cut = t*(1.5+uB*6.5);
    vec3 lowP = P(uv,cut), hi = Q(uv,0.)-Q(uv,cut);
    hi = mix(hi, vec3(lum(hi)), uC);
    col = lowP + hi*(.6+uA*2.4);
  } else if (uMode==4) {     // cells: each Voronoi cell is P or Q, in F's order
    float cells = mix(3.,36.,uA*uA);
    vec2 p = vec2(uv.x*uAsp,uv.y)*cells, ip = floor(p), fp = fract(p);
    float d1 = 9., d2 = 9.; vec2 id = vec2(0.), cp = vec2(0.);
    for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++) {
      vec2 g = vec2(i,j), h = hash22(ip+g+uSeed*17.);
      vec2 oo = .5+.4*sin(uTime*.25+6.2831*h), r = g+oo-fp;
      float d = dot(r,r);
      if (d<d1) { d2=d1; d1=d; id=ip+g; cp=ip+g+oo; } else if (d<d2) d2=d;
    }
    vec2 h = hash22(id+3.1);
    vec2 cuv = vec2(cp.x/cells/uAsp, cp.y/cells);
    float dec = uKF==2 ? h.x : mix(F(cuv,3.), h.x, .12);
    vec2 sl = asp(h-.5)*uB*.35;
    col = dec < t*1.02-.01 ? Q(uv+sl,0.) : P(uv+sl,0.);
    float edge = sqrt(d2)-sqrt(d1), bw = uC*.12;
    col *= mix(1., smoothstep(bw*.5,bw,edge), step(.001,uC));
  } else if (uMode==5) {     // bands: torn strips, alternately P and Q, slipped by F
    float ang = uC*3.14159;
    vec2 dir = vec2(cos(ang),sin(ang)), nr = vec2(-dir.y,dir.x);
    vec2 c = vec2((uv.x-.5)*uAsp, uv.y-.5);
    float count = mix(3.,90.,uA*uA), bi = floor(dot(c,nr)*count);
    float h1 = hash12(vec2(bi,5.3+uSeed)), h2 = hash12(vec2(bi,9.1+uSeed));
    vec2 cc = nr*(bi+.5)/count, cuv = vec2(cc.x/uAsp+.5, cc.y+.5);
    float dec = uKF==2 ? h1 : mix(F(cuv,3.), h1, .12);
    float s = (h2-.5)*uB*.5 + (F(uv,2.)-.5)*uB*.25;
    vec2 off = asp(dir*s);
    col = dec < t*1.02-.01 ? Q(uv+off,0.) : P(uv+off,0.);
  } else if (uMode==6) {     // screen: a halftone of Q laid into P; F fattens the dots
    float cell = mix(3.,40.,uA*uA);
    int shape = int(uB*2.+.5);
    vec2 px = uv*uRes; float s;
    if (shape==2) { s = (bayer4(mod(floor(px/max(1.,floor(cell/4.))),4.))+.5)/16.; }
    else {
      float a = .7854; vec2 r = mat2(cos(a),sin(a),-sin(a),cos(a))*px/cell;
      if (shape==0) { vec2 f = fract(r)-.5; s = dot(f,f)*2.; } else s = abs(fract(r.y)-.5)*2.;
    }
    float f = F(uv, log2(cell)*.8);
    float th = clamp(t+(f-.5)*uC*1.5,0.,1.)*1.02-.01;
    float aa = shape==2 ? 0. : fwidth(s)*.75;
    float m = 1.-smoothstep(th-aa,th+aa,s);
    col = mix(P(uv,0.), Q(uv,0.), m);
  } else if (uMode==7) {     // channels: colour components dealt out to P, Q and F
    float g = mix(1.,28.,uB);
    float j = (hash12(floor(uv*uRes/g)+uSeed)-.5)*uB*.9;
    float ph = t*3.+j; vec3 ov;
    for (int c=0;c<3;c++) {
      float a = float(c)*2.0944+.6;
      vec2 u = uv + asp(vec2(cos(a),sin(a)))*uA*.035;
      int k = int(mod(floor(ph)+float(c),3.));
      vec3 sc = k==0 ? P(u,0.) : (k==1 ? Q(u,0.) : Fc(u,0.));
      vec3 v = uC>.5 ? toYCC(sc) : sc;
      ov[c] = v[c];
    }
    col = uC>.5 ? fromYCC(ov) : ov;
  } else if (uMode==8) {     // time: P's recent past, delayed by F's brightness
    float f = F(uv,0.);
    if (uB>.01) { float st = floor(mix(24.,2.,uB)); f = min(floor(f*st)/(st-1.),1.); }
    float d = min(f*t*(uHN-1.)*mix(.15,1.,uA), uHN-1.001);
    float d0 = floor(d), fr = d-d0;
    float l0 = mod(uHead-d0+uHN*4.,uHN), l1 = mod(uHead-d0-1.+uHN*4.,uHN);
    col = mix(texture(uHist,vec3(uv,l0)).rgb, texture(uHist,vec3(uv,l1)).rgb, fr);
    float qm = uC>.001 ? smoothstep(1.-uC,1.-uC+.03,f*t) : 0.;
    col = mix(col, Q(uv,0.), qm);
  } else {                   // disagreement: keep only where P and Q differ
    float L = uA*5.;
    float d = length(P(uv,L)-Q(uv,L))*.75;
    float th = t*.88-.04;
    float keep = smoothstep(th-.03,th+.03,d);
    vec3 p0 = P(uv,0.), q0 = Q(uv,0.);
    float lp = lum(p0), lq = lum(q0);
    int rule = int(uB*2.+.5);
    vec3 w = rule==0 ? (lp>=lq ? p0 : q0) : (rule==1 ? p0 : (lp<lq ? p0 : q0));
    vec3 ag = vec3(lum(p0+q0)*.5)*uC*.6;
    col = mix(ag, w, keep);
  }
  o = vec4(col,1.);
}`;

  const FS_FLOW = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform vec2 uRes;
uniform sampler2D uP, uQ; uniform vec4 uXP, uXQ; uniform int uKP, uKQ;
uniform float uRange, uReg, uAsp;
${COMMON}
float lP(vec2 uv){ return uKP==1 ? 0. : lum(sampT(uP,uXP,uv,0.)); }
float lQ(vec2 uv){ return uKQ==1 ? 0. : lum(sampT(uQ,uXQ,uv,0.)); }
float pv[9]; float pm;
float cost(vec2 off, vec2 cell){
  float q[9]; float qm = 0.;
  for (int j=0;j<3;j++) for (int i=0;i<3;i++) { float v = lQ(vUv+off+vec2(i-1,j-1)*cell); q[j*3+i]=v; qm+=v; }
  qm /= 9.;
  float c = 0.;
  for (int k=0;k<9;k++) { float d = (q[k]-qm)-pv[k]; c += d*d; }
  c += (qm-pm)*(qm-pm)*2.;
  vec2 on = vec2(off.x*uAsp,off.y)/uRange;
  return c + uReg*dot(on,on)*.04;
}
void main(){
  vec2 cell = 1.5/uRes;
  pm = 0.;
  for (int j=0;j<3;j++) for (int i=0;i<3;i++) { float v = lP(vUv+vec2(i-1,j-1)*cell); pv[j*3+i]=v; pm+=v; }
  pm /= 9.;
  for (int k=0;k<9;k++) pv[k] -= pm;
  vec2 st = vec2(uRange/uAsp,uRange)*.25;
  float best = 1e9; vec2 bo = vec2(0.);
  for (int y=-4;y<=4;y++) for (int x=-4;x<=4;x++) { vec2 off = vec2(x,y)*st; float c = cost(off,cell); if (c<best) { best=c; bo=off; } }
  vec2 b0 = bo, s2 = st*.4;
  for (int y=-2;y<=2;y++) for (int x=-2;x<=2;x++) { if (x==0 && y==0) continue; vec2 off = b0+vec2(x,y)*s2; float c = cost(off,cell); if (c<best) { best=c; bo=off; } }
  vec2 e = vec2(bo.x*uAsp,bo.y)/uRange;
  o = vec4(clamp(e*.4+.5,0.,1.),0.,1.);
}`;

  const FS_SMOOTH = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uRaw, uOld; uniform vec2 uRes; uniform float uSm, uTmp;
void main(){
  float sig = .5+uSm*1.8; vec2 acc = vec2(0.); float w = 0.;
  for (int j=-3;j<=3;j++) for (int i=-3;i<=3;i++) {
    float k = exp(-float(i*i+j*j)/(2.*sig*sig));
    acc += (texture(uRaw, vUv+vec2(i,j)/uRes).rg-.5)*k; w += k;
  }
  vec2 v = acc/w;
  if (uTmp>0.) v = mix(v, texture(uOld,vUv).rg-.5, uTmp);
  o = vec4(v+.5,0.,1.);
}`;

  // ---------- plumbing ----------
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s)); return s; }
  function program(fs) {
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  const PR = { mod: program(FS_MOD), stage: program(FS_STAGE), flow: program(FS_FLOW), smooth: program(FS_SMOOTH), rd: program(FS_RD), copy: program(FS_COPY), show: program(FS_SHOW) };
  let cur = null;
  const use = (pr) => { gl.useProgram(pr.p); cur = pr; };
  const f1 = (n, v) => { const l = cur.u[n]; if (l) gl.uniform1f(l, v); };
  const i1 = (n, v) => { const l = cur.u[n]; if (l) gl.uniform1i(l, v); };
  const f2 = (n, a, b) => { const l = cur.u[n]; if (l) gl.uniform2f(l, a, b); };
  const f4 = (n, v) => { const l = cur.u[n]; if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]); };
  const bind = (unit, name, tex, target = gl.TEXTURE_2D) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, tex); i1(name, unit); };
  const draw = (fb, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  function target(w, h, { half = false, mip = false, near = false } = {}) {
    const mk = (useHalf) => {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, mip ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, useHalf ? gl.RGBA16F : gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, near ? gl.NEAREST : mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, near ? gl.NEAREST : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.clearColor(0, 0, 0, 1); if (ok) gl.clear(gl.COLOR_BUFFER_BIT);
      return { t, fb, w, h, mip, ok };
    };
    let r = mk(half && HALF); if (!r.ok && half && HALF) { free(r); HALF = false; r = mk(false); }
    return r;
  }
  function free(r) { if (!r) return; gl.deleteTexture(r.t); gl.deleteFramebuffer(r.fb); }
  function mipmap(r) { if (r && r.mip) { gl.bindTexture(gl.TEXTURE_2D, r.t); gl.generateMipmap(gl.TEXTURE_2D); } }
  const dummy = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, dummy);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  const dummyArr = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyArr);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  const IDENT = [1, 1, 0, 0];

  // ---------- sources ----------
  const slots = [0, 1, 2].map(() => ({ el: null, kind: null, w: 1, h: 1, tex: null, ver: 0, fresh: false, ready: false }));
  function setSource(i, el, kind, w, h) {
    const s = slots[i];
    if (!el) { if (s.tex) gl.deleteTexture(s.tex); Object.assign(s, { el: null, kind: null, tex: null, fresh: false, ready: false }); return; }
    if (!s.tex) {
      s.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, s.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    }
    Object.assign(s, { el, kind, w, h, fresh: true });
  }
  function upload(s) {
    gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.el); gl.generateMipmap(gl.TEXTURE_2D); s.ver++; s.ready = true; } catch (e) {}
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); s.fresh = false;
  }

  // ---------- per-module resources ----------
  let W = 0, H = 0;
  const R = new Map(); // id -> { cur, prev, ...extras }
  function freeRes(r) {
    for (const k of ['cur', 'prev', 'pin', 'fa', 'fb', 'fs0', 'fs1', 'st0', 'st1', 'tiny']) free(r[k]);
    if (r.hist) { gl.deleteTexture(r.hist.t); gl.deleteFramebuffer(r.hist.fb); }
    if (r.perm) gl.deleteTexture(r.perm);
  }
  function resize(w, h) { if (w === W && h === H) return; W = w; H = h; cv.width = w; cv.height = h; for (const r of R.values()) freeRes(r); R.clear(); }
  function resOf(step) {
    let r = R.get(step.id);
    if (r && r.type !== step.type) { freeRes(r); R.delete(step.id); r = null; }
    if (!r) { r = { type: step.type }; R.set(step.id, r); }
    const half = step.def.state;
    if (!r.cur) r.cur = target(W, H, { half, mip: true });
    if (step.prev && !r.prev) r.prev = target(W, H, { half, mip: true });
    return r;
  }

  function cover(sw, sh) { const ca = W / H, sa = sw / sh; let sx = 1, sy = 1; if (sa > ca) sx = ca / sa; else sy = sa / ca; return [sx, sy, (1 - sx) / 2, (1 - sy) / 2]; }

  // block-matching flow between two textures (from Kishimi), smoothed
  function flowPass(r, a, b, range, reg, fl) {
    const fw = W >= H ? fl : Math.max(8, Math.round(fl * W / H)), fh = W >= H ? Math.max(8, Math.round(fl * H / W)) : fl;
    if (!r.fa || r.fa.w !== fw || r.fa.h !== fh) { for (const k of ['fa', 'fb', 'fs0', 'fs1']) free(r[k]); r.fa = target(fw, fh, { half: true }); r.fb = target(fw, fh, { half: true }); r.fs0 = target(fw, fh, { half: true }); r.fs1 = target(fw, fh, { half: true }); r.fi = 0;
      for (const k of ['fs0', 'fs1']) { gl.bindFramebuffer(gl.FRAMEBUFFER, r[k].fb); gl.clearColor(.5, .5, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); } }
    use(PR.flow);
    f2('uRes', fw, fh); f1('uRange', range); f1('uReg', reg); f1('uAsp', W / H);
    bind(0, 'uP', a); bind(1, 'uQ', b); f4('uXP', IDENT); f4('uXQ', IDENT); i1('uKP', 0); i1('uKQ', 0);
    draw(r.fa.fb, fw, fh);
    use(PR.smooth); f2('uRes', fw, fh); f1('uSm', .6);
    bind(0, 'uRaw', r.fa.t); bind(1, 'uOld', dummy); f1('uTmp', 0); draw(r.fb.fb, fw, fh);
    const old = r.fi ? r.fs1 : r.fs0, nw = r.fi ? r.fs0 : r.fs1;
    bind(0, 'uRaw', r.fb.t); bind(1, 'uOld', old.t); f1('uTmp', .5); draw(nw.fb, fw, fh);
    r.fi = 1 - r.fi;
    return nw.t;
  }

  const HN = 48;
  function histPass(r, inTex, time) {
    const L = 360, hw = W >= H ? L : Math.max(16, Math.round(L * W / H)), hh = W >= H ? Math.max(16, Math.round(L * H / W)) : L;
    let h = r.hist, fresh = false;
    if (!h || h.w !== hw || h.h !== hh) {
      if (h) { gl.deleteTexture(h.t); gl.deleteFramebuffer(h.fb); }
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, hw, hh, HN);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      h = r.hist = { t, fb: gl.createFramebuffer(), w: hw, h: hh, head: 0, last: -1 }; fresh = true;
    }
    if (!fresh && time - h.last < 1 / 24 && time >= h.last) return h;
    h.last = time;
    use(PR.copy); f2('uRes', hw, hh); bind(0, 'uP', inTex); f4('uXP', IDENT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, h.fb);
    for (const l of fresh ? [...Array(HN).keys()] : [h.head = (h.head + 1) % HN]) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, h.t, 0, l); gl.viewport(0, 0, hw, hh); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    return h;
  }

  // read a small rendering of a texture back to the CPU
  function readSmall(r, tex, n, m) {
    if (!r.tiny || r.tiny.w !== n || r.tiny.h !== m) { free(r.tiny); r.tiny = target(n, m); }
    use(PR.copy); f2('uRes', n, m); bind(0, 'uP', tex); f4('uXP', IDENT); draw(r.tiny.fb, n, m);
    const px = new Uint8Array(n * m * 4); gl.readPixels(0, 0, n, m, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  }

  const frac = (x) => x - Math.floor(x);
  function sortPerm(r, step, inTex) {
    const P = step.P, n = Math.floor(4 + P[0] * 28), px = readSmall(r, inTex, n, n);
    const order = Math.round(P[1] * 3), amount = P[2], key = Math.round(P[3] * 2), shuffle = P[4];
    // traversal of output cells, top-left first
    const pos = [];
    if (order === 2) { // spiral from the centre outward
      const c = (n - 1) / 2, all = [];
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) all.push([x, y, Math.hypot(x - c, y - c), Math.atan2(y - c, x - c)]);
      all.sort((a, b) => a[2] - b[2] || a[3] - b[3]); for (const a of all) pos.push([a[0], a[1]]);
    } else for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      if (order === 0) pos.push([b, n - 1 - a]);
      else if (order === 1) pos.push([a, n - 1 - b]);
      else pos.push([a % 2 ? n - 1 - b : b, n - 1 - a]);
    }
    const keyOf = (x, y) => {
      const o = (y * n + x) * 4, rr = px[o] / 255, g = px[o + 1] / 255, b = px[o + 2] / 255;
      if (key === 0) return .2126 * rr + .7152 * g + .0722 * b;
      if (key === 2) return (rr - b + 1) / 2;
      const mx = Math.max(rr, g, b), mn = Math.min(rr, g, b); if (mx - mn < 1e-4) return 0;
      let hh = mx === rr ? (g - b) / (mx - mn) : mx === g ? 2 + (b - rr) / (mx - mn) : 4 + (rr - g) / (mx - mn); return ((hh / 6) + 1) % 1;
    };
    const ks = pos.map(([x, y]) => keyOf(x, y));
    const rank = ks.map((v, i) => i).sort((a, b) => ks[a] - ks[b]);
    const rk = new Float32Array(pos.length); rank.forEach((i, k) => { rk[i] = k / pos.length; });
    const sk = pos.map((_, i) => (1 - amount) * (i / pos.length) + amount * rk[i] + shuffle * frac(Math.sin(i * 12.9898 + step.seed * 78.233) * 43758.5453) * .5);
    const sorted = pos.map((_, i) => i).sort((a, b) => sk[a] - sk[b]);
    const data = new Uint8Array(32 * 32 * 4);
    sorted.forEach((srcIdx, k) => { const [ox, oy] = pos[k], [sx, sy] = pos[srcIdx]; const o = (oy * 32 + ox) * 4; data[o] = sx; data[o + 1] = sy; data[o + 3] = 255; });
    if (!r.perm) { r.perm = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, r.perm); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 32, 32);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
    gl.bindTexture(gl.TEXTURE_2D, r.perm); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 32, 32, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return r.perm;
  }

  function rdPass(r, step, inTex, hasIn, time) {
    const P = step.P, div = 1 + P[3] * 3, sw = Math.max(32, Math.round(W / div)), shh = Math.max(32, Math.round(H / div));
    let init = !!step.flags.reset;
    if (!r.st0 || r.st0.w !== sw || r.st0.h !== shh) { free(r.st0); free(r.st1); r.st0 = target(sw, shh, { half: true }); r.st1 = target(sw, shh, { half: true }); r.si = 0; init = true; }
    use(PR.rd); f2('uSz', sw, shh); bind(1, 'uIn', inTex); i1('uHasIn', hasIn ? 1 : 0); f1('uTime', time);
    f1('uF', .01 + P[0] * .08); f1('uK', .045 + P[1] * .025); f1('uInf', P[4]);
    if (init) { i1('uInit', 1); bind(0, 'uS', dummy); draw(r.st0.fb, sw, shh); r.si = 0; }
    i1('uInit', 0);
    const n = 1 + Math.round(P[2] * 15);
    for (let k = 0; k < n; k++) { const a = r.si ? r.st1 : r.st0, b = r.si ? r.st0 : r.st1; bind(0, 'uS', a.t); draw(b.fb, sw, shh); r.si = 1 - r.si; }
    return (r.si ? r.st1 : r.st0).t;
  }

  const STAGE_MODES = [0, 1, 2, 3, 4, 5, 6, 7, 9];
  let thumbT = null;

  // plan = { time, steps: [{ id, type, def, mode, P(12), ins: [{ id, back } | null] x4, prev, flags, seed, which }], show, follows: [{ id, src }], thumbs: [ids], tw }
  function render(plan) {
    for (const s of slots) if (s.el && s.fresh) upload(s);
    const out = { follows: {}, thumbs: {} };
    if (!W) return out;
    const live = new Set(plan.all);
    for (const [id, r] of R) if (!live.has(id)) { freeRes(r); R.delete(id); }
    for (const st of plan.steps) { const r = resOf(st); if (r.prev) { const t = r.cur; r.cur = r.prev; r.prev = t; } }
    const texOf = (inp) => { if (!inp) return null; const r = R.get(inp.id); if (!r) return null; return inp.back ? (r.prev ? r.prev.t : null) : r.cur.t; };
    for (const st of plan.steps) {
      const r = R.get(st.id), P = st.P, ins = st.ins.map(texOf);
      const conn = ins.map((t) => (t ? 1 : 0));
      if (st.def.stage) {
        const mode = STAGE_MODES[Math.round(P[0] * 8)];
        let flowT = dummy, range = .1;
        if (mode === 0 && ins[0] && ins[1]) { range = .03 + P[2] * .32; flowT = flowPass(r, ins[0], ins[1], range, P[3] * 1.6, 96); }
        use(PR.stage);
        f2('uRes', W, H); f1('uAsp', W / H); f1('uTime', plan.time); i1('uMode', mode);
        f1('uT', P[1]); f1('uA', P[2]); f1('uB', P[3]); f1('uC', P[4]); f1('uSeed', st.seed);
        bind(0, 'uP', ins[0] || dummy); bind(1, 'uQ', ins[1] || dummy); bind(2, 'uF', ins[2] || dummy);
        f4('uXP', IDENT); f4('uXQ', IDENT); f4('uXF', IDENT); i1('uKP', ins[0] ? 0 : 1); i1('uKQ', ins[1] ? 0 : 1); i1('uKF', ins[2] ? 0 : 2);
        bind(3, 'uFlow', flowT); f1('uRange', range);
        bind(4, 'uHist', dummyArr, gl.TEXTURE_2D_ARRAY); f1('uHead', 0); f1('uHN', 1);
        draw(r.cur.fb, W, H); mipmap(r.cur);
        continue;
      }
      let flowT = dummy, permT = dummy, stT = dummy, hist = null, range = .1;
      const p12 = new Float32Array(12); p12.set(P.subarray(0, 11));
      if (st.type === 'src') {
        const s = slots[st.which];
        p12[11] = st.flags.hold && r.prev ? 1 : 0;
        if (s && s.ready && s.el) { ins[0] = s.tex; conn[0] = 1; } else conn[0] = 0;
      }
      if (st.def.flow) {
        if (ins[0]) {
          if (!r.pin) r.pin = target(Math.max(8, W >> 1), Math.max(8, H >> 1), { mip: true });
          range = .08; flowT = flowPass(r, r.pin.t, ins[0], range, .4, Math.round(32 + (1 - P[3]) * 96));
          use(PR.copy); f2('uRes', r.pin.w, r.pin.h); bind(0, 'uP', ins[0]); f4('uXP', IDENT); draw(r.pin.fb, r.pin.w, r.pin.h); mipmap(r.pin);
        }
        p12[11] = st.flags.refresh || !st.started ? 1 : 0;
      }
      if (st.def.hist && ins[0]) hist = histPass(r, ins[0], plan.time);
      if (st.def.sort && ins[0]) permT = sortPerm(r, st, ins[0]);
      if (st.def.rd) stT = rdPass(r, st, ins[0] || dummy, !!ins[0], plan.time);
      use(PR.mod);
      f2('uRes', W, H); f1('uAsp', W / H); f1('uTime', plan.time); f1('uSeed', st.seed); i1('uMode', st.def.mode);
      for (let k = 0; k < 4; k++) bind(k, 'uI' + k, ins[k] || dummy);
      gl.uniform4i(cur.u.uC, conn[0] | 0, conn[1] | 0, conn[2] | 0, conn[3] | 0);
      bind(4, 'uSelf', r.prev ? r.prev.t : dummy); bind(5, 'uFlow', flowT); bind(6, 'uPerm', permT); bind(7, 'uST', stT);
      bind(8, 'uHist', hist ? hist.t : dummyArr, gl.TEXTURE_2D_ARRAY); f1('uHead', hist ? hist.head : 0); f1('uHN', HN);
      f1('uRange', range);
      if (st.type === 'src') { const s = slots[st.which]; const xf = s && s.ready ? cover(s.w, s.h) : IDENT; f4('uXF', xf); f1('uLB', s && s.ready ? Math.max(0, Math.log2(s.h * xf[1] / H)) : 0); }
      gl.uniform1fv(cur.u.uP, p12);
      draw(r.cur.fb, W, H); mipmap(r.cur);
    }
    // followers read the picture they watch
    for (const fo of plan.follows) { const r = R.get(fo.src); if (!r) continue; out.follows[fo.id] = readSmall(R.get(fo.src), r.cur.t, 4, 4); }
    // the screen
    const shown = plan.show != null && R.get(plan.show);
    use(PR.show); i1('uFlip', 0);
    if (shown) { bind(0, 'uTex', shown.cur.t); draw(null, W, H); }
    else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    // little scopes on the panels
    if (plan.thumbs && plan.thumbs.length) {
      const tw = plan.tw || 120, th = Math.max(8, Math.round(tw * H / W));
      if (!thumbT || thumbT.w !== tw || thumbT.h !== th) { free(thumbT); thumbT = target(tw, th); }
      for (const id of plan.thumbs) {
        const r = R.get(id); if (!r) continue;
        use(PR.show); i1('uFlip', 1); bind(0, 'uTex', r.cur.t); draw(thumbT.fb, tw, th);
        const px = new Uint8Array(tw * th * 4); gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, px);
        out.thumbs[id] = { px, w: tw, h: th };
      }
    }
    return out;
  }
  return { gl, slots, setSource, resize, render, get size() { return [W, H]; }, get half() { return HALF; } };
}
