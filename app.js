/* استوديو الريلز — client-side auto editor. No server, no uploads. */
const W=1080, H=1920;
const $=id=>document.getElementById(id);
const stage=$('stage'), sctx=stage.getContext('2d');

const S={
  video:null, videoURL:null, images:[],      // footage
  voBuf:null, voURL:null, voDur:0,           // voiceover
  musicBuf:null,                              // music
  script:'', style:'hormozi',
  chunks:[],                                  // caption chunks {t0,t1,words[]}
  beats:[],                                   // cut/zoom times
  broll:[],                                   // {img,t,dur}
  rendering:false,
};

/* ---------- helpers ---------- */
function info(id,msg){$(id).textContent=msg}
function loadImage(url){return new Promise((res,rej)=>{const i=new Image();i.crossOrigin='anonymous';i.onload=()=>res(i);i.onerror=rej;i.src=url})}
function fit(cw,ch,sw,sh){const r=Math.max(cw/sw,ch/sh);const w=sw*r,h=sh*r;return{x:(cw-w)/2,y:(ch-h)/2,w,h}}

/* ---------- footage ---------- */
$('videoFile').addEventListener('change',e=>{
  const f=e.target.files[0]; if(!f)return;
  if(S.videoURL)URL.revokeObjectURL(S.videoURL);
  S.videoURL=URL.createObjectURL(f); S.images=[];
  $('vid').src=S.videoURL; S.video=$('vid');
  $('vid').onloadedmetadata=()=>info('footageInfo',`✅ فيديو ${Math.round($('vid').duration)}ث — ${f.name}`);
  $('thumbs').innerHTML='';
});
$('imageFiles').addEventListener('change',async e=>{
  S.images=[]; S.video=null; $('thumbs').innerHTML='';
  for(const f of e.target.files){
    const url=URL.createObjectURL(f); const img=await loadImage(url);
    S.images.push(img);
    const t=document.createElement('img'); t.src=url; $('thumbs').appendChild(t);
  }
  info('footageInfo',`✅ ${S.images.length} صور — هتتعرض بالتناوب مع الزوم`);
});

/* ---------- mic recording ---------- */
let micRec=null;
$('micBtn').addEventListener('click',async()=>{
  if(micRec&&micRec.state==='recording'){micRec.stop();return}
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    micRec=new MediaRecorder(stream);
    const parts=[];
    micRec.ondataavailable=e=>e.data.size&&parts.push(e.data);
    micRec.onstop=async()=>{
      stream.getTracks().forEach(t=>t.stop());
      const ab=await new Blob(parts).arrayBuffer();
      await setVoice(ab,'تسجيل المايك');
      $('micBtn').textContent='🎙️ سجّل صوتك';
    };
    micRec.start();
    $('micBtn').textContent='⏹️ إيقاف التسجيل';
    info('voiceInfo','⏺️ بيسجل... دوس إيقاف لما تخلص');
  }catch(e){info('voiceInfo','❌ المايك مش متاح — اسمح بالوصول للمايك')}
});
$('audioFile').addEventListener('change',async e=>{
  const f=e.target.files[0]; if(!f)return;
  await setVoice(await f.arrayBuffer(),f.name);
});
async function setVoice(ab,name){
  const ctx=ensureCtx();
  S.voBuf=await ctx.decodeAudioData(ab);
  S.voDur=S.voBuf.duration;
  info('voiceInfo',`✅ صوت جاهز (${Math.round(S.voDur)}ث): ${name}`);
  buildChunks();
}
let actx=null;
function ensureCtx(){if(!actx)actx=new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume();return actx}

/* ---------- captions ---------- */
function buildChunks(){
  const words=($('script').value.trim()||'').split(/\s+/).filter(Boolean);
  S.chunks=[];
  if(!words.length)return;
  const dur=S.voDur|| (S.video?S.video.duration:0) || S.images.length*3 || 10;
  const per=3; let t=0;
  for(let i=0;i<words.length;i+=per){
    const w=words.slice(i,i+per);
    const len=w.join(' ').length;
    const total=words.join(' ').length;
    const d=Math.max(0.6, dur*(len/total));
    S.chunks.push({t0:t,t1:Math.min(dur,t+d),words:w});
    t+=d;
  }
}
$('script').addEventListener('input',()=>{S.script=$('script').value;buildChunks()});
document.querySelectorAll('.style').forEach(b=>b.addEventListener('click',()=>{
  document.querySelectorAll('.style').forEach(x=>x.classList.remove('on'));
  b.classList.add('on'); S.style=b.dataset.style;
  if(S.style==='behind')ensureSeg();
}));

