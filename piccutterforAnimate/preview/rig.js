import {rigMaterials,resolveHand,fitWardrobeRig} from './rig-look.js';
import {defaultLook} from './appearance.js';
import { readSkeletonJson, Pose } from '/preview-rig/src/core/index.js';
import { WebGLRenderer } from '/preview-rig/src/webgl/renderer.js';
import { drawSkeletonGeometry, imageLookup } from '/preview-rig/src/core/draw.js';

const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const wrap=n=>((n+540)%360)-180;
const degrees=(x,y)=>Math.atan2(y,x)*180/Math.PI;
const url='/preview-rig/images/';
let resources;
function loadResources(){
  if(!resources)resources=(async()=>{
    const read=async name=>{const r=await fetch(url+name);if(!r.ok)throw Error('角色绑定素材读取失败');return r.json();};
    const [json,manifest]=await Promise.all([read('character.json'),read('manifest.json')]);
    const entries=await Promise.all(manifest.images.map(async name=>{const image=new Image();image.src=url+name+'.png';await image.decode();return [name,image];}));
    fitWardrobeRig(json,manifest);
    return {json,manifest,images:new Map(entries)};
  })().catch(err=>{resources=null;throw err;});
  return resources;
}

export const jointNames={head:'头部', chest:'上身',hip:'骨盆',foot_r:'右踝',foot_l:'左踝', upperarm_r:'右肩', forearm_r:'右肘', hand_r:'右腕',
  upperarm_l:'左肩',forearm_l:'左肘',hand_l:'左腕',thigh_r:'右髋',shin_r:'右膝',thigh_l:'左髋',shin_l:'左膝'};
const chains=[['hip','chest','head'],['chest','upperarm_r','forearm_r','hand_r'],['chest','upperarm_l','forearm_l','hand_l'],
  ['hip','thigh_r','shin_r','foot_r'],['hip','thigh_l','shin_l','foot_l']];

function imageTriangle(ctx, img, pos, uv, idx, pixel){
  const [i,j,k]=idx;
  const [a,b,c]=[i,j,k].map(n=>pixel(pos[2*n],pos[2*n+1]));
  const [u,v,w]=[i,j,k].map(n=>[uv[n*2]*img.width,uv[n*2+1]*img.height]);
  const ex=v[0]-u[0],ey=v[1]-u[1],fx=w[0]-u[0],fy=w[1]-u[1],det=ex*fy-ey*fx;
  if(Math.abs(det)<.0001)return;
  const bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1];
  const ma=(bx*fy-cx*ey)/det,mc=(cx*ex-bx*fx)/det,mb=(by*fy-cy*ey)/det,md=(cy*ex-by*fx)/det;
  ctx.save();ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.lineTo(...c);ctx.closePath();ctx.clip();
  ctx.setTransform(ma,mb,mc,md,a[0]-ma*u[0]-mc*u[1],a[1]-mb*u[0]-md*u[1]);ctx.drawImage(img,0,0);ctx.restore();
}

