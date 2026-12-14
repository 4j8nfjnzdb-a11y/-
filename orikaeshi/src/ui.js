// ---------------------------------------------------------------------------
// Orikaeshi UI: faders, scenes, the transport picture and the two phase
// portraits. Before sound starts, a copy of the engine runs silently here so
// the picture is already moving; once sound starts the worklet takes over.
// ---------------------------------------------------------------------------
{
const DSP=ORIKAESHI_DSP();
const $=id=>document.getElementById(id);
const clamp=(x,a,b)=>x<a?a:(x>b?b:x);
const hz=v=>v>=1000?(v/1000).toFixed(v>=10000?1:2)+' kHz':v.toFixed(0)+' Hz';
const f2=v=>v.toFixed(2);
const sg=v=>(v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(2);

// ---------- faders ----------
const LOOP_F=[
  {k:'inj',l:'注入',min:0,max:4,fmt:f2,hint:'素材をループの折りの内側に足す量。'},
  {k:'dry',l:'素通し',min:0,max:1,fmt:f2,hint:'素材をループを通さず運びへ送る割合。'},
  {k:'tau',l:'遅延',min:0.1,max:400,log:1,fmt:v=>(v<10?v.toFixed(2):v.toFixed(1))+' ms',hint:'一周の長さ。だいたい 2 周ぶんが一つの周期になります。'},
  {k:'gain',l:'折り',min:0,max:10,fmt:f2,hint:'縦線（境目）より下ではループは止まり、素材が来たときだけ鳴ります。上ではループ自身が発振し、さらに上げると乱れます。境目は偏りで動きます。'},
  {k:'bias',l:'偏り',min:-3.14,max:3.14,fmt:sg},
  {k:'band',l:'帯域',min:50,max:16000,log:1,fmt:hz},
  {k:'warp',l:'時間の歪み',min:0,max:2,fmt:v=>v.toFixed(2)+' oct',hint:'自分の出力で遅延時間を曲げます。'},
];
const MORPH_F=[
  {k:'t',l:'位置',min:-1,max:2,fmt:f2,hint:'0 が A、1 が B。外側は道の延長（誇張）。'},
  {k:'geo',l:'道の軸',seg:[['対数',1],['線形',0]]},
  {k:'spread',l:'左右の開き',min:0,max:0.8,fmt:f2},
  {k:'couple',l:'結合',min:-1,max:1,fmt:sg,hint:'ループどうしが互いの出力を入力に足します。'},
  {k:'reentry',l:'再入',min:0,max:2,fmt:f2,hint:'運んだ音をループへ戻します。運びが再帰の内側に入ります。'},
  {k:'steer',l:'操舵',min:-1,max:1,fmt:sg,hint:'＋ で音量の小さい方へ、− で大きい方へ、位置が押されます。'},
  {g:'o',k:'level',l:'音量',min:0,max:2,fmt:f2},
];
const DEF={a:DSP.LOOP_A,b:DSP.LOOP_B,m:DSP.MORPH_DEF,o:DSP.OUT_DEF};
// a side with a sample starts driven: the loop sits a little below its own oscillation, so it sounds when the sample comes
const driven=bias=>({gain:Math.round(edgeOf(bias)*85)/100,inj:2,band:9000});
const SMP=[null,null];
const fresh=()=>({a:{...DEF.a,...(SMP[0]?driven(DEF.a.bias):{})},b:{...DEF.b,...(SMP[1]?driven(DEF.b.bias):{})},m:{...DEF.m},o:{...DEF.o}});
let ST=fresh();
const KEY='orikaeshi.v1';
try{const s=JSON.parse(localStorage.getItem(KEY)||'null');if(s)for(const g in ST)for(const k in ST[g])if(s[g]&&typeof s[g][k]==='number'&&isFinite(s[g][k]))ST[g][k]=s[g][k]}catch(e){}
let saveT=0;
const save=()=>{clearTimeout(saveT);saveT=setTimeout(()=>{try{localStorage.setItem(KEY,JSON.stringify(ST))}catch(e){}},300)};

const toPos=(d,v)=>d.log?Math.log(v/d.min)/Math.log(d.max/d.min)*1000:(v-d.min)/(d.max-d.min)*1000;
const toVal=(d,p)=>d.log?d.min*Math.pow(d.max/d.min,p/1000):d.min+(d.max-d.min)*p/1000;
const ctrls=[];
function build(host,group,defs){
  host.insertAdjacentHTML('beforeend',defs.map(d=>{
    const g=d.g||group,id=`${g}-${d.k}`;
    if(d.seg)return `<div class="f"><span class="l">${d.l}</span><span></span><div class="seg" id="${id}" role="group" aria-label="${d.l}">${d.seg.map(([t,v])=>`<button data-v="${v}">${t}</button>`).join('')}</div></div>`;
    return `<label class="f"><span class="l" data-reset="${id}">${d.l}</span><output id="${id}-o"></output><span class="rng"><input type="range" id="${id}" min="0" max="1000" step="1">${d.k==='gain'?`<i class="mk" id="${id}-mk"></i>`:''}</span>${d.hint&&group!=='b'?`<small>${d.hint}</small>`:''}</label>`;
  }).join(''));
  for(const d of defs){
    const g=d.g||group,id=`${g}-${d.k}`,el=$(id);
    const c={g,d,el,set(v,quiet){
      ST[g][d.k]=v;
      if(d.seg){for(const b of el.children)b.setAttribute('aria-pressed',String(+b.dataset.v===v))}
      else{el.value=String(Math.round(toPos(d,v)));$(id+'-o').textContent=d.fmt(v)}
      if((g==='a'||g==='b')&&(d.k==='gain'||d.k==='bias'))showEdge(g);
      if(!quiet){send({t:'p',k:`${g}.${d.k}`,v});save();markScene(null)}
    }};
    ctrls.push(c);
    if(d.seg)el.addEventListener('click',e=>{const b=e.target.closest('button');if(b)c.set(+b.dataset.v)});
    else el.addEventListener('input',()=>c.set(toVal(d,+el.value)));
  }
}
// the edge of the loop's own oscillation, as a mark on its 折り fader
const EDGE=new Map(),edgeOf=b=>{const k=b.toFixed(3);if(!EDGE.has(k))EDGE.set(k,DSP.edge(b));return EDGE.get(k)};
function showEdge(g){
  const e=edgeOf(ST[g].bias),gd=LOOP_F.find(d=>d.k==='gain'),mk=$(`${g}-gain-mk`);if(!mk)return;
  mk.style.left=`calc(11px + (100% - 22px) * ${toPos(gd,e)/1000})`;
  $(`${g}-gain-o`).textContent=`${gd.fmt(ST[g].gain)}（境目 ${e.toFixed(2)}）`;
}
build($('la'),'a',LOOP_F);build($('mo'),'m',MORPH_F);build($('lb'),'b',LOOP_F);
// press a label twice to reset that fader
let lastL=null,lastT=0;
document.addEventListener('click',e=>{
  const l=e.target.closest('[data-reset]');if(!l)return;
  e.preventDefault();
  const now=Date.now();
  if(lastL===l&&now-lastT<450){const c=ctrls.find(c=>`${c.g}-${c.d.k}`===l.dataset.reset);if(c)c.set(fresh()[c.g][c.d.k]);lastL=null}
  else{lastL=l;lastT=now}
});
const syncAll=()=>{for(const c of ctrls)c.set(ST[c.g][c.d.k],true);for(const b of $('listen').children)b.setAttribute('aria-pressed',String(+b.dataset.v===ST.o.listen))};

// ---------- scenes ----------
const SCENES=[
  ['初期',{},'A は 3 ms の明るい乱れ、B は 11 ms の低いうなり。位置 0.5 は二つの平均ではなく、運ばれている途中の場所です。'],
  ['縁',{a:{gain:2.05},b:{gain:2.4,tau:13}},'どちらの折りも、止まる手前まで下げました。鳴っては細る境目です。'],
  ['近い二つ',{b:{tau:3.3,gain:3.6,bias:0.35,band:2600},m:{couple:0.6}},'B を A とほぼ同じ設定にしました。波形どうしはほとんど相関していないのに、スペクトルが似ているので隔たりは小さく、運んでも動くものがありません。運びが見ているのは分布だけです。'],
  ['誇張',{m:{t:1.8,spread:0.3}},'位置を B の先へ。A から B への差を、B を越えてさらに延ばします。帯域の端を越えたぶんは折り返されます。'],
  ['再入',{m:{reentry:1.2,steer:0.6}},'運んだ音をループへ戻します。運びが外側の加工ではなく再帰の一部になり、操舵で位置も二つの音量差に揺らされます。'],
  ['時間の歪み',{a:{warp:0.8},b:{warp:0.5}},'ループが自分の出力で遅延時間を曲げます。乱れが増えそうですが、実際には周期に引き込まれやすくなります。'],
  ['線形',{m:{geo:0,spread:0.25}},'周波数を対数でなく線形の道で運びます。低い側の動きが大きくなり、端での折り返しが起きやすくなります。'],
];
$('scenes').innerHTML='<span class="lab">場面</span>'+SCENES.map((s,i)=>`<button data-i="${i}">${s[0]}</button>`).join('');
function markScene(i){for(const b of $('scenes').querySelectorAll('button'))b.setAttribute('aria-pressed',String(+b.dataset.i===i))}
$('scenes').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  const [,patch,text]=SCENES[+b.dataset.i];
  const level=ST.o.level,listen=ST.o.listen;
  ST=fresh();ST.o.level=level;ST.o.listen=listen;
  for(const g in patch)Object.assign(ST[g],patch[g]);
  syncAll();send({t:'set',v:ST});save();markScene(+b.dataset.i);msg(text);
});
const msg=t=>{$('msg').textContent=t};