/* ---------- beats ---------- */
function detectBeats(buf){
  const d=buf.getChannelData(0), sr=buf.sampleRate, win=1024;
  const n=Math.floor(d.length/win), e=new Float32Array(n);
  for(let i=0;i<n;i++){let s=0;for(let j=0;j<win;j+=4){const v=d[i*win+j];s+=v*v}e[i]=s}
  const beats=[]; let last=-1;
  for(let i=8;i<n-1;i++){
    let avg=0; for(let k=i-8;k<i;k++)avg+=e[k]; avg/=8;
    const t=i*win/sr;
    if(e[i]>avg*1.7 && e[i]>e[i-1] && t-last>0.45){beats.push(t);last=t}
  }
  return beats;
}

/* ---------- SFX (synthesized, no assets) ---------- */
let noiseBuf=null;
function getNoise(ctx){
  if(noiseBuf)return noiseBuf;
  noiseBuf=ctx.createBuffer(1,ctx.sampleRate*1,ctx.sampleRate);
  const d=noiseBuf.getChannelData(0);
  for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
  return noiseBuf;
}
function sfxWhoosh(ctx,dest,t){
  const src=ctx.createBufferSource();src.buffer=getNoise(ctx);
  const f=ctx.createBiquadFilter();f.type='bandpass';f.Q.value=2;
  f.frequency.setValueAtTime(300,t);f.frequency.exponentialRampToValueAtTime(4000,t+0.22);
  const g=ctx.createGain();g.gain.setValueAtTime(0.0001,t);
  g.gain.exponentialRampToValueAtTime(0.5,t+0.08);g.gain.exponentialRampToValueAtTime(0.0001,t+0.3);
  src.connect(f).connect(g).connect(dest);src.start(t);src.stop(t+0.35);
}
function sfxImpact(ctx,dest,t){
  const o=ctx.createOscillator();o.type='sine';
  o.frequency.setValueAtTime(160,t);o.frequency.exponentialRampToValueAtTime(40,t+0.25);
  const g=ctx.createGain();g.gain.setValueAtTime(0.6,t);g.gain.exponentialRampToValueAtTime(0.0001,t+0.3);
  o.connect(g).connect(dest);o.start(t);o.stop(t+0.35);
  const src=ctx.createBufferSource();src.buffer=getNoise(ctx);
  const f=ctx.createBiquadFilter();f.type='lowpass';f.frequency.value=900;
  const g2=ctx.createGain();g2.gain.setValueAtTime(0.35,t);g2.gain.exponentialRampToValueAtTime(0.0001,t+0.12);
  src.connect(f).connect(g2).connect(dest);src.start(t);src.stop(t+0.15);
}

/* ---------- stock (Openverse, CC-licensed, keyless) ---------- */
$('stockBtn').addEventListener('click',async()=>{
  const q=$('stockQ').value.trim(); if(!q)return;
  const box=$('stockResults'); box.innerHTML='';
  try{
    const r=await fetch('https://api.openverse.org/v1/images/?q='+encodeURIComponent(q)+'&page_size=12');
    const j=await r.json();
    for(const it of j.results||[]){
      const im=document.createElement('img'); im.src=it.thumbnail||it.url; im.title=it.license||'cc';
      im.className='loading';
      im.onload=()=>im.classList.remove('loading');
      im.onclick=()=>addBroll(it.url);
      box.appendChild(im);
    }
    if(!box.children.length)box.innerHTML='<span class="info">مفيش نتايج</span>';
  }catch(e){box.innerHTML='<span class="info">البحث فشل — جرب تاني</span>'}
});
async function addBroll(url){
  try{
    const img=await loadImage(url);
    const t=S.chunks.length&&S.voDur ? S.chunks[Math.min(S.broll.length,S.chunks.length-1)].t0 : S.broll.length*3;
    S.broll.push({img,t,dur:2.2});
    const th=document.createElement('img');th.src=url;th.className='sel';
    th.title='اضغط للحذف';th.onclick=()=>{S.broll=S.broll.filter(b=>b.img!==img);th.remove()};
    $('brollList').appendChild(th);
  }catch(e){}
}

