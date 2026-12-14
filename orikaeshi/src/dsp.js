// ---------------------------------------------------------------------------
// Orikaeshi DSP. Self-contained (no outer references) so it can be stringified
// into an AudioWorklet; the same Engine runs in Node for the tests.
//
// Three loops, at three time scales:
//   1. sample: two delay loops of the Ikeda type,
//        y <- y + a * (sin(g * (y[n - T] + in) + phi) - y),
//      whose delay time T is itself bent by the loop's own output
//      (T = T0 * 2^(warp * y)), so the signal folds its amplitude and its time.
//   2. signal: the loops feed each other (couple) and the morphed output can
//      be fed back into both (reentry, after the STFT latency).
//   3. control: the morph position can be pushed by the loops' loudness ratio
//      (steer), and the loudness depends on the morph once reentry is up.
// A loaded sample (one per side, looped) is added inside the fold of its
// loop (inject), so it drives the loop rather than being mixed over it; it
// can also be sent to the morph directly (dry).
//
// The morph is a transport, not a mix: each frame the magnitude spectra of A
// and B are read as two distributions of mass over frequency and matched
// quantile by quantile (the optimal plan in 1-D). Each piece of mass travels
// from its place in A to its place in B; at t it sits t of the way along, on
// a log or linear frequency axis. Outside 0..1 the path keeps going
// (exaggeration), and what leaves the band is folded back at its edges.
// Loudness is interpolated separately and is not extrapolated.
// Phase: each output peak advances by its carried frequency and the bins
// around it share its phase (zero-phase frames, so a main lobe is in phase).
// ---------------------------------------------------------------------------
function ORIKAESHI_DSP(){
  const TAU=Math.PI*2,LN2=Math.LN2;
  const clamp=(x,a,b)=>x<a?a:(x>b?b:x);

  function makeFFT(n){
    const lev=Math.round(Math.log2(n)),rev=new Uint32Array(n),cs=new Float64Array(n/2),sn=new Float64Array(n/2);
    for(let i=0;i<n;i++){let r=0,x=i;for(let b=0;b<lev;b++){r=(r<<1)|(x&1);x>>=1}rev[i]=r}
    for(let i=0;i<n/2;i++){cs[i]=Math.cos(TAU*i/n);sn[i]=Math.sin(TAU*i/n)}
    return function(re,im,inv){
      for(let i=0;i<n;i++){const j=rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
      for(let size=2;size<=n;size<<=1){
        const half=size>>1,step=n/size;
        for(let i=0;i<n;i+=size){
          for(let j=0,k=0;j<half;j++,k+=step){
            const c=cs[k],s=inv?sn[k]:-sn[k],a=i+j,b=a+half;
            const tr=re[b]*c-im[b]*s,ti=re[b]*s+im[b]*c;
            re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;
          }
        }
      }
      if(inv)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n}
    };
  }

  // fader values; tau in ms, band in Hz
  const LOOP_A={inj:1,dry:0,tau:3.1,gain:3.4,bias:0.35,band:2600,warp:0};
  const LOOP_B={inj:1,dry:0,tau:11,gain:4,bias:1.1,band:500,warp:0};
  const MORPH_DEF={t:0.5,spread:0.12,steer:0,reentry:0,couple:0.05,geo:1};
  const OUT_DEF={level:1,listen:0};

  // The lowest gain at which a resting point of the loop (y = sin(g*y + bias))
  // turns oscillatory, i.e. its slope g*cos(g*y + bias) passes -1. Below it the
  // loop is silent unless something drives it; above it, it sounds by itself.
  // It ignores delay and band, which only push the real edge a little higher.
  function edge(bias){
    const N=600;
    for(let g=0.02;g<=10;g+=0.01){
      let prev=null;
      for(let i=0;i<=N;i++){
        const y=-1.2+2.4*i/N,f=Math.sin(g*y+bias)-y;
        if(prev!==null&&(f<0)!==(prev<0)){
          let a=y-2.4/N,b=y;const fa=Math.sin(g*a+bias)-a;
          for(let k=0;k<40;k++){const m=(a+b)/2,fm=Math.sin(g*m+bias)-m;if((fm<0)===(fa<0))a=m;else b=m}
          const ys=(a+b)/2;if(g*Math.cos(g*ys+bias)<-1)return Math.round(g*100)/100;
        }
        prev=f;
      }
    }
    return 10;
  }

  // ---------- one nonlinear delay loop ----------
  class Loop{
    constructor(sr,seed){
      this.sr=sr;this.N=1<<17;this.mask=this.N-1;this.buf=new Float32Array(this.N);this.w=0;
      this.y=seed;this.d=0;this.out=0;this.T=sr*0.004;
      this.tau=sr*0.004;this.g=3;this.ph=0;this.a=0.3;this.wp=0;
      this.hx=0;this.hy=0;
    }
    tick(ext,q,sm){
      this.tau+=(q.tauS-this.tau)*sm;this.g+=(q.g-this.g)*sm;this.ph+=(q.ph-this.ph)*sm;
      this.a+=(q.a-this.a)*sm;this.wp+=(q.warp-this.wp)*sm;
      // the loop bends its own delay time
      let T=this.tau*Math.exp(LN2*this.wp*this.y);
      if(T<3)T=3;else if(T>this.N-8)T=this.N-8;
      this.T=T;
      const m=this.mask,b=this.buf,rp=this.w-T,i0=Math.floor(rp),f=rp-i0;
      const x0=b[(i0-1)&m],x1=b[i0&m],x2=b[(i0+1)&m],x3=b[(i0+2)&m];
      const c1=0.5*(x2-x0),c2=x0-2.5*x1+2*x2-0.5*x3,c3=0.5*(x3-x0)+1.5*(x1-x2);
      const d=((c3*f+c2)*f+c1)*f+x1;
      this.d=d;
      // the fold: sin is bounded and not monotonic, so the loop can double its period and go chaotic
      const v=Math.sin(this.g*(d+ext)+this.ph);
      this.y+=this.a*(v-this.y);
      b[this.w]=this.y;this.w=(this.w+1)&m;
      // DC is part of the dynamics inside the loop; it is removed only on the way out
      const hp=this.y-this.hx+0.9987*this.hy;this.hx=this.y;this.hy=hp;this.out=hp;
      return hp;
    }
  }

  // ---------- spectral transport between A and B ----------
  class Spectral{
    constructor(sr){
      const N=2048,H=512,K=N/2+1;
      this.sr=sr;this.N=N;this.H=H;this.K=K;this.fft=makeFFT(N);
      this.win=new Float64Array(N);for(let n=0;n<N;n++)this.win[n]=0.5-0.5*Math.cos(TAU*n/N);
      this.inA=new Float32Array(N);this.inB=new Float32Array(N);this.ip=0;this.cnt=0;
      this.ola=[new Float64Array(N),new Float64Array(N)];this.op=0;
      const F=()=>new Float64Array(N),G=()=>new Float64Array(K);
      this.re=F();this.im=F();this.re2=F();this.im2=F();
      this.mA=G();this.mB=G();this.fA=G();this.fB=G();this.lfA=G();this.lfB=G();this.pA=G();this.pB=G();
      this.W=G();this.V=G();this.Mo=G();this.tmp=G();this.pk=new Int32Array(K);this.pph=G();
      this.phi=[G(),G()];this.mOut=G();
      this.LK=G();for(let k=1;k<K;k++)this.LK[k]=Math.log(k);
      this.o=[0,0];this.SA=0;this.SB=0;this.dist=0;this.tUsed=[0,0];this.rho=0;this.frames=0;
      // visual data, filled when asked
      this.want=false;this.ready=false;this.NQ=64;this.qA=new Float32Array(64);this.qB=new Float32Array(64);
      this.NB=96;this.bA=new Float32Array(96);this.bB=new Float32Array(96);this.bO=new Float32Array(96);
      this.edges=new Int32Array(97);
      for(let i=0;i<=96;i++){const hz=30*Math.pow((sr/2)/30,i/96);this.edges[i]=clamp(Math.round(hz*N/sr),1,K-1)}
    }
    tick(a,b,S){
      const N=this.N,msk=N-1;
      const k=this.op;this.o[0]=this.ola[0][k];this.o[1]=this.ola[1][k];this.ola[0][k]=0;this.ola[1][k]=0;this.op=(k+1)&msk;
      this.inA[this.ip]=a;this.inB[this.ip]=b;this.ip=(this.ip+1)&msk;
      if(++this.cnt>=this.H){this.cnt=0;this.frame(S)}
    }
    analyse(buf,mag,fr,lf,prev){
      const N=this.N,K=this.K,h=N/2,w=this.win,re=this.re,im=this.im,msk=N-1,H=this.H;
      for(let n=0;n<N;n++){const j=(n+h)&msk;re[j]=buf[(this.ip+n)&msk]*w[n];im[j]=0}
      this.fft(re,im,false);
      let S=0;const adv=TAU*H/N,sc=N/(TAU*H);
      for(let k=0;k<K;k++){
        const r=re[k],i=im[k],m=Math.sqrt(r*r+i*i),p=Math.atan2(i,r);
        let dp=p-prev[k]-adv*k;dp-=TAU*Math.round(dp/TAU);prev[k]=p;
        let f=k+dp*sc;if(f<0.5)f=0.5;else if(f>K-1.001)f=K-1.001;
        fr[k]=f;lf[k]=Math.log(f);
        mag[k]=k===0?0:m;S+=mag[k];
      }
      return S;
    }
    // where a piece of mass from A bin i and B bin j sits at t; the result goes into this.x / this.nu
    frame(S){
      const N=this.N,K=this.K,H=this.H,h=N/2,msk=N-1;
      if(!this.prevA){this.prevA=new Float64Array(K);this.prevB=new Float64Array(K)}
      const SA=this.analyse(this.inA,this.mA,this.fA,this.lfA,this.prevA);
      const SB=this.analyse(this.inB,this.mB,this.fB,this.lfB,this.prevB);
      this.SA=SA;this.SB=SB;this.frames++;
      const quiet=1e-6;
      // the loops' loudness ratio, for steering
      this.rho=(SA>quiet||SB>quiet)?Math.tanh(0.5*Math.log((SA+quiet)/(SB+quiet))):0;
      const t0=S.t+S.steer*1.5*this.rho;
      const tc=[t0-S.spread,t0+S.spread];
      const geo=S.geo>0.5,LMAX=Math.log(K-1.001),XMAX=K-1.001;
      for(let c=0;c<2;c++){
        const t=tc[c];this.tUsed[c]=t;
        const W=this.W,V=this.V;W.fill(0);V.fill(0);
        let dist=0;
        if(SA>quiet||SB>quiet){
          // a silent side does not pull: it takes the other's shape
          const ma=SA>quiet?this.mA:this.mB,mb=SB>quiet?this.mB:this.mA;
          const sa=SA>quiet?SA:SB,sb=SB>quiet?SB:SA;
          const fa=SA>quiet?this.fA:this.fB,fb=SB>quiet?this.fB:this.fA;
          const la=SA>quiet?this.lfA:this.lfB,lb=SB>quiet?this.lfB:this.lfA;
          let i=1,j=1,ra=ma[1]/sa,rb=mb[1]/sb;
          const LK=this.LK;
          while(true){
            const m=ra<rb?ra:rb;
            if(m>0){
              let x,nu;
              if(geo){
                const lx=LK[i]+t*(LK[j]-LK[i]);x=Math.exp(lx>LMAX?2*LMAX-lx:(lx<0?-lx:lx));
                const ln=la[i]+t*(lb[j]-la[i]);nu=Math.exp(ln>LMAX?2*LMAX-ln:(ln<0?-ln:ln));
                dist+=m*Math.abs(LK[j]-LK[i]);
              }else{
                x=i+t*(j-i);nu=fa[i]+t*(fb[j]-fa[i]);
                dist+=m*Math.abs(j-i);
              }
              // fold back whatever left the band (more than once if it went far)
              for(let r=0;r<4&&(x<1||x>XMAX);r++)x=x<1?2-x:2*XMAX-x;
              for(let r=0;r<4&&(nu<0.5||nu>XMAX);r++)nu=nu<0.5?1-nu:2*XMAX-nu;
              x=clamp(x,1,XMAX);nu=clamp(nu,0.5,XMAX);
              const k0=Math.floor(x),fr=x-k0,w0=m*(1-fr),w1=m*fr;
              W[k0]+=w0;W[k0+1]+=w1;V[k0]+=w0*nu;V[k0+1]+=w1*nu;
            }
            ra-=m;rb-=m;
            if(ra<=1e-12){if(++i>=K)break;ra=ma[i]/sa}
            if(rb<=1e-12){if(++j>=K)break;rb=mb[j]/sb}
          }
          const tl=clamp(t,0,1),St=(1-tl)*SA+tl*SB;
          for(let k=0;k<K;k++)this.Mo[k]=W[k]*St;
        }else this.Mo.fill(0);
        if(c===0)this.dist=geo?dist/LN2:dist*this.sr/N;
        this.synth(c);
      }
      if(this.want)this.visual(geo);
    }
    synth(c){
      const N=this.N,K=this.K,H=this.H,h=N/2,msk=N-1,Mo=this.Mo,W=this.W,V=this.V,ph=this.phi[c],tmp=this.tmp,pk=this.pk,pph=this.pph;
      const adv=TAU*H/N;
      let mx=0;for(let k=1;k<K;k++)if(Mo[k]>mx)mx=Mo[k];
      const floor=mx*1e-5;
      let np=0;
      for(let k=1;k<K-1;k++)if(Mo[k]>floor&&Mo[k]>Mo[k-1]&&Mo[k]>=Mo[k+1])pk[np++]=k;
      if(np===0){for(let k=0;k<K;k++)ph[k]+=adv*k}
      else{
        for(let q=0;q<np;q++){const p=pk[q],nu=W[p]>0?V[p]/W[p]:p;let v=ph[p]+adv*nu;v-=TAU*Math.round(v/TAU);pph[q]=v}
        let start=0;
        for(let q=0;q<np;q++){
          const p=pk[q];let end=K;
          if(q<np-1){const p2=pk[q+1];let mi=p+1;for(let k=p+2;k<p2;k++)if(Mo[k]<Mo[mi])mi=k;end=mi}
          const v=pph[q];for(let k=start;k<end;k++)tmp[k]=v;
          start=end;
        }
        for(let k=0;k<K;k++)ph[k]=tmp[k];
      }
      if(c===0)for(let k=0;k<K;k++)this.mOut[k]=Mo[k];
      const re=this.re2,im=this.im2;
      for(let k=0;k<K;k++){re[k]=Mo[k]*Math.cos(ph[k]);im[k]=Mo[k]*Math.sin(ph[k])}
      im[0]=0;im[h]=0;
      for(let k=1;k<h;k++){re[N-k]=re[k];im[N-k]=-im[k]}
      this.fft(re,im,true);
      const w=this.win,o=this.ola[c],op=this.op;
      for(let n=0;n<N;n++)o[(op+n)&msk]+=re[(n+h)&msk]*w[n]/1.5;
    }
    visual(geo){
      const K=this.K,sr=this.sr,N=this.N,NQ=this.NQ;
      const quant=(m,S,q)=>{
        if(S<=1e-9){q.fill(0);return}
        let acc=0,k=1;
        for(let u=0;u<NQ;u++){
          const target=(u+0.5)/NQ*S;
          while(k<K-1&&acc+m[k]<target){acc+=m[k];k++}
          const fr=m[k]>0?(target-acc)/m[k]:0;
          q[u]=(k-0.5+fr)*sr/N;
        }
      };
      quant(this.mA,this.SA,this.qA);quant(this.mB,this.SB,this.qB);
      const band=(m,b)=>{for(let i=0;i<this.NB;i++){let a=0;const e0=this.edges[i],e1=Math.max(e0+1,this.edges[i+1]);for(let k=e0;k<e1&&k<K;k++)if(m[k]>a)a=m[k];b[i]=20*Math.log10(a/(N/4)+1e-9)}};
      band(this.mA,this.bA);band(this.mB,this.bB);band(this.mOut,this.bO);
      this.want=false;this.ready=true;
    }
  }

  // ---------- the whole instrument ----------
  class Engine{
    constructor(sr){
      this.sr=sr;this.run=false;this.g=0;this.env=0;this.z=0;this.k=0;this.kick=-1;
      this.A=new Loop(sr,0.013);this.B=new Loop(sr,-0.021);this.S=new Spectral(sr);
      this.P={a:Object.assign({},LOOP_A),b:Object.assign({},LOOP_B),m:Object.assign({},MORPH_DEF),o:Object.assign({},OUT_DEF)};
      this.qa={};this.qb={};this.dirty=true;this.peak=0;
      // the two samples: mono, looped
      this.smp=[{buf:null,ph:0},{buf:null,ph:0}];this.ij=[1,1];this.dr=[0,0];
      const sm=1-Math.exp(-1/(0.04*sr));this.sm=sm;
      // phase portraits: (y, y delayed) pairs
      this.SC=1024;this.sc=[new Float32Array(this.SC*2),new Float32Array(this.SC*2)];this.scw=[0,0];this.scd=[0,0];
      // the loops start already settled, with sound in them
      this.prepare();this.A.tau=this.qa.tauS;this.B.tau=this.qb.tauS;
      for(const [L,q] of [[this.A,this.qa],[this.B,this.qb]]){L.g=q.g;L.ph=q.ph;L.a=q.a;L.wp=q.warp}
    }
    handle(d){
      if(d.t==='p'){const [g,k]=d.k.split('.');if(this.P[g]&&(k in this.P[g])){this.P[g][k]=d.v;this.dirty=true}}
      else if(d.t==='set'){for(const g in d.v)if(this.P[g])Object.assign(this.P[g],d.v[g]);this.dirty=true}
      else if(d.t==='run')this.run=!!d.v;
      else if(d.t==='kick')this.kick=0;
      else if(d.t==='buf'){const s=this.smp[d.side];s.buf=d.data&&d.data.length>1?d.data:null;s.ph=0}
      else if(d.t==='seek'){const s=this.smp[d.side];if(s.buf)s.ph=Math.floor(clamp(d.pos,0,0.9999)*s.buf.length)}
    }
    prepare(){
      const sr=this.sr;
      for(const [p,q] of [[this.P.a,this.qa],[this.P.b,this.qb]]){
        q.tauS=clamp(p.tau,0.05,800)*sr/1000;q.g=p.gain;q.ph=p.bias;q.warp=p.warp;
        q.a=1-Math.exp(-TAU*clamp(p.band,20,sr*0.45)/sr);
      }
      this.dirty=false;
    }
    render(L,R,n){
      if(!this.run&&this.g<1e-4&&!this.preview){L.fill(0);R.fill(0);this.g=0;return}
      if(this.dirty)this.prepare();
      const P=this.P,M=P.m,A=this.A,B=this.B,S=this.S,sm=this.sm,sr=this.sr;
      const target=this.run?1:0,lv=P.o.level,listen=Math.round(P.o.listen);
      const c=M.couple,re=M.reentry,sa=this.smp[0],sb=this.smp[1];
      const tia=P.a.inj,tib=P.b.inj,tda=P.a.dry,tdb=P.b.dry;
      for(let i=0;i<n;i++){
        let ka=0;
        if(this.kick>=0){const n2=this.kick++;ka=0.9*Math.exp(-n2/(0.004*sr))*Math.sin(n2*0.11);if(n2>sr*0.05)this.kick=-1}
        let va=0,vb=0;
        if(sa.buf){va=sa.buf[sa.ph];if(++sa.ph>=sa.buf.length)sa.ph=0}
        if(sb.buf){vb=sb.buf[sb.ph];if(++sb.ph>=sb.buf.length)sb.ph=0}
        const ij=this.ij,dr=this.dr;
        ij[0]+=(tia-ij[0])*sm;ij[1]+=(tib-ij[1])*sm;dr[0]+=(tda-dr[0])*sm;dr[1]+=(tdb-dr[1])*sm;
        const ya=A.y,yb=B.y,z=this.z*re;
        const la=A.tick(c*yb+z+ka+ij[0]*va,this.qa,sm),lb=B.tick(c*ya-z-ka+ij[1]*vb,this.qb,sm);
        const oa=la+dr[0]*(va-la),ob=lb+dr[1]*(vb-lb);
        S.tick(oa*0.5,ob*0.5,M);
        let l=S.o[0],r=S.o[1];
        this.z=0.5*(l+r);
        if(listen===1){l=r=oa*0.5}else if(listen===2){l=r=ob*0.5}else if(listen===3){l=oa*0.5;r=ob*0.5}
        // the only normalisation is here, at the edge: a peak follower, then a soft clip
        l*=lv;r*=lv;
        const pk=Math.max(Math.abs(l),Math.abs(r));
        this.env=pk>this.env?this.env+(pk-this.env)*0.2:this.env*0.99985;
        const lg=this.env>0.9?0.9/this.env:1;
        this.g+=(target-this.g)*0.0015;
        l=Math.tanh(l*lg)*this.g;r=Math.tanh(r*lg)*this.g;
        if(!(l>-2&&l<2))l=0;if(!(r>-2&&r<2))r=0;
        L[i]=l;R[i]=r;
        this.peak=Math.max(this.peak*0.9995,Math.abs(l),Math.abs(r));
        // portraits, decimated so a few periods fit
        for(let s=0;s<2;s++){
          const Lp=s?B:A,dec=Math.max(1,Math.round(Lp.T*6/this.SC));
          if(++this.scd[s]>=dec){this.scd[s]=0;const w=this.scw[s],a=this.sc[s];a[w*2]=Lp.y;a[w*2+1]=Lp.d;this.scw[s]=(w+1)%this.SC}
        }
      }
    }
    // a snapshot for the screen; the spectral side is filled at its next frame
    status(){
      const S=this.S;S.want=true;this.k++;
      const port=s=>{const a=this.sc[s],w=this.scw[s],o=new Float32Array(this.SC*2);for(let i=0;i<this.SC;i++){const j=(w+i)%this.SC;o[i*2]=a[j*2];o[i*2+1]=a[j*2+1]}return o};
      const hd=s=>s.buf?s.ph/s.buf.length:-1;
      const st={k:this.k,pk:this.peak,ha:hd(this.smp[0]),hb:hd(this.smp[1]),ta:this.A.T*1000/this.sr,tb:this.B.T*1000/this.sr,pa:port(0),pb:port(1),
        tL:S.tUsed[0],tR:S.tUsed[1],dist:S.dist,rho:S.rho,sa:S.SA,sb:S.SB};
      if(S.ready){st.qA=S.qA.slice();st.qB=S.qB.slice();st.bA=S.bA.slice();st.bB=S.bB.slice();st.bO=S.bO.slice()}
      return st;
    }
  }
  return{Engine,Loop,Spectral,edge,LOOP_A,LOOP_B,MORPH_DEF,OUT_DEF,makeFFT};
}
if(typeof module!=='undefined')module.exports=ORIKAESHI_DSP;