$('listen').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  ST.o.listen=+b.dataset.v;syncAll();send({t:'p',k:'o.listen',v:ST.o.listen});save();
});
$('kick').addEventListener('click',()=>send({t:'kick'}));

// ---------- engines ----------
// prev: a silent copy here for the picture; node: the worklet once sound starts
const prev=new DSP.Engine(48000);prev.preview=true;prev.handle({t:'set',v:ST});
let ctx=null,node=null,sp=null,outGain=null,playing=false,STATUS=null,fresh1=false;
function send(m){prev.handle(m);if(node)node.port.postMessage(m);else if(sp)sp.eng.handle(m)}
const WSRC=`const ORIKAESHI_DSP=${ORIKAESHI_DSP.toString()};
const DSP=ORIKAESHI_DSP();
class OrikaeshiProc extends AudioWorkletProcessor{
  constructor(){super();this.e=new DSP.Engine(sampleRate);this.n=0;this.port.onmessage=ev=>this.e.handle(ev.data)}
  process(ins,outs){const o=outs[0];this.e.render(o[0],o[1]||o[0],o[0].length);if(this.e.run&&++this.n%12===0)this.port.postMessage(this.e.status());return true}
}
registerProcessor('orikaeshi',OrikaeshiProc);`;
async function ensureAudio(){
  if(ctx)return;
  const AC=window.AudioContext||window.webkitAudioContext;ctx=new AC();
  outGain=ctx.createGain();outGain.connect(ctx.destination);
  try{
    if(!ctx.audioWorklet||!window.AudioWorkletNode)throw new Error('no worklet');
    const url=URL.createObjectURL(new Blob([WSRC],{type:'application/javascript'}));
    await Promise.race([ctx.audioWorklet.addModule(url),new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),5000))]);
    node=new AudioWorkletNode(ctx,'orikaeshi',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
    node.port.onmessage=e=>{STATUS=e.data;fresh1=true};node.connect(outGain);
  }catch(err){
    node=null;const eng=new DSP.Engine(ctx.sampleRate);
    sp=ctx.createScriptProcessor(2048,0,2);sp.eng=eng;
    sp.onaudioprocess=e=>{const ob=e.outputBuffer;eng.render(ob.getChannelData(0),ob.getChannelData(1),ob.length);if(eng.run){STATUS=eng.status();fresh1=true}};
    sp.connect(outGain);
  }
  send({t:'set',v:ST});
  for(const i of [0,1])if(SMP[i])send({t:'buf',side:i,data:SMP[i].data});
}
$('play').addEventListener('click',async()=>{
  try{await ensureAudio();if(ctx.state!=='running')await ctx.resume()}catch(e){msg('このブラウザでは音を出せませんでした。');return}
  playing=!playing;send({t:'run',v:playing});
  $('play').setAttribute('aria-pressed',String(playing));$('play').textContent=playing?'■ 止める':'▶ 鳴らす';
});