/* ---------- text-behind-person (MediaPipe, lazy) ---------- */
let seg=null,segReady=false;
function ensureSeg(){
  if(seg||segReady)return;
  const s=document.createElement('script');
  s.src='https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/selfie_segmentation.js';
  s.onload=()=>{
    seg=new SelfieSegmentation({locateFile:f=>'https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/'+f});
    seg.setOptions({modelSelection:1});
    segReady=true;
  };
  s.onerror=()=>{seg=null};
  document.head.appendChild(s);
}
const segCanvas=document.createElement('canvas'),segCtx=segCanvas.getContext('2d',{willReadFrequently:true});
async function personMask(source){
  if(!segReady||!seg)return null;
  return new Promise(res=>{
    seg.onResults(r=>{
      const m=document.createElement('canvas');m.width=W;m.height=H;
      m.getContext('2d').drawImage(r.segmentationMask,0,0,W,H);
      res(m);
    });
    try{seg.send({image:source})}catch(e){res(null)}
  });
}

/* ---------- caption styles ---------- */
function wrapText(ctx,text,maxW){
  const words=text.split(' ');const lines=[];let line='';
  for(const w of words){
    const test=line?line+' '+w:w;
    if(ctx.measureText(test).width>maxW&&line){lines.push(line);line=w}
    else line=test;
  }
  if(line)lines.push(line);
  return lines;
}
function chunkAt(t){return S.chunks.find(c=>t>=c.t0&&t<c.t1)||null}
function pop(t,t0){const d=t-t0;return d<0?0:d>0.18?1:0.7+0.3*(d/0.18)}

