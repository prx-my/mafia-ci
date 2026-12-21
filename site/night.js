'use strict';
const $ = sel => document.querySelector(sel);
const all = sel => Array.from(document.querySelectorAll(sel));
const quiet = matchMedia('(prefers-reduced-motion: reduce)');
const menu = $('.menu');
menu.onclick = () => menu.setAttribute('aria-expanded', menu.getAttribute('aria-expanded') !== 'true');
document.addEventListener('click', e => {
  if (!menu.contains(e.target)) menu.setAttribute('aria-expanded','false');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    menu.setAttribute('aria-expanded','false');
    menu.focus();
  }
});

// Four steps. Only public repository coordinates leave this document.
const panels=all('.forms > *'), steps=all('#steps button');
const envTemplate=$('#env').textContent;
let current=0, caseFile, request;
function showStep(n){
  current=n;
  panels.forEach((el,i)=>{
    el.hidden=i!==n;
    steps[i].disabled=i>n;
    if(i===n) steps[i].setAttribute('aria-current','step');
    else steps[i].removeAttribute('aria-current');
  });
  panels[n].querySelector('h3').focus({preventScroll:true});
  $('#steps').scrollIntoView({block:'start'});
}
steps.forEach((el,i)=>el.onclick=()=>{if(i!==current) showStep(i)});
const statusBox=$('#status');
function invalidate(){
  if(request)request.abort();
  caseFile=null;request=null;
  $('#verified').hidden=true;$('#check').disabled=false;
  statusBox.textContent='';
}
$('#project').oninput=invalidate;
$('#project').onsubmit=async e=>{
  e.preventDefault();invalidate();
  const m=/^https:\/\/github\.com\/([a-z\d][a-z\d-]{0,38})\/([a-z\d._-]{1,100})\/?$/i.exec($('#repo').value.trim());
  const name=m?.[2].replace(/\.git$/i,'');
  const ref=$('#ref').value.trim();
  if(!m || !name || !/[a-z0-9_-]/i.test(name)){
    statusBox.textContent='Use https://github.com/owner/project, with no additional path.';return;
  }
  if(!/^[a-z0-9_][a-z0-9_./-]*$/i.test(ref) || /\.\.|\/\/|\/$/.test(ref)){
    statusBox.textContent='Enter a commit SHA or a branch such as main or feature/setup.';return;
  }
  const control=request=new AbortController();
  const timeout=setTimeout(()=>control.abort(),14000);
  statusBox.textContent='Checking GitHub…';$('#check').disabled=true;
  try{
    const api='https://api.github.com/repos/'+m[1]+'/'+name;
    async function get(path){
      const r=await fetch(api+path,{signal:control.signal,credentials:'omit',referrerPolicy:'no-referrer'});
      if([429,403].includes(r.status))throw Error('GitHub limited the lookup. Try again later or use the manual configuration guide.');
      if([404,422,409].includes(r.status))throw Error(path?'No commit found for this revision. Check the branch or SHA.':'Repository unavailable. Check the URL and public access.');
      if(!r.ok) throw Error('GitHub could not verify the repository. Please retry.');
      return r.json();
    }
    await get('');
    const {sha}=await get('/commits/'+encodeURIComponent(ref));
    if(request!==control)return;
    if(!/^[a-f\d]{40}$/i.test(sha))throw Error('No commit returned by GitHub.');
    const id=(m[1]+'-'+name+'-'+sha.slice(0,7)).toLowerCase();
    caseFile={id,repo:'https://github.com/'+m[1]+'/'+name,commit:sha,python:$('#python').value};
    $('#json').textContent=JSON.stringify(caseFile,null,2);
    all('[data-case]').forEach(el=>el.textContent=id);
    statusBox.textContent='Repository verified. Pinned to '+sha.slice(0,7)+'.';
    $('#verified').hidden=false;
  }catch(err){
    if(request===control)statusBox.textContent=err instanceof TypeError || control.signal.aborted?'GitHub is unreachable. Check your connection and retry.':err.message;
  }finally{clearTimeout(timeout);if(request===control)$('#check').disabled=false}
};
$('#next').onclick=()=>{if(caseFile)showStep(1)};
$('#discord').onsubmit=e=>{e.preventDefault();showStep(2)};
$('#skip').onclick=()=>{$('#slackChannel').value='';$('#slack').requestSubmit()};
$('#slack').onsubmit=e=>{
  e.preventDefault();
  const ids={DISCORD_CHANNEL_ID:$('#channel').value,MAFIA_OPERATORS_DISCORD:$('#operator').value,SLACK_CHANNEL_ID:$('#slackChannel').value};
  $('#env').textContent=envTemplate.replace(/^([A-Z_]+)=$/gm,(line,key)=>line+(ids[key]||''));
  showStep(3);
};
$('#edit').onclick=e=>{e.preventDefault();showStep(0)};
all('[data-copy]').forEach(b=>b.onclick=async()=>{
  const source=document.getElementById(b.dataset.copy);
  try{
    await navigator.clipboard.writeText(source.textContent);
    b.textContent='Copied';
  }catch{
    const range=document.createRange();range.selectNodeContents(source);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    b.textContent='Selected';
  }
  setTimeout(()=>b.textContent='Copy',1800);
});

