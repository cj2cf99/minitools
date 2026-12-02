import {defaultLook,familyFor,swappableSlot,currentStack} from '/preview-static/appearance.js';
import {pickScene} from '/preview-static/planes.js';
import {structuralPanel,appearanceControls,representative,uploadDialog,uploadHelp} from '/preview-static/structure-panel.js';
import {partsInfo, paintStage} from '/preview-static/stage.js';
import {ico, esc, iconBtn, stages, clock, inspector, revisionDialog} from '/preview-static/panels.js';

const initial = () => ({
  version:1,look:{...defaultLook},uploads:[], stage:0, unlocked:0, part:'head', hidden:[], chosen:{}, drafts:Object.fromEntries(
    ['head','hand-right','torso'].map(id=>[id,[{dx:0,dy:0,note:'已对齐的样例初稿'}]])),
  manual:{}, joint:'forearm_r', base:0, versions:[{label:'原始提取',patches:[]}],
  pending:{channel:'hand',side:'r',handPose:'follow',start:1,end:3.5,amount:0,note:''}, library:[], actionName:'抬手与侧倾',
});
const modes=[
  [['groups','分组标记'],['exploded','爆炸图'],['wardrobe','试衣'],['source','原图']],
  [['compare','并排对照'],['complete','完整件'],['inferred','补绘区'],['overlay','叠回原图']],
  [['composite','重构图'],['exploded','爆炸图'],['source','原图']],
  [['bones','骨架'],['clean','净图']],
  [['draft','当前稿'],['original','原始提取']],
];
const titles=['角色全图','补绘对照','重构画布','绑定试摆','动作对照','动作回放'];
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
async function read(url){const r=await fetch(url);if(!r.ok)throw Error('读取素材失败');return r.json();}
function nearest(frames,t){
  let lo=0,hi=frames.length-1;const ms=t*1000;
  while(lo<hi){const mid=(lo+hi)>>>1;if(frames[mid].t<ms)lo=mid+1;else hi=mid;}
  return lo>0 && ms-frames[lo-1].t<frames[lo].t-ms?frames[lo-1]:frames[lo];
}
function trajectory(clip){
  if(!clip?.frames.length)return '';
  const coords=clip.frames.filter(f=>f.p[16]?.[2]>.45).map(f=>[f.t/1000/clip.duration*600,5+clamp(f.p[16][1],0,1)*28]);
  if(!coords.length)return '';
  const line=coords.map((v,i)=>(i?'L':'M')+v[0].toFixed(1)+' '+v[1].toFixed(1)).join(' ');
  return `<svg class="pc-track-curve" viewBox="0 0 600 40" preserveAspectRatio="none" aria-hidden="true"><path d="${line}" fill="none" vector-effect="non-scaling-stroke"/></svg>`;
}