const capLayer=document.createElement('canvas');capLayer.width=W;capLayer.height=H;
const capCtx=capLayer.getContext('2d');
function drawCaption(ctx,t){
  const c=chunkAt(t); if(!c)return;
  const size=+$('capSize').value, y=H*(+$('capY').value/100);
  const text=c.words.join(' ');
  const fn=CAP[S.style]||CAP.hormozi;
  // render style into its own layer
  capCtx.clearRect(0,0,W,H);
  fn(capCtx,text,c,t,size,y);
  // fade in/out
  if($('optFade').checked){
    const fi=Math.min(1,(t-c.t0)/0.18), fo=Math.min(1,(c.t1-t)/0.18);
    ctx.globalAlpha=Math.max(0,Math.min(fi,fo));
  }
  // typewriter reveal (RTL: reveal from the right)
  if($('optType').checked){
    const p=Math.min(1,(t-c.t0)/Math.max(0.3,(c.t1-c.t0)*0.6));
    ctx.save();ctx.beginPath();
    ctx.rect(W*(1-p),0,W*p,H);ctx.clip();
    ctx.drawImage(capLayer,0,0);
    ctx.restore();
  } else if($('optGlitch').checked){
    const p=(t-c.t0);
    const burst=p<0.35||Math.random()<0.04;
    if(burst)drawGlitch(ctx,capLayer,p<0.35?1:0.5);
    else ctx.drawImage(capLayer,0,0);
  } else {
    ctx.drawImage(capLayer,0,0);
  }
  ctx.globalAlpha=1;
}
function drawGlitch(ctx,layer,strength){
  // RGB split
  ctx.save();
  ctx.globalCompositeOperation='lighter';ctx.globalAlpha=0.5*strength;
  const dx=(4+Math.random()*10)*strength;
  ctx.filter='saturate(3) hue-rotate(-60deg)';
  ctx.drawImage(layer,-dx,0);
  ctx.filter='saturate(3) hue-rotate(60deg)';
  ctx.drawImage(layer,dx,0);
  ctx.restore();
  // sliced bands
  ctx.save();
  const bands=6+Math.floor(Math.random()*6);
  for(let i=0;i<bands;i++){
    const sy=Math.random()*H, sh=8+Math.random()*40;
    const off=(Math.random()-0.5)*60*strength;
    ctx.drawImage(layer,0,sy,W,sh,off,sy,W,sh);
  }
  ctx.restore();
}
const CAP={
  hormozi(ctx,text,c,t,size,y){
    ctx.font=`900 ${size}px Cairo`;ctx.textAlign='center';ctx.textBaseline='middle';
    const p=pop(t,c.t0);
    ctx.save();ctx.translate(W/2,y);ctx.scale(p,p);
    const words=text.split(' ');
    const active=Math.floor(((t-c.t0)/(c.t1-c.t0))*words.length);
    const totalW=ctx.measureText(text).width; let x=-totalW/2;
    ctx.direction='rtl';
    for(let i=0;i<words.length;i++){
      const w=words[i], ww=ctx.measureText(w+' ').width;
      const cx=x+ww/2;
      ctx.lineWidth=size*0.18;ctx.strokeStyle='#000';ctx.lineJoin='round';
      ctx.strokeText(w,cx,0);
      ctx.fillStyle=(i===active&&t-c.t0>0.15)?'#ffd60a':'#fff';
      ctx.fillText(w,cx,0);
      x+=ww;
    }
    ctx.restore();
  },
  mrbeast(ctx,text,c,t,size,y){
    const p=pop(t,c.t0)*1.08;
    ctx.font=`900 ${size}px Cairo`;ctx.textAlign='center';ctx.textBaseline='middle';
    const w=ctx.measureText(text).width,h=size*1.5;
    ctx.save();ctx.translate(W/2,y);ctx.scale(Math.min(p,1),Math.min(p,1));
    ctx.fillStyle='#ff3d00';
    roundRect(ctx,-w/2-26,-h/2,w+52,h,20);ctx.fill();
    ctx.lineWidth=6;ctx.strokeStyle='#fff';ctx.stroke();
    ctx.fillStyle='#fff';ctx.fillText(text,0,4);
    ctx.restore();
  },
  podcast(ctx,text,c,t,size,y){
    ctx.font=`700 ${size*0.62}px Almarai,Cairo`;ctx.textAlign='center';ctx.textBaseline='middle';
    const lines=wrapText(ctx,text,W-160);
    const lh=size*0.85,bh=lines.length*lh+56;
    ctx.save();ctx.globalAlpha=Math.min(1,(t-c.t0)*5);
    ctx.fillStyle='rgba(10,10,16,.88)';
    roundRect(ctx,60,H-bh-90,W-120,bh,26);ctx.fill();
    ctx.fillStyle='#ffd60a';
    roundRect(ctx,60,H-bh-90,10,bh,5);ctx.fill();
    ctx.fillStyle='#fff';
    lines.forEach((l,i)=>ctx.fillText(l,W/2+10,H-bh-90+bh/2+(i-(lines.length-1)/2)*lh));
    ctx.restore();
  },
  cinematic(ctx,text,c,t,size,y){
    ctx.font=`700 ${size*0.55}px Almarai,Cairo`;ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.save();ctx.globalAlpha=Math.min(1,(t-c.t0)*3);
    ctx.shadowColor='#000';ctx.shadowBlur=18;
    ctx.fillStyle='#f5f0e6';
    ctx.fillText(text,W/2,H-70);
    ctx.restore();
  },
  motion3d(ctx,text,c,t,size,y){
    const p=pop(t,c.t0);
    const sw=Math.sin((t-c.t0)*3)*0.25;
    ctx.font=`900 ${size}px Cairo`;ctx.textAlign='center';ctx.textBaseline='middle';
    const off=document.createElement('canvas');off.width=W;off.height=size*2;
    const o=off.getContext('2d');
    o.font=ctx.font;o.textAlign='center';o.textBaseline='middle';
    o.lineWidth=size*0.16;o.strokeStyle='#12001f';o.lineJoin='round';
    o.strokeText(text,W/2,size);
    const g=o.createLinearGradient(0,0,0,size*2);
    g.addColorStop(0,'#7df9ff');g.addColorStop(1,'#b967ff');
    o.fillStyle=g;o.fillText(text,W/2,size);
    ctx.save();ctx.translate(W/2,y);ctx.scale(p,p);
    ctx.transform(1,0,sw,1,0,0);
    ctx.shadowColor='#b967ff';ctx.shadowBlur=30;
    ctx.drawImage(off,-W/2,-size);
    ctx.restore();
  },
  numbers(ctx,text,c,t,size,y){
    const idx=S.chunks.indexOf(c)+1;
    const p=pop(t,c.t0);
    ctx.save();ctx.translate(W/2,y);ctx.scale(p,p);
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font=`900 ${size*2.4}px Anton,Cairo`;
    ctx.lineWidth=size*0.3;ctx.strokeStyle='#000';ctx.lineJoin='round';
    ctx.strokeText(idx,0,-size*0.8);
    ctx.fillStyle='#ffd60a';ctx.fillText(idx,0,-size*0.8);
    ctx.font=`900 ${size*0.8}px Cairo`;
    ctx.lineWidth=size*0.14;ctx.strokeText(text,0,size*0.9);
    ctx.fillStyle='#fff';ctx.fillText(text,0,size*0.9);
    ctx.restore();
  },
  behind(ctx,text,c,t,size,y){
    // drawn by the frame renderer: text layer goes under the person mask
    ctx.font=`900 ${size*1.15}px Cairo`;ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.lineWidth=size*0.2;ctx.strokeStyle='#000';ctx.lineJoin='round';
    ctx.strokeText(text,W/2,y);
    ctx.fillStyle='#ffd60a';ctx.fillText(text,W/2,y);
  },
};
function roundRect(ctx,x,y,w,h,r){
  ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
}