// ---------- recording (offered only where the page may save a file) ----------
let DL=null,rec=null,recDest=null,chunks=[],recStart=0,recTick=0;
if(window.claude&&typeof window.claude.use==='function'){window.claude.use('downloads').then(x=>{DL=x;if(x)$('rec').hidden=false}).catch(()=>{})}
$('rec').addEventListener('click',async()=>{
  if(rec){rec.stop();return}
  await ensureAudio();
  if(!window.MediaRecorder||!ctx.createMediaStreamDestination){msg('このブラウザは録音に対応していません。');return}
  const t=[['audio/webm;codecs=opus','webm'],['audio/webm','webm'],['audio/mp4','mp4']].find(([m])=>MediaRecorder.isTypeSupported(m));
  if(!t){msg('このブラウザで使える録音形式がありません。');return}
  if(!recDest){recDest=ctx.createMediaStreamDestination();outGain.connect(recDest)}
  rec=new MediaRecorder(recDest.stream,{mimeType:t[0]});chunks=[];
  rec.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data)};
  rec.onstop=async()=>{
    const blob=new Blob(chunks,{type:t[0]});rec=null;clearInterval(recTick);
    $('rec').setAttribute('aria-pressed','false');$('rec').textContent='録音';$('rectime').textContent='';
    const d=new Date(),p=n=>String(n).padStart(2,'0'),name=`orikaeshi-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${t[1]}`;
    if(!blob.size||!DL)return;
    try{await DL.save({filename:name,data:blob});msg(`「${name}」を保存しました。`)}
    catch(e){msg(e&&e.code==='declined'?'保存を取りやめました。':'この表示ではファイルを保存できませんでした。')}
  };
  rec.start(1000);recStart=Date.now();
  $('rec').setAttribute('aria-pressed','true');$('rec').textContent='録音を止めて保存';
  recTick=setInterval(()=>{const s=Math.floor((Date.now()-recStart)/1000);$('rectime').textContent=`${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`},500);
  if(!playing)$('play').click();
});