export function mount(el,heading){
  const abort=new AbortController(), opts={signal:abort.signal};
  let s=initial(), meta,catalog,clip,clipPromise,rig,observer,live=true,serial=0;
  let mode='groups',zoom=1,grid=true,t=0,speed=1,playing=false,loop=true,raf=0,lastTick=0,hits=[];
  let family='face',detail='face-base',focus=false,yaw=-51,pitch=14,drag=null,ateClick=false,outfitOpen=false;
  let orderStamp='',spread=1,shownSpread=1,opening=0;
  let queue=Promise.resolve(),saveTimer,saveN=0,savestatus='本机预览',toastTimer;
  const $=sel=>el.querySelector(sel), $$=sel=>[...el.querySelectorAll(sel)];
  heading.classList.add('pc-head');
  heading.querySelector('h1').innerHTML=`<span class="pc-brand-icon">${ico('stack')}</span><span>立绘动画工作台<small>piccutterforAnimate</small></span>`;
  el.className='pc-app';
  function notice(msg){const box=$('.pc-toast');if(!box)return;box.textContent=msg;box.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.hidden=true,2900);}
  function showSave(){const n=$('#pc-save');if(n)n.textContent=savestatus;}
  function writeState(){
    clearTimeout(saveTimer);saveTimer=0;const payload=JSON.stringify(s),n=++saveN;
    savestatus='保存中';showSave();
    queue=queue.catch(()=>{}).then(async()=>{
      const r=await fetch('/preview-api/state',{method:'POST',headers:{'Content-Type':'application/json'},body:payload,keepalive:payload.length<32000});
      if(!r.ok)throw Error('保存失败');
      if(n===saveN){savestatus='已保存到本机';showSave();}
    }).catch(()=>{if(n===saveN){savestatus='保存失败 · 点击重试';showSave();notice('进度写入失败，点击保存状态可重试。');}});
  }
  function save(immediate=false){clearTimeout(saveTimer);saveTimer=0;if(immediate)writeState();else saveTimer=setTimeout(writeState,150);}
  function invalidate(){if(s.unlocked>s.stage){s.unlocked=s.stage;nav();}}
  function nav(){
    $('#pc-nav').innerHTML=stages.map(([name,icon],i)=>{
      const active=s.stage===i,done=i<s.unlocked || i===5&&s.unlocked===5&&s.library.length>0;
      return `<button class="pc-step ${active?'active':''} ${done?'done':''}" data-stage="${i}" ${i>s.unlocked?'disabled':''} ${active?'aria-current="step"':''} title="${name}"><span class="pc-step-symbol">${ico(icon)}</span><span class="pc-step-caption"><small>步骤 ${String(i+1).padStart(2,'0')}</small><b>${name}</b></span><span class="pc-step-mark">${ico(done?'check':active?'chev':'lock')}</span></button>`;
    }).join('');
    $('#pc-progress').textContent=String(s.library.length&&s.unlocked===5?6:s.unlocked)+' / 6';
    $('.pc-progress-line i').style.width=(s.library.length&&s.unlocked===5?100:s.unlocked/6*100)+'%';
  }
  const struct=()=>s.stage===2||(s.stage===0&&mode==='exploded');
  const orderKey=stack=>stack.map(g=>g.id+':'+g.parts.map(p=>p.id).join(',')).join('|');
  function right(){
    if(!meta)return;
    if(struct()){
      const stack=currentStack(meta,s);orderStamp=orderKey(stack);
      const selected=stack.find(g=>g.parts.some(p=>p.id===detail));if(selected)family=selected.id;
      if(!stack.some(group=>group.id===family)){
        const group=stack.find(g=>g.id==='body')||stack[0],row=group.parts.find(p=>p.id===representative[group.id])||group.parts[0];
        family=group.id;detail=row.id;s.part=row.parent;
      }
    }
    const view={mode,family,detail,focus,outfitOpen};
    const extras='<details class="pc-outfit-details" '+(outfitOpen?'open':'')+'><summary>'+ico('sliders')+'换图与底衣</summary>'+appearanceControls(s)+'</details>';
    if(s.stage===0 && mode==='wardrobe'){
      $('#pc-inspector').innerHTML='<div class="pc-panel-title">'+ico('sliders')+'<h3>换图与底衣</h3></div>'+appearanceControls(s);return;
    }
    $('#pc-inspector').innerHTML=struct()?structuralPanel(s,meta,view,partsInfo):inspector(s,meta,view,clip)+(s.stage===0||s.stage===3?extras:'');
  }
  function choosePiece(id,group){
    const chosen=currentStack(meta,s).find(g=>g.id===(group||familyFor(id)));
    const piece=chosen?.parts.find(p=>p.id===id);
    if(!piece)return;
    family=chosen.id;detail=id;s.part=piece.parent;right();draw();save();
  }
  function chooseFamily(id){
    const group=currentStack(meta,s).find(g=>g.id===id);if(!group)return;
    const preferred=group.parts.find(p=>p.id===representative[id])||group.parts[0];
    choosePiece(preferred.id,id);
  }
  function locatePart(id){
    const stack=currentStack(meta,s),group=stack.find(g=>g.id===familyFor(id)&&g.parts.some(p=>p.parent===id))||stack.find(g=>g.parts.some(p=>p.parent===id))||stack[0];
    family=group.id;
    const current=group.parts.filter(p=>p.parent===id);
    detail=(current.find(p=>p.id===id||p.id===representative[family])||current[0]||group.parts[0]).id;
  }
  function camera(y,p){
    yaw=clamp(y,-72,72);pitch=clamp(p,-30,30);
    const field=$('[data-field="yaw"]');if(field)field.value=Math.round(yaw);
    const out=$('#pc-angle-camera');if(out)out.textContent=Math.round(yaw)+'°';draw();
  }
  function changeLook(key,value){
    if(!(key in defaultLook))return;
    s.look={...defaultLook,...s.look,[key]:value};right();draw();if(rig)rig.setLook(meta,s).then(()=>draw()).catch(showCanvasError);save(true);
  }
  function controls(){
    const list=s.stage<5?modes[s.stage]:[];
    $('#pc-tools').innerHTML=`<div class="pc-canvas-name">${ico(s.stage>=4?'wave':s.stage===3?'bone':'frame')}<b>${titles[s.stage]}</b></div><div class="pc-segments pc-mode-list">${list.map(([v,n])=>`<button class="pc-button ${v===mode?'active':''}" data-mode="${v}" aria-pressed="${v===mode}">${n}</button>`).join('')}</div>`;
  }
  function footer(){
    $('#pc-foot').innerHTML=`<div class="pc-stage-desc"><b>${stages[s.stage][0]}</b><span>${stages[s.stage][2]}</span></div><div class="pc-actions pc-action-list">${s.stage?iconBtn('back','back','上一步'):''}<button class="pc-primary" data-do="advance">${stages[s.stage][3]} ${ico(s.stage===5?'save':'check')}</button></div>`;
  }
  function selectedPart(id){
    if(!partsInfo[id])return;
    s.part=id;locatePart(id);hits=[];right();draw();save();
  }
  function expandTo(value,animate){
    cancelAnimationFrame(opening);spread=clamp(value,0,1);
    const field=$('[data-field="spread"]'),out=$('#pc-spread-value');
    if(field)field.value=Math.round(spread*100);if(out)out.textContent=Math.round(spread*100)+'%';
    if(!animate){shownSpread=spread;draw();return;}
    const start=performance.now(),from=shownSpread;
    const step=now=>{if(!live||mode!=='exploded')return;const q=clamp((now-start)/320,0,1);
      shownSpread=from+(spread-from)*(1-(1-q)**3);draw();if(q<1)opening=requestAnimationFrame(step);};
    opening=requestAnimationFrame(step);
  }
  function selectJoint(id){s.joint=id;right();draw();save();}
  function currentPatches(){
    if(s.stage===4 && mode==='original')return [];
    const base=s.versions[s.base]?.patches||[];
    return s.stage===4 && (s.pending.amount!==0||s.pending.channel==='hand'&&s.pending.handPose&&s.pending.handPose!=='follow') && s.pending.end>s.pending.start?[...base,s.pending]:base;
  }
  function drawPose(frame){
    const v=$('#pc-video'),c=$('#pc-reference-pose');if(!v||!c||!v.videoWidth)return;
    const w=c.clientWidth,h=c.clientHeight;if(!w||!h)return;
    const ratio=Math.min(devicePixelRatio||1,1.5);if(c.width!==Math.round(w*ratio)||c.height!==Math.round(h*ratio)){c.width=Math.round(w*ratio);c.height=Math.round(h*ratio);}
    const g=c.getContext('2d');g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,w,h);if(!frame?.p?.length)return;
    const scale=Math.min(w/v.videoWidth,h/v.videoHeight),dw=scale*v.videoWidth,dh=scale*v.videoHeight,x0=(w-dw)/2,y0=(h-dh)/2;
    const pos=i=>{const p=frame.p[i];return p&&p[2]>=.5&&p[0]>=0&&p[0]<=1&&p[1]>=0&&p[1]<=1?[x0+p[0]*dw,y0+p[1]*dh]:null;};
    g.lineWidth=1.7;g.strokeStyle='rgba(99,249,214,.88)';g.fillStyle='#c3ffe9';
    for(const [a,b] of [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[24,26],[25,27],[26,28]]){
      const p=pos(a),q=pos(b);if(!p||!q)continue;g.beginPath();g.moveTo(...p);g.lineTo(...q);g.stroke();
      for(const k of [p,q]){g.beginPath();g.arc(...k,2.4,0,Math.PI*2);g.fill();}
    }
  }
  function draw(){
    if(!live||!meta)return;
    if(s.stage<3){
      for(const c of $$('.pc-art')){
        paintStage(c,meta,s,{zoom,grid,yaw,pitch,family,detail,focus,spread:shownSpread,mode:c.dataset.paint||mode}).then(areas=>{if(areas&&c.isConnected&&(s.stage===0||s.stage===2)){hits=areas;c.dataset.regions=String(areas.length);if(struct()&&orderKey(currentStack(meta,s))!==orderStamp){right();if(focus)draw();}}}).catch(()=>{if(c.isConnected)showCanvasError();});
      }
    }else{
      const frame=s.stage>=4 && clip?.frames.length?nearest(clip.frames,t):null;
      if(rig)rig.draw({manual:s.stage===3?s.manual:{},selected:s.joint,bones:s.stage===3&&mode==='bones',frame,track:clip,edits:currentPatches(),time:t,zoom});
      if(s.stage>=4)drawPose(frame);
    }
  }
  function showCanvasError(){const n=$('.pc-stage-error');if(n){n.hidden=false;n.innerHTML=`素材读取失败 <button class="pc-button" data-do="retry">重试</button>`;}}
  function tickInfo(){
    const d=clip?.duration||0;
    const scr=$('[data-field="scrub"]');if(scr){scr.max=d||1;scr.value=t;const track=scr.parentElement;track.style.setProperty('--at',(t/(d||1)*100)+'%');track.style.setProperty('--lo',(s.pending.start/(d||1)*100)+'%');track.style.setProperty('--hi',Math.min(100,s.pending.end/(d||1)*100)+'%');}
    const n=$('#pc-now');if(n)n.textContent=clock(t)+' / '+clock(d);
    const p=$('[data-do="play"]');if(p){p.innerHTML=ico(playing?'pause':'play');p.title=p.ariaLabel=playing?'暂停':'播放';p.setAttribute('aria-pressed',String(playing));}
  }
  function seek(v){t=clamp(v,0,clip?.duration||0);const video=$('#pc-video');if(video?.readyState>=1 && Math.abs(video.currentTime-t)>.002)video.currentTime=Math.min(t,video.duration);tickInfo();draw();}
  function stop(){playing=false;cancelAnimationFrame(raf);$('#pc-video')?.pause();tickInfo();}
  function tick(now){
    if(!playing||!live)return;const v=$('#pc-video');
    if(v && v.readyState && !v.error){t=v.currentTime;if(v.ended){if(loop){seek(0);v.play().catch(stop);}else{stop();return;}}}
    else{t+=(now-lastTick)*speed/1000;if(t>=clip.duration){if(loop)t=0;else{seek(clip.duration);stop();return;}}}
    lastTick=now;tickInfo();draw();raf=requestAnimationFrame(tick);
  }
  async function play(){
    if(playing){stop();return;}if(!clip)return notice('动作数据尚未就绪。');
    if(t>=clip.duration-.035)seek(0);const v=$('#pc-video');
    if(v&&!v.error){v.playbackRate=speed;v.loop=loop;try{await v.play();}catch{return notice('视频无法播放，可用逐帧按钮检查。');}}
    if(!live||s.stage<4)return;playing=true;lastTick=performance.now();tickInfo();raf=requestAnimationFrame(tick);
  }
  function timeline(){
    return `<div class="pc-transport"><div class="pc-playtools pc-play-list">${iconBtn('prev-frame','prev','上一帧')}${iconBtn('play','play','播放')}${iconBtn('next-frame','next','下一帧')}<button class="pc-button" data-do="speed" title="切换播放速度">${speed}×</button>${iconBtn('loop','loop','循环播放','aria-pressed="'+loop+'"')}<output id="pc-now"></output></div><div class="pc-track">${trajectory(clip)}<i class="pc-window"></i><i class="pc-cursor"></i><input type="range" data-field="scrub" min="0" max="${clip?.duration||1}" step=".001" value="${t}" aria-label="动作时间轴"></div></div>`;
  }
  const bindCanvas=()=>`<canvas id="pc-rig" aria-label="绑定角色"></canvas><canvas id="pc-bones" aria-label="关节叠加层"></canvas>`;
  function depthTools(){
    return `<div class="pc-spread pc-depth-toolbar pc-mode-list" ${mode==='exploded'?'':'hidden'}><label>拆开距离<input type="range" min="0" max="100" value="${Math.round(spread*100)}" data-field="spread" aria-label="拆开距离"><output id="pc-spread-value">${Math.round(spread*100)}%</output></label>
    <label>视角<input type="range" min="-72" max="72" value="${Math.round(yaw)}" data-field="yaw" aria-label="旋转视角"><output id="pc-angle-camera">${Math.round(yaw)}°</output></label><button class="pc-button" data-do="reset-camera">复位</button></div>`;
  }
  function stageContent(){
    if(s.stage===1 && mode==='compare')return `<div class="pc-dual"><div class="pc-cell"><span class="pc-plate">原始可见区</span><canvas class="pc-art" data-paint="visible"></canvas></div><div class="pc-cell"><span class="pc-plate colored">补全候选</span><canvas class="pc-art" data-paint="complete"></canvas></div></div>`;
    if(s.stage<3)return '<canvas class="pc-art" tabindex="0" aria-label="'+titles[s.stage]+'，在爆炸图中拖动或按方向键转动"></canvas>';
    if(s.stage===3)return bindCanvas();
    const real=catalog.referenceVideo?'<video id="pc-video" preload="auto" muted playsinline src="/preview-media/reference/03.mp4"></video><canvas id="pc-reference-pose"></canvas>':'<span class="pc-blank">未指定参考视频</span>';
    return `<div class="pc-dual"><div class="pc-cell pc-footage"><span class="pc-plate">参考视频</span>${real}</div><div class="pc-cell"><span class="pc-plate colored">绑定角色</span>${bindCanvas()}</div></div>`;
  }
  function durationText(){return s.stage>=4&&clip?clip.fps.toFixed(0)+' FPS · '+clip.frames.length+' 帧':s.stage===3?'23 个骨架节点':meta.width+' × '+meta.height+' px';}
  async function center(){
    const token=++serial;cancelAnimationFrame(opening);stop();rig?.dispose();rig=null;observer?.disconnect();hits=[];
    const motion=s.stage>=4;
    $('#pc-center').innerHTML=`<div id="pc-tools"></div><div class="pc-artboard ${grid?'grid':''} ${motion?'motion':''}"><i class="pc-corner tl"></i><i class="pc-corner tr"></i><i class="pc-corner bl"></i><i class="pc-corner br"></i>${stageContent()}<span class="pc-stage-error" hidden></span></div>${depthTools()}${motion?timeline():''}<div class="pc-viewbar"><span>${ico(motion?'clip':'frame')}<span id="pc-spec">${durationText()}</span></span><div class="pc-scale-list">${iconBtn('grid','grid','切换画布网格','aria-pressed="'+grid+'"')}${iconBtn('minus','minus','缩小')}<button class="pc-zoom" data-do="fit" title="恢复适屏比例">${Math.round(zoom*100)}%</button>${iconBtn('plus','plus','放大')}</div></div>`;
    controls();const board=$('.pc-artboard');board.classList.toggle('pc-orbit',mode==='exploded');observer=new ResizeObserver(draw);observer.observe(board);
    if(!motion && s.stage<3){draw();return;}
    try{
      if(motion && catalog.motion && !clip){clipPromise??=read('/preview-data/motion.json').catch(e=>{clipPromise=null;throw e;});const result=await clipPromise;if(token!==serial||!live)return;clip=result;
        $('#pc-spec').textContent=durationText();$('.pc-track').insertAdjacentHTML('afterbegin',trajectory(clip));right();}
      if(token!==serial||!live)return;
      const video=$('#pc-video');if(video){video.playbackRate=speed;video.loop=loop;video.addEventListener('loadedmetadata',()=>{if(video.isConnected)seek(t);});video.addEventListener('seeked',()=>{if(video.isConnected)draw();});video.addEventListener('error',()=>{if(video.isConnected)showCanvasError();});}
      if(motion&&!clip)notice('未准备动作轨迹，可返回关节绑定试摆。');
      const mod=await import('/preview-static/rig.js');if(token!==serial||!live)return;
      const r=await mod.makeRig($('#pc-rig'),$('#pc-bones'),selectJoint);
      if(token!==serial||!live){r.dispose();return;}rig=r;await r.setLook(meta,s);if(token!==serial||!live)return;draw();board.dataset.ready='true';tickInfo();
    }catch(err){if(token===serial&&live){console.warn(err);showCanvasError();}}
  }
  function updateStage(next,store=true,initialMode){
    s.stage=next;if(next===1 && !s.drafts[s.part])s.part='head';
    mode=initialMode||modes[next]?.[0][0]||'saved';zoom=1;t=0;
    nav();right();footer();center();if(store)save(true);
  }
  function showDialog(html){const d=$('#pc-dialog');d.innerHTML=html;d.showModal();}
  function sources(){
    const photos=catalog.sourcePhoto?'<div><img alt="文章中的照片参考" src="/preview-media/reference/01.jpg"><b>照片参考 · 01.jpg</b></div>':'';
    showDialog(`<div class="pc-dialog-heading"><h3>项目素材</h3>${iconBtn('close-dialog','close','关闭')}</div><div class="pc-sources"><div><img src="/preview-data/actor.webp" alt="白发角色原图"><b>立绘 · 白发双马尾</b></div>${photos}</div>${catalog.referenceVideo?'<p>动作参考 · 03.mp4，进入「动作调优」后可播放。</p>':''}`);
  }
  function keepEdit(){
    const p=s.pending,d=clip?.duration||0;
    if(!d || !(p.start>=0&&p.end<=d+.001&&p.end>p.start)){notice('请设置有效的起止时间。');return false;}
    if(!p.amount&&!(p.channel==='hand'&&p.handPose&&p.handPose!=='follow')){notice('先调整幅度，再保存新稿。');return false;}
    const base=s.versions[s.base],lbl={body:'右肘',face:'表情',hand:p.side==='l'?'左手':'右手'}[p.channel];
    s.versions.push({label:p.note.trim()||lbl+'局部调整',patches:[...base.patches,{...p}]});s.base=s.versions.length-1;
    s.pending={...p,amount:0,note:'',handPose:'follow'};invalidate();mode='draft';right();controls();draw();save(true);return true;
  }
  function advance(){
    if(s.stage===4){if(!clip)return notice('请先载入动作轨迹。');if((s.pending.amount||s.pending.channel==='hand'&&s.pending.handPose&&s.pending.handPose!=='follow')&&!keepEdit())return;}
    if(s.stage<5){s.unlocked=Math.max(s.unlocked,s.stage+1);updateStage(s.stage+1);return;}
    const name=s.actionName.trim();if(!name)return notice('请给动作命名。');
    if(!clip)return notice('动作数据尚未就绪。');
    const previous=s.library.find(a=>a.name===name&&a.base===s.base);
    if(!previous)s.library.push({id:crypto.randomUUID(),name,base:s.base});
    nav();right();save(true);notice(previous?'这个版本已经在动作库里。':'已存入动作库，可随时回放。');
  }
  function handleClick(e){
    const b=e.target.closest('button');if(!b||!el.contains(b)||b.disabled)return;
    if(b.dataset.piece){choosePiece(b.dataset.piece,family);return;}
    if(b.dataset.family){chooseFamily(b.dataset.family);return;}
    if(b.dataset.stage!=null){const n=Number(b.dataset.stage);if(n<=s.unlocked&&n!==s.stage)updateStage(n);return;}
    if(b.dataset.category){const next=Object.keys(partsInfo).find(id=>partsInfo[id].group===b.dataset.category);if(next)selectedPart(next);return;}
    if(b.dataset.part){selectedPart(b.dataset.part);return;}
    if(b.dataset.mode){const prev=mode;mode=b.dataset.mode;if(mode==='wardrobe'&&!s.look.baseOnly)changeLook('baseOnly',true);controls();right();$('.pc-artboard').classList.toggle('pc-orbit',mode==='exploded');
      const spreadBar=$('.pc-spread');if(spreadBar)spreadBar.hidden=mode!=='exploded';
      if(mode==='exploded'){shownSpread=0;expandTo(spread||1,true);return;}cancelAnimationFrame(opening);if(s.stage===1&&(prev==='compare'||mode==='compare'))center();else draw();return;}
    if(b.dataset.layer){const id=b.dataset.layer;
      const hidden=new Set(s.hidden);
      if(struct()){
        const parent=currentStack(meta,s).find(g=>g.id===family)?.parts.find(p=>p.id===id)?.parent;
        const siblings=meta.details?.[parent]||[];
        if(siblings.length&&hidden.delete(parent))for(const r of siblings)hidden.add(r.id);
        if(/^(white|lash|iris)-/.test(id)){
          const side=id.split('-')[1];
          if(hidden.delete('eye-'+side))for(const name of ['white','iris','lash'])hidden.add(name+'-'+side);
        }
      }
      if(!hidden.delete(id))hidden.add(id);
      s.hidden=[...hidden];right();draw();save();return;}
    if(b.dataset.version!=null){s.chosen[s.part]=Number(b.dataset.version);invalidate();right();draw();save();return;}
    if(b.dataset.motionVersion!=null){s.base=Number(b.dataset.motionVersion);s.pending.amount=0;s.pending.handPose='follow';mode='draft';invalidate();controls();right();draw();save();return;}
    if(b.dataset.preset){s.manual=({raise:{upperarm_r:-48,forearm_r:-32},lean:{chest:16,head:-10},bend:{thigh_r:28,shin_r:-40}})[b.dataset.preset];right();draw();save();return;}
    if(b.dataset.replay||b.dataset.openMotion){const a=s.library.find(v=>v.id===(b.dataset.replay||b.dataset.openMotion));if(!a)return;
      s.base=a.base;s.actionName=a.name;s.pending.amount=0;s.pending.handPose='follow';if(b.dataset.openMotion){updateStage(4);}else{stop();seek(0);right();draw();save();play();}return;}
    switch(b.dataset.do){
      case 'advance':advance();break;
      case 'focus-plate':
        if(mode!=='exploded'){mode='exploded';center();focus=true;}else focus=!focus;
        right();draw();break;
      case 'reset-camera':camera(-51,14);break;
      case 'inspect-face':family='face';detail='face-base';focus=true;mode='exploded';right();center();break;
      case 'reset-look':s.look={...defaultLook};changeLook('baseOnly',false);break;
      case 'import-look':showDialog(uploadDialog(swappableSlot(detail)==='mouth'?'handRight':swappableSlot(detail)||'handRight'));break;
      case 'back':updateStage(Math.max(0,s.stage-1));break;
      case 'sources':sources();break;
      case 'revise':showDialog(revisionDialog(s));break;
      case 'close-dialog':$('#pc-dialog').close();break;
      case 'all-layers':s.hidden=[];right();draw();save();break;
      case 'reset-joints':s.manual={};right();draw();save();break;
      case 'grid':grid=!grid;$('.pc-artboard').classList.toggle('grid',grid);b.setAttribute('aria-pressed',String(grid));break;
      case 'minus':case 'plus':case 'fit':
        zoom=b.dataset.do==='fit'?1:clamp(zoom+(b.dataset.do==='plus'?.25:-.25),.5,2);$('.pc-zoom').textContent=Math.round(zoom*100)+'%';draw();break;
      case 'prev-frame':case 'next-frame':stop();seek(t+(b.dataset.do==='next-frame'?1:-1)/(clip?.fps||24));break;
      case 'play':play();break;
      case 'speed':speed=speed===1?.5:speed===.5?.25:1;b.textContent=speed+'×';if($('#pc-video'))$('#pc-video').playbackRate=speed;break;
      case 'loop':loop=!loop;b.setAttribute('aria-pressed',String(loop));if($('#pc-video'))$('#pc-video').loop=loop;break;
      case 'keep-edit':if(keepEdit())notice('调优稿已保存。');break;
      case 'save':save(true);break;
      case 'retry':center();break;
      case 'retry-load':init();break;
    }
  }
  function handleField(e){
    const a=e.target,key=a.dataset.field;
    if(a.dataset.look){changeLook(a.dataset.look,a.type==='checkbox'?a.checked:a.value);return;}
    if(!key)return;
    if(key==='yaw'){camera(Number(a.value),pitch);return;}
    if(key==='uploadSlot'){
      const hair=a.value==='hair';$('#pc-upload-back').hidden=!hair;$('#pc-upload-back input').required=hair;
      $('#pc-upload-caption').textContent=hair?'前发 PNG':'透明 PNG';$('#pc-upload-help').textContent=uploadHelp(a.value);return;
    }
    if(key==='spread'){expandTo(Number(a.value)/100,false);return;}
    if(key==='scrub'){const targetTime=Number(a.value);stop();seek(targetTime);return;}
    if(key==='joint'){selectJoint(a.value);return;}
    if(key==='angle'){s.manual[s.joint]=Number(a.value);$('#pc-angle-value').textContent=a.value+'°';draw();save();return;}
    if(key==='actionName'){s.actionName=a.value;save();return;}
    if(key in s.pending){
      if(!a.value && ['start','end'].includes(key))return;
      s.pending[key]=['start','end','amount'].includes(key)?Number(a.value):a.value;
      if(key==='channel')right();
      if(key==='amount')$('#pc-tune-value').textContent=a.value+(s.pending.channel==='face'?'':'°');
      if(['amount','handPose','side'].includes(key)&&mode==='original'){mode='draft';controls();}
      tickInfo();draw();save();
    }
  }
  function onBoard(e){
    if(!e.target.classList.contains('pc-art')||![0,2].includes(s.stage)||!['groups','exploded'].includes(mode))return;
    if(ateClick){ateClick=false;return;}
    const rect=e.target.getBoundingClientRect(),x=(e.clientX-rect.left)*e.target.clientWidth/rect.width,y=(e.clientY-rect.top)*e.target.clientHeight/rect.height;
    if(mode==='exploded'&&hits.some(h=>h.im)){const found=pickScene(hits,x,y);if(found)choosePiece(found.id,found.group);return;}
    const found=hits.filter(({b})=>x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3]).sort((a,b)=>(a.b[2]-a.b[0])*(a.b[3]-a.b[1])-(b.b[2]-b.b[0])*(b.b[3]-b.b[1]))[0];
    if(found)selectedPart(found.id);
  }
  el.addEventListener('pointerdown',e=>{if(mode!=='exploded'||!e.isPrimary||e.button!==0||!e.target.matches('.pc-art'))return;
    ateClick=false;drag={x:e.clientX,y:e.clientY,yaw,pitch,id:e.pointerId};e.target.setPointerCapture(e.pointerId);},opts);
  el.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(!ateClick&&Math.hypot(dx,dy)<5)return;
    ateClick=true;camera(drag.yaw+dx*.30,drag.pitch+dy*.18);},opts);
  for(const event of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(event,()=>{drag=null;},opts);
  el.addEventListener('keydown',e=>{if(mode!=='exploded'||!e.target.matches('.pc-art'))return;
    const d={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,-3],ArrowDown:[0,3]}[e.key];if(d){e.preventDefault();camera(yaw+d[0],pitch+d[1]);}},opts);
  el.addEventListener('toggle',e=>{if(e.target.isConnected&&e.target.matches('.pc-outfit-details'))outfitOpen=e.target.open;},{...opts,capture:true});
  async function putImage(file){
    if(!file?.size||file.size>8*1024*1024)throw Error('请选择 8 MB 以内的透明 PNG');
    const head=new Uint8Array(await file.slice(0,8).arrayBuffer());
    if(![137,80,78,71,13,10,26,10].every((v,i)=>head[i]===v))throw Error('请选择 PNG 格式的图片');
    const im=await createImageBitmap(file);try{
      if(im.width>4096||im.height>4096)throw Error('每边最多 4096 像素');
      const canvas=document.createElement('canvas');canvas.width=im.width;canvas.height=im.height;const g=canvas.getContext('2d');g.drawImage(im,0,0);
      const rgba=g.getImageData(0,0,im.width,im.height).data;let l=im.width,t=im.height,r=0,b=0,alpha=false;
      for(let i=3;i<rgba.length;i+=4){if(rgba[i]<254)alpha=true;if(rgba[i]<10)continue;const j=i>>>2,x=j%im.width,y=Math.floor(j/im.width);l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x+1);b=Math.max(b,y+1);}
      if(!alpha||r<=l||b<=t)throw Error('图片需要有可见部件和透明背景');
      canvas.width=r-l;canvas.height=b-t;g.drawImage(im,-l,-t);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      const res=await fetch('/preview-api/wardrobe',{method:'POST',headers:{'Content-Type':'image/png'},body:blob});
      if(!res.ok)throw Error('本机素材保存失败，可重新采用');return (await res.json()).id;
    }finally{im.close();}
  }
  el.addEventListener('submit',async e=>{if(e.target.id!=='pc-attachment-form')return;e.preventDefault();
    const form=e.target,btn=form.querySelector('[type=submit]'),m=$('#pc-upload-msg'),data=new FormData(form),slot=data.get('slot'),name=String(data.get('name')).trim();
    if(!name){m.textContent='请填写替换图名称';return;}btn.disabled=true;
    try{const files=[await putImage(data.get('front'))];if(slot==='hair')files.push(await putImage(data.get('back')));
      const id=crypto.randomUUID();s.uploads.push({id,name,slot,files});$('#pc-dialog').close();changeLook(slot,id);notice('替换图已对齐并保存。');
    }catch(err){m.textContent=err.message;}finally{btn.disabled=false;}
  },opts);
  el.addEventListener('click',handleClick,opts);el.addEventListener('click',onBoard,opts);el.addEventListener('input',handleField,opts);
  el.addEventListener('submit',e=>{if(e.target.id!=='pc-revision-form')return;e.preventDefault();
    const form=new FormData(e.target),note=String(form.get('feedback')||'').trim();if(!note)return notice('请填写退回意见。');
    const drafts=s.drafts[s.part];drafts.push({dx:Number(form.get('dx')),dy:Number(form.get('dy')),note});s.chosen[s.part]=drafts.length-1;
    $('#pc-dialog').close();invalidate();right();draw();save(true);notice('新稿已生成，原稿仍可对照。');
  },opts);
  async function init(){
    el.innerHTML='<div class="pc-loading">正在打开角色画布…</div>';
    try{
      const [parts,cat,stored]=await Promise.all([read('/preview-data/parts.json'),read('/preview-api/catalog'),read('/preview-api/state')]);
      if(!live)return;meta=parts;catalog=cat;if(stored?.version===1){s={...initial(),...stored};savestatus='已保存到本机';}
      el.innerHTML=`<div class="pc-workspace"><aside class="pc-workflow"><div class="pc-nav-title">制作流程 <span id="pc-progress"></span></div><div class="pc-progress-line"><i></i></div><nav id="pc-nav" aria-label="制作步骤"></nav><div class="pc-file"><span class="pc-file-icon">${ico('folder')}</span><span><small>当前项目</small><b>白发双马尾</b></span><button class="pc-button" data-do="sources" title="查看参考素材" aria-label="查看参考素材">${ico('chev')}</button></div></aside><section class="pc-main"><div class="pc-projectbar pc-project-list"><button class="pc-project-id" aria-label="查看项目素材" data-do="sources" title="查看项目素材">${ico('photo')} 白发双马尾 <small>流程预览</small></button><button class="pc-button" data-do="save" title="保存当前进度"><i></i><span id="pc-save">${savestatus}</span></button></div><div id="pc-center"></div><div id="pc-foot"></div></section><aside id="pc-inspector" aria-label="步骤检查器"></aside></div><dialog id="pc-dialog"></dialog><div class="pc-toast" role="status" hidden></div>`;
      s.pending={side:'r',handPose:'follow',...s.pending};s.look={...defaultLook,...s.look};s.uploads=s.uploads||[];locatePart(s.part);
      for(const part of meta.parts.filter(p=>p.inferred>0))s.drafts[part.id]??=[{dx:0,dy:0,note:'已对齐的样例候选'}];
      const link=new URL(location.href),exploded=link.searchParams.get('view')==='exploded',wear=link.searchParams.get('view')==='basewear';
      if(wear)s.look={...s.look,baseOnly:true};
      if(exploded||wear){link.searchParams.delete('view');history.replaceState(history.state,'',link.href);}
      updateStage(exploded||wear?0:clamp(s.stage,0,s.unlocked),false,wear?'wardrobe':exploded?'exploded':null);
    }catch(err){if(live)el.innerHTML='<div class="pc-loading">项目未能读取。<button class="pc-button" data-do="retry-load">重新载入</button></div>';}
  }
  function flush(){if(saveTimer)save(true);}
  window.addEventListener('pagehide',flush,opts);init();
  return ()=>{flush();live=false;serial++;cancelAnimationFrame(opening);abort.abort();stop();observer?.disconnect();rig?.dispose();clearTimeout(toastTimer);heading.classList.remove('pc-head');el.classList.remove('pc-app');};
}