// The switches never override a system request for less motion.
const root=document.documentElement;
const reducedPreview=new URLSearchParams(location.search).get('motion')==='reduce';
const still=()=>quiet.matches||reducedPreview;
const clamp=n=>Math.max(0,Math.min(1,n));
const smooth=t=>t*t*(3-2*t);
const box=el=>el.getBoundingClientRect();
let lenis=null;
// The paper scrolls on its own inside the reader: hold the page's glide while the pointer is over it.
document.querySelectorAll('.reader').forEach(r=>{r.addEventListener('pointerenter',()=>lenis?.stop());r.addEventListener('pointerleave',()=>lenis?.start())});
function inertia(){
  if(still()||lenis)return;
  if(window.Lenis){
    lenis=new Lenis({autoRaf:true,lerp:.095,smoothWheel:true,syncTouch:false,anchors:true});
    return;
  }
  const script=document.createElement('script');
  script.src='vendor/lenis.min.js';
  script.onload=()=>{if(window.Lenis)inertia()};
  document.head.append(script);
}

// Native sticky keeps the document navigable with the keyboard and without Lenis.
const frames=all('.frames article'), chapters=all('.chapters button');
const play=$('#play'), progress=$('progress'),track=$('#demo'),screen=$('.screening');
const strand=$('#string'), monitor=$('.monitor');
const timings=[4000,4600,4800,6200,5400,4300];
let chapter=-1, elapsed=0, running=false, raf=0,last=0, effects=[], lastScrollStep=-1;
function chooseStep(n, animate=true){
  effects.forEach(a=>a.cancel());effects=[];
  chapter=n;elapsed=0;progress.value=n;
  frames.forEach((el,i)=>{
    el.hidden=i!==n;
    const btn=chapters[i];
    btn.nextElementSibling.hidden=i!==n;
    if(i===n)btn.setAttribute('aria-current','step');else btn.removeAttribute('aria-current');
  });
  $('#prev').disabled=n===0;
  $('#nextFrame').disabled=n===5;
  strand.style.strokeDashoffset=still()?0:n<2?1:0;
  if(!animate||still()) return;
  const enter=(el,keys,duration,delay=0,easing='cubic-bezier(.19,1,.22,1)')=>{
    effects.push(el.animate(keys,{duration,delay,easing,fill:'backwards'}));
  };
  const rise=[{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}];
  enter(chapters[n].nextElementSibling,rise,480);
  if(n!==5)enter(frames[n],rise,430);
  if(n===0)all('.shuffle span').forEach((el,i)=>enter(el,[{transform:'translateY('+[52,-26,48,-54,-20][i]+'px)'},{transform:'none'}],720,80*i));
  if(n===1||n===4)all(n===1?'.results div':'.checks li').forEach((el,i)=>enter(el,rise,420,i*(n===1?340:140)));
  if(n===2){
    enter(strand,[{strokeDashoffset:1},{strokeDashoffset:0}],1050);
    enter($('.count'),[{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0 0 0)'}],900);
  }
  if(n===3)enter($('.frames pre'),[{clipPath:'inset(0 0 100% 0)'},{clipPath:'inset(0 0 0 0)'}],1250,0,'steps(10)');
  if(n===5)enter($('.delivery a'),[{transform:'translateY(100%)'},{transform:'none'}],930);
}
function pause(){
  running=false;cancelAnimationFrame(raf);
  effects.forEach(a=>{if(a.playState==='running')a.pause()});
  play.textContent=progress.value===6?'Replay':'Play';
}
function positionStep(n) {
  if(!still()){
    const height=screen.offsetHeight;
    const span=track.offsetHeight-height;
    const y=scrollY+box(track).top+(n+.36)*span/6+Math.max(0,height-innerHeight);
    if(lenis)lenis.scrollTo(y,{immediate:true,force:true});else window.scrollTo(0,y);
    lastScrollStep=n;
  }
}
function tick(now){
  elapsed+=Math.min(150,now-last);last=now;
  progress.value=chapter+Math.min(1,elapsed/timings[chapter]);
  if(elapsed>=timings[chapter]){
    if(chapter===5){pause();return}
    positionStep(chapter+1);chooseStep(chapter+1);
  }
  raf=requestAnimationFrame(tick);
}
function start(reset=false){
  if(running)pause();
  if(reset||progress.value===6){positionStep(0);chooseStep(0)}
  else if(!elapsed){positionStep(chapter);chooseStep(chapter)}
  else effects.forEach(a=>{if(a.playState==='paused')a.play()});
  running=true;play.textContent='Pause';last=performance.now();raf=requestAnimationFrame(tick);
}
function jump(i){
  pause();positionStep(i);chooseStep(i);play.textContent='Play';
}
chapters.forEach((b,i)=>b.onclick=()=>jump(i));
play.onclick=()=>running?pause():start();
$('#prev').onclick=()=>jump(Math.max(0,chapter-1));
$('#nextFrame').onclick=()=>jump(Math.min(5,chapter+1));
$('#restart').onclick=()=>start(true);
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
chooseStep(0,false);

const canvas=$('#paperGL'),front=$('#front'),anchor=$('.sheetAnchor'),photo=$('.printPhoto');
const unfold=$('.unfold'),cover=$('.opening'),hero=$('.hero'),board=$('.board'),room=$('.room'),roles=all('.story li');
const masks=all('nav,.lede,.proof,.screening h2,.screening>p,.chapters,.story>div,.story ol,#quick>div:first-child,#setup>h2,#setup>p,#steps,.forms,.about,.faq,.archive');
const boxes=new Float32Array(20);
let paint=null,scrollDirty=true,ptrX=0,ptrY=0,x=0,y=0,previous=0;
let paperFrame=0,drift=0,mood=0,curl=1,wall=false,office=false,pan=0,pose=null;
function prepare(){
  if(still()||!front.naturalWidth||paint)return;
  try{paint=pressPaper(canvas,front)}catch(error){console.warn('Using the static edition.',error)}
  queueDraw(true);
}
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();root.classList.remove('gl');paint=null});
canvas.addEventListener('webglcontextrestored',prepare);
function queueDraw(scroll=false){
  if(still())return;
  scrollDirty=scrollDirty||scroll;
  if(!paperFrame)paperFrame=requestAnimationFrame(render);
}
function render(now){
  paperFrame=0;
  if(still())return;
  const w=canvas.clientWidth,h=canvas.clientHeight;
  const k=1-Math.exp(-Math.min(55,now-previous)/185); previous=now;
  x+=(ptrX-x)*k;y+=(ptrY-y)*k;
  if(scrollDirty){
    scrollDirty=false;
    const bounds=box(cover), demo=box(track), art=box($('.scene')), story=box($('#how'));
    const heroHeight=hero.offsetHeight, screenHeight=screen.offsetHeight;
    const shift=Math.max(0,heroHeight-h+12), hold=Math.max(0,screenHeight-h);
    const t=clamp((-bounds.top-shift+h*.07)/((bounds.height-heroHeight)*.88));
    curl=1-smooth(t);
    const settled=curl<.02;
    if(settled!==(unfold.hash==='#paper')){
      unfold.hash=settled?'paper':'unfolded';
      unfold.lastChild.textContent=settled?' Read the paper':' Unfold the paper';
    }
    const stage=clamp((-demo.top-hold)/(demo.height-screenHeight));
    const i=Math.min(5,Math.floor(stage*6));
    wall=art.top<h&&art.bottom>0;
    office=story.top<h&&story.bottom>0;
    pan=clamp((h-story.top)/(story.height+h))-.5;
    pose=box(anchor);
    drift=scrollY*.035;
    mood=.26*Math.sin(scrollY/h*2.3);
    boxes.fill(-500);
    let j=0;
    for(const target of masks){
      const b=box(target);
      if(b.bottom>-50&&b.top<h+50)boxes.set([b.left,b.top,b.right,b.bottom],4*j++);
      if(j===5)break;
    }
    if((demo.bottom<=0||demo.top>=h)&&running)pause();
    if(i!==lastScrollStep && demo.top<h*.28 && demo.bottom>0){
      lastScrollStep=i;pause();chooseStep(i);play.textContent='Play';
    }
    if(stage===0&&demo.top>h*.28)lastScrollStep=-1;
    photo.style.opacity=clamp((curl-.10)/.68);
    if(office)for(const row of roles){
      const r=box(row), f=smooth(clamp((.96*h-r.top)/(h*.38)));
      row.style.transform='translate3d(0,'+(1-f)*32+'px,0)';
      row.style.opacity=.89+.11*f;
    }
  }
  if(wall){
    board.style.transform='translate3d('+(x*10)+'px,'+(y*8)+'px,0)';
    board.style.setProperty('--sx',(-8-x*12)+'px');
    board.style.setProperty('--sy',(14-y*8)+'px');
  }
  if(office)room.style.transform='translate3d('+(x*12)+'px,'+(y*8)+'px,0) translateY('+pan*4+'%)';
  if(pose.bottom>-100){
    if(!paint)anchor.firstElementChild.style.transform='none';
    const open=1-curl;
    photo.style.transform='translate3d('+(open*17+x*2)+'%,'+(open*34+y*2)+'%,0)';
  }
  if(paint&&w&&h){
    paint(w,h,x,y,pose,curl,drift,mood,boxes);
    root.classList.add('gl');
  }
  if(Math.abs(x-ptrX)+Math.abs(y-ptrY)>.001)queueDraw();
}
function measure(){
  if(still())return;
  hero.style.top=Math.min(innerHeight*.01,innerHeight-hero.offsetHeight-10)+'px';
  screen.style.top=Math.min(0,innerHeight-screen.offsetHeight)+'px';
  queueDraw(true);
}
function mode(){
  root.classList.toggle('motion',!still());
  pause();chooseStep(chapter,false);
  $('#instructions').textContent=still()?'Choose a step or press Play.':'Scroll or press Play.';
  if(still()){
    lenis?.destroy();lenis=null;root.classList.remove('gl');
    [board,photo,room,hero,screen,anchor.firstElementChild,...roles].forEach(el=>el.removeAttribute('style'));
    return;
  }
  measure();prepare();inertia();
}
window.addEventListener('pointermove',e=>{
  if(e.pointerType!=='touch'&&!still()){
    ptrX=e.clientX/innerWidth*2-1;ptrY=e.clientY/innerHeight*2-1;queueDraw();
  }
},{passive:true});
window.addEventListener('scroll',()=>queueDraw(true),{passive:true});
window.addEventListener('resize',measure);
quiet.addEventListener('change',mode);
new ResizeObserver(measure).observe(document.body);
front.addEventListener('load',prepare);
mode();document.fonts.ready.then(measure);