// ---------- samples ----------
const SIDES=['a','b'],NAMES=['A','B'];
const decode=ab=>new Promise((res,rej)=>{const p=ctx.decodeAudioData(ab,res,rej);if(p&&p.then)p.then(res,rej)});
// remembered between visits, in this browser only
const IDB={
  db:null,
  async open(){if(this.db)return this.db;if(!window.indexedDB)throw new Error('no idb');this.db=await new Promise((res,rej)=>{const r=indexedDB.open('orikaeshi',1);r.onupgradeneeded=()=>r.result.createObjectStore('files');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});return this.db},
  async op(mode,f){const db=await this.open();return new Promise((res,rej)=>{const tx=db.transaction('files',mode),r=f(tx.objectStore('files'));tx.oncomplete=()=>res(r&&r.result);tx.onerror=()=>rej(tx.error)})},
  get(k){return this.op('readonly',s=>s.get(k)).catch(()=>null)},
  put(k,v){return this.op('readwrite',s=>s.put(v,k)).catch(()=>null)},
  del(k){return this.op('readwrite',s=>s.delete(k)).catch(()=>null)},
};
async function readSample(bytes){
  await ensureAudio();
  const audio=await decode(bytes.slice(0));
  const n=Math.min(audio.length,Math.round(audio.sampleRate*600)),ch=audio.numberOfChannels,data=new Float32Array(n);
  for(let c=0;c<ch;c++){const d=audio.getChannelData(c);for(let i=0;i<n;i++)data[i]+=d[i]/ch}
  // peaks for the waveform
  const P=600,pk=new Float32Array(P*2),step=n/P;
  for(let j=0;j<P;j++){let lo=0,hi=0;const e=Math.min(n,Math.floor((j+1)*step));for(let i=Math.floor(j*step);i<e;i++){const v=data[i];if(v<lo)lo=v;else if(v>hi)hi=v}pk[j*2]=lo;pk[j*2+1]=hi}
  return {data,pk,sec:n/audio.sampleRate,cut:audio.length>n};
}
function showSample(i){
  const g=SIDES[i],s=SMP[i];
  $('fn-'+g).textContent=s?`${s.name}（${s.sec<60?s.sec.toFixed(1)+' 秒':Math.floor(s.sec/60)+' 分 '+Math.round(s.sec%60)+' 秒'}）`:'素材なし';
  $('clr-'+g).hidden=!s;drawWave(i);
}
async function loadFile(i,file){
  if(!file)return;
  if(!/\.(mp3|wav|wave)$/i.test(file.name)&&!/audio\/(mpeg|mp3|wav|x-wav|wave|vnd\.wave)/i.test(file.type)){msg('MP3 か WAV のファイルを選んでください。');return}
  const g=SIDES[i];msg(`「${file.name}」を読んでいます…`);
  try{
    const bytes=await file.arrayBuffer();
    const r=await readSample(bytes);
    const was=SMP[i];SMP[i]={name:file.name,...r};
    send({t:'buf',side:i,data:r.data});showSample(i);
    IDB.put(g,{name:file.name,bytes});
    let note='';
    const ed=edgeOf(ST[g].bias);
    if(!was&&ST[g].gain>=ed){
      const dv=driven(ST[g].bias);
      for(const k in dv){const c=ctrls.find(c=>c.g===g&&c.d.k===k);if(c)c.set(dv[k])}
      note=`ループ ${NAMES[i]} は自分で発振していたので、素材に駆動される側へ移しました（折り ${dv.gain.toFixed(2)}、境目 ${ed.toFixed(2)} の手前。注入 ${dv.inj.toFixed(2)}、帯域 ${hz(dv.band)}）。折りを境目より上げると、ループ自身の発振が素材を覆います。`;
    }
    msg(`${NAMES[i]} に「${file.name}」を入れました。${r.cut?'10 分を超えたぶんは使いません。':''}${note}`);
  }catch(e){msg(`「${file.name}」を読み込めませんでした。MP3 か WAV で、ブラウザが再生できるものを選んでください。`)}
}
for(const [i,g] of SIDES.entries()){
  const inp=$('file-'+g),wv=$('wv-'+g),strip=$('l'+g);
  inp.addEventListener('change',()=>{loadFile(i,inp.files[0]);inp.value=''});
  $('clr-'+g).addEventListener('click',()=>{SMP[i]=null;send({t:'buf',side:i,data:null});showSample(i);IDB.del(g);msg(`${NAMES[i]} の素材を外しました。ループはいまの設定のまま、自分だけで鳴るか止まります。`)});
  const seek=e=>{const r=wv.getBoundingClientRect(),pos=clamp((e.clientX-r.left)/r.width,0,0.9999);send({t:'seek',side:i,pos});if(lastSt)lastSt[i?'hb':'ha']=pos;drawWave(i)};
  wv.addEventListener('pointerdown',e=>{if(!SMP[i]){inp.click();return}wv.setPointerCapture(e.pointerId);seek(e)});
  wv.addEventListener('pointermove',e=>{if(wv.hasPointerCapture(e.pointerId))seek(e)});
  strip.addEventListener('dragover',e=>{e.preventDefault();strip.classList.add('drag')});
  strip.addEventListener('dragleave',()=>strip.classList.remove('drag'));
  strip.addEventListener('drop',e=>{e.preventDefault();strip.classList.remove('drag');const f=e.dataTransfer&&e.dataTransfer.files[0];if(f)loadFile(i,f)});
}
(async()=>{
  const got=[];
  for(const [i,g] of SIDES.entries()){
    const r=await IDB.get(g);if(!r||!r.bytes)continue;
    try{const s=await readSample(r.bytes);SMP[i]={name:r.name,...s};send({t:'buf',side:i,data:s.data});showSample(i);got.push(`${NAMES[i]}「${r.name}」`)}catch(e){}
  }
  if(got.length)msg(`前回の素材を戻しました：${got.join('、')}。`);
})();