/* ---------- frame renderer ---------- */
const zoomModes=[(p)=>1+0.12*p,(p)=>1.15-0.15*p,(p)=>1+0.05*Math.sin(p*6.28)];
function zoomAt(t){
  if(!S.beats.length||!$('optZoom').checked)return 1;
  let i=0;for(let k=0;k<S.beats.length;k++)if(S.beats[k]<=t)i=k;
  const t0=S.beats[i]||0, t1=S.beats[i+1]||t0+1.5;
  const p=Math.min(1,(t-t0)/(t1-t0));
  return zoomModes[i%zoomModes.length](p);
}
function currentFootage(t){
  if(S.video)return S.video;
  if(S.images.length)return S.images[Math.floor(t/3)%S.images.length];
  return null;
}
function drawFootage(ctx,t){
  const src=currentFootage(t);
  ctx.fillStyle='#000';ctx.fillRect(0,0,W,H);
  if(!src){
    const g=ctx.createLinearGradient(0,0,W,H);
    g.addColorStop(0,'#1a0533');g.addColorStop(1,'#001a2e');
    ctx.fillStyle=g;ctx.fillRect(0,0,W,H);return;
  }
  const sw=src.videoWidth||src.width, sh=src.videoHeight||src.height;
  if(!sw)return;
  const z=zoomAt(t), f=fit(W,H,sw,sh);
  const w=f.w*z,h=f.h*z,x=(W-w)/2,y=(H-h)/2;
  if(S.style==='behind'&&maskFrame){
    // video, caption, then person re-drawn on top via mask
    ctx.drawImage(src,x,y,w,h);
    drawCaption(ctx,t);
    ctx.save();ctx.globalCompositeOperation='destination-in';
    ctx.drawImage(maskFrame,0,0,W,H);ctx.restore();
    ctx.save();ctx.globalCompositeOperation='destination-over';
    ctx.drawImage(src,x,y,w,h);ctx.restore();
    return;
  }
  ctx.drawImage(src,x,y,w,h);
  if(S.style==='cinematic'){ctx.fillStyle='#000';ctx.fillRect(0,0,W,140);ctx.fillRect(0,H-140,W,140)}
}
function drawBroll(ctx,t){
  const b=S.broll.find(b=>t>=b.t&&t<b.t+b.dur); if(!b)return;
  const local=(t-b.t)/b.dur;
  const a=local<0.15?local/0.15:local>0.85?(1-local)/0.15:1;
  const f=fit(W,H,b.img.width,b.img.height);
  const z=1+0.1*local;
  ctx.save();ctx.globalAlpha=a;
  ctx.drawImage(b.img,(W-f.w*z)/2,(H-f.h*z)/2,f.w*z,f.h*z);
  ctx.restore();
}
function drawMotion(ctx,t,dur){
  if(!$('optMotion').checked)return;
  // progress bar
  ctx.fillStyle='rgba(255,255,255,.25)';ctx.fillRect(60,60,W-120,8);
  ctx.fillStyle='#ffd60a';ctx.fillRect(60,60,(W-120)*Math.min(1,t/dur),8);
  // floating particles
  ctx.save();ctx.globalAlpha=.5;
  for(let i=0;i<14;i++){
    const px=(i*173+Math.sin(t*0.7+i)*40)%W;
    const py=(i*251+t*40)%H;
    ctx.fillStyle=i%3?'rgba(255,214,10,.35)':'rgba(125,249,255,.3)';
    ctx.beginPath();ctx.arc(Math.abs(px),py,3+(i%4),0,7);ctx.fill();
  }
  ctx.restore();
  // beat flash
  const nb=S.beats.find(b=>Math.abs(b-t)<0.08);
  if(nb&&$('optCuts').checked){ctx.fillStyle='rgba(255,255,255,.08)';ctx.fillRect(0,0,W,H)}
}
let maskFrame=null,maskAt=-1;