export async function makeRig(canvas,overlay,onPick){
  const {json,manifest,images}=await loadResources();
  const sk=readSkeletonJson(json,'NILA').skeleton, pose=new Pose(sk);
  const ids=Object.fromEntries(sk.bones.map((b,i)=>[b.name,i]));
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true}) || canvas.getContext('webgl',{alpha:true,antialias:true});
  const renderer=gl ? new WebGLRenderer(gl) : null;
  const original=renderer ? renderer.imageTextures(images) : imageLookup(images);
  let newer=()=>null,look=defaultLook,handBank={},active={},owned=[],materialEpoch=0,disposed=false;
  const textures=name=>newer(active[name]||name)||original(name);
  async function setLook(meta,state){
    const epoch=++materialEpoch,mat=await rigMaterials(meta,state,images,manifest);
    if(disposed||epoch!==materialEpoch)return;
    for(const tex of owned)renderer?.deleteTexture(tex);owned=[];
    const entries=new Map();
    for(const [name,im] of mat.replacements){
      const t=renderer?renderer.createTexture(im):im;if(renderer)owned.push(t);entries.set(name,t);
    }
    newer=imageLookup(entries);look=mat.look;handBank=mat.hands;
  }
  const soft=renderer ? null : canvas.getContext('2d');
  const pen=overlay.getContext('2d');let pins={};
  function aim(name,angle,limit=125){
    const i=ids[name],m=pose.world[i];
    pose.local[i].rotation+=clamp(wrap(angle-degrees(m.a,m.b)),-limit,limit);
    pose.updateWorld(sk);
  }
  function draw({manual={},selected='forearm_r',bones=false,frame=null,track=null,edits=[],time=0,zoom=1}={}){
    const size=canvas.getBoundingClientRect();if(!size.width||!size.height)return;
    const dpr=Math.min(window.devicePixelRatio||1,1.6),width=Math.round(size.width*dpr),height=Math.round(size.height*dpr);
    if(canvas.width!==width||canvas.height!==height){canvas.width=overlay.width=width;canvas.height=overlay.height=height;}
    pose.reset(sk);for(const entry of pose.ik)entry.mix=0;pose.updateWorld(sk);
    const points=frame?.p || [];
    const usable=i=>points[i] && points[i][2]>=.45 && points[i][0]>=0 && points[i][0]<=1 && points[i][1]>=0 && points[i][1]<=1;
    const angle=(i,j)=>degrees((points[j][0]-points[i][0])*track.width,(points[i][1]-points[j][1])*track.height);
    const offset=(channel,side)=>edits.filter(e=>e.channel===channel && (!side||(e.side||'r')===side) && time>=e.start && time<=e.end)
      .reduce((sum,e)=>sum+e.amount*clamp(Math.min((time-e.start)/.12,(e.end-time)/.12),0,1),0);
    if(points.length){
      if(usable(11)&&usable(12)){
        const tilt=clamp(wrap(angle(12,11)),-26,26);
        pose.local[ids.chest].rotation+=tilt;pose.updateWorld(sk);
      }
      if(usable(7)&&usable(8)){
        const lean=clamp(wrap(angle(8,7)),-32,32);
        aim('head',90+lean,36);
      }
      for(const [side,shoulder,elbow,wrist,finger] of [['l',11,13,15,19],['r',12,14,16,20]]){
        if(usable(shoulder)&&usable(elbow))aim('upperarm_'+side,angle(shoulder,elbow));
        if(usable(elbow)&&usable(wrist))aim('forearm_'+side,angle(elbow,wrist));
        if(usable(wrist)&&usable(finger))aim('hand_'+side,angle(wrist,finger),55);
        const curl=frame.h?.[side];
        if(Number.isFinite(curl))pose.local[ids['hand_'+side]].scale_y*=.77+curl*.23;
      }
      for(const [side,hip,knee,ankle,toe] of [['l',23,25,27,31],['r',24,26,28,32]]){
        if(usable(hip)&&usable(knee))aim('thigh_'+side,angle(hip,knee),110);
        if(usable(knee)&&usable(ankle))aim('shin_'+side,angle(knee,ankle),125);
        if(usable(ankle)&&usable(toe))aim('foot_'+side,angle(ankle,toe),55);
      }
      const f=frame.f;
      if(f){for(const [i,side] of ['l','r'].entries())pose.local[ids['eye_'+side]].scale_y*=clamp(1-f[i]*.94,.12,1);
        const mouth=sk.slots.findIndex(s=>s.name==='mouth');
        pose.attachment[mouth]=f[2]+offset('face')*.012>.17?'mouth_o':'mouth_smile';
        pose.local[ids.mouth].scale_x*=clamp(1+(f[3]+f[4])*.18+offset('face')*.01,.55,1.65);}
    }
    if(look.mouth==='open'||look.mouth==='closed'){
      const idx=sk.slots.findIndex(s=>s.name==='mouth');pose.attachment[idx]=look.mouth==='open'?'mouth_o':'mouth_smile';
    }
    for(const side of ['l','r']){
      const slot='hand_'+side,gesture=resolveHand(look,side,frame,track,time,edits);
      active[slot]=handBank[slot]?.[gesture]||slot;
    }
    for(const [key,val] of Object.entries(manual))if(jointNames[key])pose.local[ids[key]].rotation+=val;
    for(const side of ['r','l'])pose.local[ids['hand_'+side]].rotation+=offset('hand',side);
    pose.local[ids.forearm_r].rotation+=offset('body');
    pose.updateWorld(sk);
    const camera={x:0,y:1534,zoom:Math.min(height/2890,width/1750)*zoom};
    const pixel=(x,y)=>[width/2+(x-camera.x)*camera.zoom,height/2-(y-camera.y)*camera.zoom];
    if(renderer){
      gl.viewport(0,0,width,height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      renderer.begin(width,height,camera);renderer.drawSkeleton(sk,pose,textures);renderer.end();
    }else{
      soft.clearRect(0,0,width,height);
      drawSkeletonGeometry(sk,pose,textures,(img,blend,pos,uv,tri)=>{
        for(let i=0;i<tri.length;i+=3)imageTriangle(soft,img,pos,uv,[tri[i],tri[i+1],tri[i+2]],pixel);
      });
    }
    pins={};pen.clearRect(0,0,width,height);
    if(bones){
      const joint=n=>{const m=pose.world[ids[n]];return pixel(m.tx,m.ty);};
      pen.lineWidth=2.2*dpr;pen.lineCap='round';pen.strokeStyle='rgba(0,105,95,.77)';
      for(const chain of chains){pen.beginPath();chain.forEach((n,i)=>{const p=joint(n);if(i)pen.lineTo(...p);else pen.moveTo(...p);pins[n]=p;});pen.stroke();}
      for(const [name,p] of Object.entries(pins)){
        pen.beginPath();pen.arc(...p,(name===selected?6:3.5)*dpr,0,Math.PI*2);pen.fillStyle=name===selected?'#ed9863':'#effffa';pen.fill();
        pen.lineWidth=1.7*dpr;pen.strokeStyle=name===selected?'#854e37':'#237b72';pen.stroke();
      }
    }
  }
  function pick(e){const box=overlay.getBoundingClientRect();const ratio=overlay.width/box.width;
    const x=(e.clientX-box.left)*ratio,y=(e.clientY-box.top)*ratio;
    const near=Object.entries(pins).filter(([k])=>jointNames[k]).map(([k,p])=>[k,Math.hypot(p[0]-x,p[1]-y)]).sort((a,b)=>a[1]-b[1])[0];
    if(near && near[1]<20*ratio)onPick(near[0]);
  }
  overlay.addEventListener('click',pick);
  return {draw,setLook,dispose(){disposed=true;for(const tex of owned)renderer?.deleteTexture(tex);owned=[];overlay.removeEventListener('click',pick);renderer?.dispose();gl?.getExtension('WEBGL_lose_context')?.loseContext();}};
}