// ---------- drawing ----------
const cv=$('cv'),g2=cv.getContext('2d'),pa=$('pa'),pb=$('pb');
const col=id=>getComputedStyle($(id)).color;
function fit(c){const r=c.getBoundingClientRect(),d=Math.min(2,window.devicePixelRatio||1),w=Math.max(1,Math.round(r.width*d)),h=Math.max(1,Math.round(r.height*d));if(c.width!==w||c.height!==h){c.width=w;c.height=h}return [w,h,d]}
const F0=30,F1=20000,T0=-1,T1=2,NYQ=24000;
const shade=(c,a)=>{const m=c.match(/[\d.]+/g);return m?`rgba(${m[0]},${m[1]},${m[2]},${a})`:c};
// where a thread starting at fa (t=0) and ending at fb (t=1) is at t, folded at the band edges as the engine does
function along(fa,fb,t,geo){
  let f;
  if(geo){const lo=Math.log(F0),hi=Math.log(NYQ);let l=Math.log(fa)+t*(Math.log(fb)-Math.log(fa));for(let r=0;r<4&&(l<lo||l>hi);r++)l=l<lo?2*lo-l:2*hi-l;f=Math.exp(l)}
  else{f=fa+t*(fb-fa);for(let r=0;r<4&&(f<F0||f>NYQ);r++)f=f<F0?2*F0-f:2*NYQ-f}
  return clamp(f,F0,NYQ);
}
function drawView(st){
  const [W,H,d]=fit(cv),cA=col('cA'),cB=col('cB'),cI=col('cI'),cZ=col('cZ'),cG=col('cG');
  g2.clearRect(0,0,W,H);
  const pl=34*d,pr=10*d,pt=8*d,pbm=24*d;
  const X=f=>pl+Math.log(clamp(f,F0,F1)/F0)/Math.log(F1/F0)*(W-pl-pr);
  const Y=t=>pt+(t-T0)/(T1-T0)*(H-pt-pbm);
  // the exaggeration zones
  g2.fillStyle=cZ;g2.fillRect(pl,Y(T0),W-pl-pr,Y(0)-Y(T0));g2.fillRect(pl,Y(1),W-pl-pr,Y(T1)-Y(1));
  // frequency grid
  g2.strokeStyle=cG;g2.lineWidth=d;g2.fillStyle=col('cG');g2.font=`${12*d}px ${getComputedStyle(document.body).fontFamily}`;g2.textAlign='center';g2.textBaseline='top';
  for(const f of [50,100,200,500,1000,2000,5000,10000]){const x=X(f);g2.beginPath();g2.moveTo(x,Y(T0));g2.lineTo(x,Y(T1));g2.globalAlpha=0.45;g2.stroke();g2.globalAlpha=1;g2.fillStyle=cI;g2.globalAlpha=0.6;g2.fillText(f>=1000?f/1000+'k':String(f),x,H-pbm+5*d);g2.globalAlpha=1}
  g2.textAlign='left';g2.textBaseline='middle';g2.font=`700 ${15*d}px ${getComputedStyle(document.body).fontFamily}`;
  g2.fillStyle=cA;g2.fillText('A',6*d,Y(0));g2.fillStyle=cB;g2.fillText('B',6*d,Y(1));
  g2.font=`${12*d}px ${getComputedStyle(document.body).fontFamily}`;g2.fillStyle=cI;g2.globalAlpha=0.55;
  g2.fillText('誇張',pl+6*d,Y(T0)+12*d);g2.fillText('誇張',pl+6*d,Y(T1)-12*d);g2.globalAlpha=1;
  if(!st||!st.qA)return;
  const geo=ST.m.geo>0.5,NB=st.bA.length,fb=i=>30*Math.pow(NYQ/30,(i+0.5)/NB);
  // spectra of A (upward from its row) and B (downward from its row)
  const spec=(b,t,dir,c,a,hgt)=>{
    g2.beginPath();g2.moveTo(X(fb(0)),Y(t));
    for(let i=0;i<NB;i++){const v=clamp((b[i]+70)/70,0,1);g2.lineTo(X(fb(i)),Y(t)+dir*v*hgt)}
    g2.lineTo(X(fb(NB-1)),Y(t));g2.closePath();g2.fillStyle=shade(c,a);g2.fill();
  };
  const zh=Y(0)-Y(T0);
  spec(st.bA,0,-1,cA,0.85,zh*0.8);spec(st.bB,1,1,cB,0.85,zh*0.8);
  // the threads: one per 1/64 of the mass, from its quantile in A to the same quantile in B
  const gr=g2.createLinearGradient(0,Y(0),0,Y(1));gr.addColorStop(0,cA);gr.addColorStop(1,cB);
  g2.strokeStyle=gr;g2.lineWidth=1.1*d;g2.globalAlpha=0.5;g2.beginPath();
  const steps=36;
  for(let u=0;u<st.qA.length;u++){
    const a=st.qA[u],b=st.qB[u];if(!(a>0&&b>0))continue;
    for(let s=0;s<=steps;s++){const t=T0+(T1-T0)*s/steps,x=X(along(a,b,t,geo)),y=Y(t);s?g2.lineTo(x,y):g2.moveTo(x,y)}
  }
  g2.stroke();g2.globalAlpha=1;
  // where the output is now
  const tm=(st.tL+st.tR)/2;
  for(const t of [st.tL,st.tR]){
    const y=Y(clamp(t,T0,T1));g2.strokeStyle=cI;g2.lineWidth=1.5*d;g2.beginPath();g2.moveTo(pl,y);g2.lineTo(W-pr,y);g2.stroke();
    g2.fillStyle=cI;for(let u=0;u<st.qA.length;u+=2){const a=st.qA[u],b=st.qB[u];if(!(a>0&&b>0))continue;g2.beginPath();g2.arc(X(along(a,b,t,geo)),y,2.2*d,0,Math.PI*2);g2.fill()}
  }
  spec(st.bO,clamp(tm,T0,T1),-1,cI,0.18,zh*0.55);g2.strokeStyle=cI;g2.lineWidth=1.2*d;g2.stroke();
}
function drawPortrait(c,pts,colr){
  const [W,H,d]=fit(c),g=c.getContext('2d');
  g.clearRect(0,0,W,H);g.strokeStyle=col('cG');g.lineWidth=d;g.beginPath();g.moveTo(W/2,0);g.lineTo(W/2,H);g.moveTo(0,H/2);g.lineTo(W,H/2);g.stroke();
  if(!pts)return;
  g.strokeStyle=colr;g.lineWidth=1*d;g.globalAlpha=0.7;g.beginPath();
  const s=W*0.46;for(let i=0;i<pts.length;i+=2){const x=W/2+pts[i]*s,y=H/2-pts[i+1]*s;i?g.lineTo(x,y):g.moveTo(x,y)}
  g.stroke();g.globalAlpha=1;
}
function drawWave(i){
  const c=$('wv-'+SIDES[i]),[W,H,d]=fit(c),g=c.getContext('2d'),s=SMP[i];
  g.clearRect(0,0,W,H);
  if(!s){g.fillStyle=col('cI');g.globalAlpha=0.55;g.font=`${13*d}px ${getComputedStyle(document.body).fontFamily}`;g.textAlign='center';g.textBaseline='middle';g.fillText('MP3 / WAV を入れる（ここにドロップも可）',W/2,H/2);g.globalAlpha=1;return}
  const P=s.pk.length/2;g.fillStyle=col(i?'cB':'cA');
  for(let j=0;j<P;j++){const x=j/P*W,y0=H/2-s.pk[j*2+1]*H*0.46,y1=H/2-s.pk[j*2]*H*0.46;g.fillRect(x,y0,Math.max(1,W/P),Math.max(1,y1-y0))}
  const h=lastSt?lastSt[i?'hb':'ha']:-1;
  if(h>=0){g.fillStyle=col('cI');g.fillRect(h*W-d,0,2*d,H)}
}
function readouts(st){
  $('dist').textContent=ST.m.geo>0.5?`${st.dist.toFixed(2)} oct`:hz(st.dist);
  $('tpos').textContent=Math.abs(st.tL-st.tR)<0.005?f2(st.tL):`${f2(st.tL)} / ${f2(st.tR)}`;
  $('ta').textContent=`${st.ta.toFixed(st.ta<10?2:1)} ms`;$('tb').textContent=`${st.tb.toFixed(st.tb<10?2:1)} ms`;
}