/* ---------- render engine ---------- */
let raf=null,recorder=null,stopFns=[];
function totalDur(){
  let d=S.voDur||0;
  if(S.video&&S.video.duration)d=Math.max(d,S.video.duration);
  if(!S.video&&S.images.length)d=Math.max(d,S.images.length*3);
  return Math.max(d,5);
}
async function startRender(capture){
  if(S.rendering)return;
  const ctx=ensureCtx();
  buildChunks();
  if(!S.chunks.length&&$('script').value.trim())buildChunks();
  const dur=totalDur();
  S.beats=[];
  if(S.voBuf&&($('optCuts').checked||$('optZoom').checked))S.beats=detectBeats(S.voBuf);
  if(!S.beats.length){for(let t=1.5;t<dur;t+=1.5)S.beats.push(t)}
  S.rendering=true;
  $('renderStatus').textContent=capture?'⏺️ بيسجل الريل...':'▶️ معاينة شغالة';

  // audio graph
  const dest=capture?ctx.createMediaStreamDestination():ctx.destination;
  const t0=ctx.currentTime+0.15;
  if(S.voBuf){const s=ctx.createBufferSource();s.buffer=S.voBuf;s.connect(dest);s.start(t0)}
  if($('optSfx').checked)for(const b of S.beats){sfxWhoosh(ctx,dest,t0+b);sfxImpact(ctx,dest,t0+b+0.02)}
  if(S.video){
    S.video.currentTime=0;
    if($('keepVideoAudio').checked){
      const ms=ctx.createMediaElementSource(S.video);
      ms.connect(dest); if(!capture)ms.connect(ctx.destination);
      stopFns.push(()=>ms.disconnect());
    }
    await S.video.play().catch(()=>{});
  }
  if(S.style==='behind'&&segReady)segCanvas.width=W,segCanvas.height=H;

  // recorder
  if(capture){
    const stream=new MediaStream([...stage.captureStream(30).getVideoTracks(),...dest.stream.getAudioTracks()]);
    const mime=['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm',''].find(m=>!m||MediaRecorder.isTypeSupported(m));
    recorder=new MediaRecorder(stream,mime?{mimeType:mime,videoBitsPerSecond:6_000_000}:undefined);
    const parts=[];recorder.ondataavailable=e=>e.data.size&&parts.push(e.data);
    recorder.onstop=()=>{
      const isMp4=recorder&&recorder.mimeType&&recorder.mimeType.includes('mp4');
      const blob=new Blob(parts,{type:isMp4?'video/mp4':'video/webm'});
      if(blob.size<1000){$('renderStatus').textContent='❌ المتصفح ده مبيصدّرش فيديو — جرب كروم على الموبايل';return}
      const a=$('downloadLink');a.download=isMp4?'reel.mp4':'reel.webm';
      a.href=URL.createObjectURL(blob);a.classList.remove('hidden');
      $('renderStatus').textContent=`✅ الريل جاهز (${(blob.size/1048576).toFixed(1)} ميجا)`;
    };
    recorder.start(500);
  }

  const start=performance.now()/1000;
  const tick=async()=>{
    const t=performance.now()/1000-start;
    if(t>=dur||!S.rendering){stopRender(t>=dur);return}
    if(S.style==='behind'&&segReady&&currentFootage(t)){
      if(t-maskAt>0.25){maskAt=t;maskFrame=await personMask(currentFootage(t))}
    } else maskFrame=null;
    sctx.save();sctx.scale(stage.width/W,stage.height/H);
    drawFootage(sctx,t);
    drawBroll(sctx,t);
    if(!(S.style==='behind'&&maskFrame))drawCaption(sctx,t);
    drawMotion(sctx,t,dur);
    sctx.restore();
    raf=requestAnimationFrame(tick);
  };
  tick();
}
function stopRender(done){
  S.rendering=false;
  if(raf)cancelAnimationFrame(raf);
  if(recorder&&recorder.state!=='inactive')recorder.stop();
  recorder=null;
  stopFns.forEach(f=>f());stopFns=[];
  if(S.video)S.video.pause();
  if(!done)$('renderStatus').textContent='⏹️ اتوقف';
}
$('previewBtn').onclick=()=>startRender(false);
$('exportBtn').onclick=()=>startRender(true);
$('stopBtn').onclick=()=>stopRender(false);

/* ---------- demo mode ---------- */
$('demoBtn').addEventListener('click',async()=>{
  info('footageInfo','⏳ بيحضر تجربة...');
  try{
    const r=await fetch('assets/demo.mp4');
    const b=await r.blob();
    S.videoURL=URL.createObjectURL(b);S.images=[];
    $('vid').src=S.videoURL;S.video=$('vid');
    info('footageInfo','✅ فيديو تجريبي جاهز');
  }catch(e){info('footageInfo','الفيديو التجريبي مش موجود — ارفع فيديو')}
  const demo='تلات حاجات لازم تعرفها قبل ما تبدأ شغل اونلاين. أول حاجة الصبر، مفيش نجاح بينزل كده. تاني حاجة التعلم كل يوم. وتالت حاجة ابدأ دلوقتي مش بكرة.';
  $('script').value=demo;S.script=demo;
  try{
    const ab=await (await fetch('assets/demo-vo.mp3')).arrayBuffer();
    await setVoice(ab,'تعليق صوتي تجريبي');
  }catch(e){buildChunks()}
});

/* ---------- auto content from trends ---------- */
let trendData=null;
$('trendsBtn').addEventListener('click',async()=>{
  const box=$('trendKits');
  box.innerHTML='<div class="info">⏳ بيجيب الترندات...</div>';
  try{
    const r=await fetch('trends.json?t='+Date.now());
    if(!r.ok)throw 0;
    trendData=await r.json();
    box.innerHTML='';
    const when=new Date(trendData.generated_at).toLocaleString('ar-EG',{hour:'numeric',minute:'2-digit',day:'numeric',month:'short'});
    const meta=document.createElement('div');meta.className='info';
    meta.textContent='آخر تحديث: '+when;
    box.appendChild(meta);
    for(const k of trendData.kits){
      const el=document.createElement('div');el.className='kit';
      const h=document.createElement('h3');h.textContent=k.title;el.appendChild(h);
      if(k.traffic){const tr=document.createElement('span');tr.className='traffic';tr.textContent='🔍 '+k.traffic+' بحث';el.appendChild(tr)}
      const heads=document.createElement('div');heads.className='heads';
      for(const hl of k.headlines.slice(0,2)){const d=document.createElement('div');d.textContent=hl;heads.appendChild(d)}
      el.appendChild(heads);
      const b=document.createElement('button');b.className='btn accent';b.textContent='🎬 اعمل منه ريل';
      b.onclick=()=>applyKit(k,b);
      el.appendChild(b);
      box.appendChild(el);
    }
  }catch(e){box.innerHTML='<div class="info">❌ الترندات مش جاهزة لسه — جرب بعد شوية</div>'}
});
async function applyKit(k,btn){
  btn.textContent='⏳ بيجهز...';btn.disabled=true;
  try{
    $('script').value=k.script;S.script=k.script;
    if(k.voiceover){
      const ab=await (await fetch(k.voiceover)).arrayBuffer();
      await setVoice(ab,'تعليق صوتي: '+k.title);
    } else buildChunks();
    if(k.images&&k.images.length&&!S.video){
      S.images=[];
      for(const p of k.images){S.images.push(await loadImage(p))}
      info('footageInfo','✅ صور الترند جاهزة كخلفية — أو ارفع فيديو بنفسك');
    }
    // content-matched b-roll: each segment's image appears while it's spoken
    S.broll=[];
    if(k.segments&&S.voDur){
      const total=k.segments.reduce((a,s)=>a+s.text.split(/\s+/).filter(Boolean).length,0);
      let acc=0;
      for(const sgm of k.segments){
        const wc=sgm.text.split(/\s+/).filter(Boolean).length;
        const t0=S.voDur*acc/total; acc+=wc;
        const t1=S.voDur*acc/total;
        if(sgm.image){
          const img=await loadImage(sgm.image);
          S.broll.push({img,t:t0,dur:Math.max(1.2,t1-t0)});
        }
      }
    } else if(k.images&&k.images.length){
      for(const p of k.images){
        const img=await loadImage(p);
        S.broll.push({img,t:2,dur:2.5});
      }
    }
    $('metaOut').value=k.meta||genMeta(k.script,k.title);
    btn.textContent='✅ جاهز — انزل دوس معاينة';
    $('sec-footage').scrollIntoView({behavior:'smooth'});
  }catch(e){btn.textContent='❌ حصلت مشكلة';btn.disabled=false}
}