// ---------- loop ----------
const still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
const pL=new Float32Array(128),pR=new Float32Array(128);
function stepPreview(samples){for(let n=0;n<samples;n+=128)prev.render(pL,pR,128);return prev.status()}
let last=performance.now(),lastSt=null;
stepPreview(48000*0.6);lastSt=stepPreview(1024);
function frame(now){
  const dt=Math.min(0.1,(now-last)/1000);last=now;
  let st=null;
  if(playing&&STATUS){if(fresh1){st=STATUS;fresh1=false}}
  else if(!still||!lastSt)st=stepPreview(Math.round(dt*48000));
  if(st){lastSt=st;drawView(st);drawPortrait(pa,st.pa,col('cA'));drawPortrait(pb,st.pb,col('cB'));readouts(st);if(SMP[0])drawWave(0);if(SMP[1])drawWave(1)}
  requestAnimationFrame(frame);
}
syncAll();
drawView(lastSt);drawPortrait(pa,lastSt.pa,col('cA'));drawPortrait(pb,lastSt.pb,col('cB'));readouts(lastSt);
requestAnimationFrame(frame);
const ro=new ResizeObserver(()=>{drawWave(0);drawWave(1);if(lastSt){drawView(lastSt);drawPortrait(pa,lastSt.pa,col('cA'));drawPortrait(pb,lastSt.pb,col('cB'))}});ro.observe(cv);ro.observe($('wv-a'));
}