/* ---------- quick bar + auto title/hashtags ---------- */
$('qPreview').onclick=()=>{$('previewBtn').click();$('stage').scrollIntoView({behavior:'smooth',block:'center'})};
$('qExport').onclick=()=>$('exportBtn').click();
$('copyMeta').onclick=()=>{
  $('metaOut').select();
  navigator.clipboard?.writeText($('metaOut').value).catch(()=>document.execCommand('copy'));
  $('copyMeta').textContent='✅ اتنسخ';
  setTimeout(()=>$('copyMeta').textContent='📋 انسخ',1500);
};
const AR_STOP=new Set(('في,من,على,إلى,عن,أن,إن,كان,هذا,هذه,ذلك,الذي,التي,ده,دي,وما,ولا,بعد,قبل,عشان,لما,كل,مش,مع,النهارده,بكره,دلوقتي,بس,ليه,ايه,هو,هي,احنا,انت,انا,يا,و,ثم,او,أو,لو,قد,لقد').split(','));
function genMeta(scriptText,kitTitle){
  const words=(scriptText||'').split(/\s+/).filter(w=>w.length>2&&!AR_STOP.has(w));
  const title=kitTitle||words.slice(0,7).join(' ')||'ريل جديد';
  const tags=[];
  for(const w of words){
    const clean=w.replace(/[^\u0621-\u064Aa-zA-Z0-9]/g,'');
    if(clean.length>3&&!tags.includes(clean))tags.push(clean);
    if(tags.length>=6)break;
  }
  const hash=tags.map(t=>'#'+t).concat(['#ترند','#ريلز','#اكسبلور','#مصر']).join(' ');
  return '📌 '+title+'\n\n'+hash;
}
let metaTimer=null;
$('script').addEventListener('input',()=>{
  clearTimeout(metaTimer);
  metaTimer=setTimeout(()=>{$('metaOut').value=genMeta($('script').value)},600);
});
