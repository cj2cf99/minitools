import {innerPlanes,planeFor,currentStack,tierRuns,paintRecord} from './appearance.js';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const bbox=list=>[Math.min(...list.map(r=>r.rect[0])),Math.min(...list.map(r=>r.rect[1])),Math.max(...list.map(r=>r.rect[2])),Math.max(...list.map(r=>r.rect[3]))];
const mix=(a,b,t)=>a+(b-a)*t;
const rgba=(hex,a)=>'rgba('+[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(',')+','+a+')';
const alphaMaps=new WeakMap();
function opaque(hit,x,y){
 const [a,b,c,d,e,f]=hit.mat,det=a*d-b*c;if(Math.abs(det)<1e-7)return false;
 const u=(d*(x-e)-c*(y-f))/det,v=(a*(y-f)-b*(x-e))/det,rect=hit.rect;
 if(u<rect[0]||u>=rect[2]||v<rect[1]||v>=rect[3])return false;
 const im=hit.im;let data=alphaMaps.get(im);
 if(!data){const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(im,0,0);
  const buf=g.getImageData(0,0,c.width,c.height).data;data=new Uint8Array(c.width*c.height);for(let i=0;i<data.length;i++)data[i]=buf[4*i+3];alphaMaps.set(im,data);}
 const ix=Math.floor((u-rect[0])/(rect[2]-rect[0])*im.width),iy=Math.floor((v-rect[1])/(rect[3]-rect[1])*im.height);
 return data[iy*im.width+ix]>26;
}
export function pickScene(hits,x,y){
 const inside=o=>x>=o.b[0]&&x<=o.b[2]&&y>=o.b[1]&&y<=o.b[3];
 const top=[...hits].reverse();
 return top.find(h=>h.labelHit&&inside(h))||top.find(h=>h.im&&inside(h)&&opaque(h,x,y));
}
function grouped(meta,records,state,view){
 const stack=currentStack(meta,state),group=stack.find(p=>p.id===view.family)||stack[0];
 const planes=view.focus?Object.entries(innerPlanes[group.family]||{[group.family]:group.name}).map(([id,name])=>({
  id,name,tier:group.tier,group:group.id,color:group.color,parts:records.filter(r=>r.group===group.id&&planeFor(r.id,group.family)===id)
 })):stack.map(p=>({id:p.id,name:p.name,tier:p.tier,group:p.id,color:p.color,parts:records.filter(r=>r.group===p.id)}));
 // 数据和检查器均为从前到后。画布要先画远处，再覆盖近处。
 return planes.filter(p=>p.parts.length).reverse();
}
function outline(g,pts,fill,stroke,weight=1){
 g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();
 if(fill){g.fillStyle=fill;g.fill();}if(stroke){g.strokeStyle=stroke;g.lineWidth=weight;g.stroke();}
}
const rectPts=b=>[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]];
function leaders(g,marks,w,h,focus){
 if(!marks.length)return;
 const margin=8,gap=4;
 g.font='600 12px "Microsoft YaHei UI",sans-serif';
 for(const m of marks)m.width=g.measureText(m.name).width+14;
 const available=w-2*margin,required=marks.reduce((n,m)=>n+m.width,0)+gap*(marks.length-1);
 const compact=required>available;
 // 标签沿深度轴排列；单个手势偏在一侧时也不会改变阅读顺序。
 let next=margin;
 for(const [i,m] of marks.entries()){
  m.left=compact?margin+available*(i+.5)/marks.length-m.width/2:Math.max(next,clamp(m.axis-m.width/2,margin,w-margin-m.width));
  next=m.left+m.width+gap;
 }
 next=w-margin;
 for(const m of [...marks].reverse()){
  if(!compact)m.left=Math.min(m.left,next-m.width);
  m.left=clamp(m.left,margin,w-margin-m.width);next=m.left-gap;
 }
 const y=h-(focus?18:41);
 for(const m of marks){
  if(compact&&!m.selected)continue;
  const mid=m.left+m.width/2;
  g.strokeStyle=rgba(m.color,m.selected?.82:.42);g.lineWidth=m.selected?1.4:.8;
  g.beginPath();g.moveTo(m.x,m.y);g.lineTo(m.x,y-20);g.lineTo(mid,y-12);g.stroke();
  g.beginPath();g.arc(m.x,m.y,m.selected?2.6:1.8,0,Math.PI*2);g.fillStyle=m.color;g.fill();
  g.beginPath();g.roundRect(m.left,y-11,m.width,21,5);g.fillStyle=m.selected?m.color:m.labelBg;g.fill();g.strokeStyle=rgba(m.color,.5);g.lineWidth=.8;g.stroke();
  g.fillStyle=m.selected?'#fff':m.ink;g.textAlign='center';g.textBaseline='middle';g.fillText(m.name,mid,y);
  m.hits.push({id:m.id,group:m.group,labelHit:true,b:[m.left,y-11,m.left+m.width,y+10]});
 }
 if(focus)return;
 const bands=tierRuns(marks);
 for(const band of bands){
  const first=band.items[0],last=band.items.at(-1),l=first.left,r=last.left+last.width,mid=(l+r)/2,y=h-12;
  g.font='600 11px "Microsoft YaHei UI",sans-serif';const textWidth=g.measureText(band.tier).width+8;
  g.strokeStyle=rgba(first.color,.7);g.lineWidth=1;g.beginPath();
  for(const [from,to] of [[l,mid-textWidth/2],[r,mid+textWidth/2]]){
   g.moveTo(from,y-4);g.lineTo(from,y);if(Math.abs(to-mid)<Math.abs(from-mid))g.lineTo(to,y);
  }
  g.stroke();g.textAlign='center';g.textBaseline='middle';g.fillStyle=first.ink;g.fillText(band.tier,mid,y);
 }
}

export function projectScene(g,w,h,meta,records,state,view){
 const plates=grouped(meta,records,state,view),hits=[],spread=clamp(view.spread??1,0,1);
 if(!plates.length)return hits;
 const focus=!!view.focus,compact=w<500,zoom=view.zoom||1,all=plates.flatMap(p=>p.parts);
 const box=focus?bbox(all):[0,0,meta.width,meta.height];
 const cx=(box[0]+box[2])/2,cy=(box[1]+box[3])/2,worldH=box[3]-box[1],worldW=box[2]-box[0];
 const yaw=(view.yaw??-51)*Math.PI/180*spread,pitch=(view.pitch??14)*Math.PI/180*spread;
 const co=Math.cos(yaw),si=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 const gap=focus?Math.max(worldH*.17,worldW*.45):worldH*.21;
 let total=0;
 for(const [i,plate] of plates.entries()){
  if(i)total+=(!focus&&plates[i-1].tier!==plate.tier)?1.55:1;
  plate.step=total;
 }
 const focal=Math.max(worldH*5.5,worldW*5,gap*plates.length*3.1);
 const project=(x,y,z)=>{
   const depth=(z*co-(x-cx)*si);
   const k=focal/(focal-z*co*cp);
   return [((x-cx)*co+z*si)*k,((y-cy)*cp+depth*sp)*k];
 };
 for(const p of plates){
   p.z=(p.step-total/2)*gap*spread;
   const b=bbox(p.parts),pad=focus?Math.max(9,worldW*.04):23;
   p.box=[b[0]-pad,b[1]-pad,b[2]+pad,b[3]+pad];
   p.world=rectPts(p.box).map(([x,y])=>project(x,y,p.z));
 }
 const ext=plates.flatMap(p=>p.world);
 const xMin=Math.min(...ext.map(p=>p[0])),xMax=Math.max(...ext.map(p=>p[0])),yMin=Math.min(...ext.map(p=>p[1])),yMax=Math.max(...ext.map(p=>p[1]));
 const padX=compact?13:23,topPadding=24,bottomPadding=mix(14,focus?48:75,spread);
 const targetScale=Math.min((w-padX*2)/Math.max(1,xMax-xMin),(h-topPadding-bottomPadding)/Math.max(1,yMax-yMin))*zoom;
 const blend=focus?1:clamp(spread/.30,0,1),flatScale=Math.min((w-26)/meta.width,(h-28)/meta.height)*zoom;
 const scale=mix(flatScale,targetScale,blend);
 const tx=mix(w/2,w/2-(xMin+xMax)/2*targetScale,blend);
 const ty=mix(h/2,(h+topPadding-bottomPadding)/2-(yMin+yMax)/2*targetScale,blend);
 const screen=(x,y,z)=>{const p=project(x,y,z);return [tx+scale*p[0],ty+scale*p[1]];};
 const dark=document.documentElement.dataset.theme==='cyber';
 const ink=dark?'#d4e8e4':'#28443d',labelBg=dark?'#233b3b':'#f9fbf5';
 if(spread>.1 && view.grid!==false){
   const ground=box[3]+Math.max(12,worldH*.02),u=worldW*.63,far=plates[0].z-gap*.14,near=plates.at(-1).z+gap*.14;
   g.save();g.strokeStyle=dark?'#6c9f925f':'#78978b63';g.lineWidth=.8;g.setLineDash([3,5]);
   for(const m of [-1,-.5,0,.5,1]){g.beginPath();g.moveTo(...screen(cx+u*m,ground,far));g.lineTo(...screen(cx+u*m,ground,near));g.stroke();}
   for(const p of plates){g.beginPath();g.moveTo(...screen(cx-u,ground,p.z));g.lineTo(...screen(cx+u,ground,p.z));g.stroke();}g.restore();
 }
 const marks=[];
 const chosenDetail=view.detail||'face-base';
 for(const p of plates){
   const color=p.color,selected=focus?(p.parts.some(r=>r.id===chosenDetail)):p.group===view.family;
   const corners=rectPts(p.box).map(([x,y])=>screen(x,y,p.z));
   if(spread>.02){
     const thick=Math.max(2,Math.min(7,scale*worldH*.015))*spread;
     const edge=corners.map(([x,y])=>[x-thick*si,y+thick*.56]);
     outline(g,[edge[3],edge[2],corners[2],corners[3]],rgba(color,.22*spread));
     outline(g,[edge[1],edge[2],corners[2],corners[1]],rgba(color,.14*spread));
     outline(g,corners,rgba(color,(selected?.095:.035)*spread),rgba(color,(selected?.75:.34)*spread),selected?1.4:.85);
   }
   const orig=screen(0,0,p.z),u=screen(1,0,p.z),v=screen(0,1,p.z);
   const mat=[u[0]-orig[0],u[1]-orig[1],v[0]-orig[0],v[1]-orig[1],...orig];
   g.save();g.transform(...mat);
   for(const r of p.parts){
     paintRecord(g,r);
     const corners=rectPts(r.rect).map(([x,y])=>screen(x,y,p.z));
     hits.push({...r,mat,b:[Math.min(...corners.map(v=>v[0])),Math.min(...corners.map(v=>v[1])),Math.max(...corners.map(v=>v[0])),Math.max(...corners.map(v=>v[1]))]});
   }
   g.restore();
   if(spread>.45){
     const x=(corners[2][0]+corners[3][0])/2,y=(corners[2][1]+corners[3][1])/2;
     marks.push({name:p.name,id:p.parts[0].id,group:p.group,tier:p.tier,x,y,axis:screen(cx,cy,p.z)[0],selected,color,ink,labelBg,hits});
   }
 }
 if(yaw<=0)marks.reverse();
 leaders(g,marks,w,h,focus);
 if(spread>.45){
  g.save();g.font='600 12px "Microsoft YaHei UI",sans-serif';g.fillStyle=ink;g.textBaseline='top';g.textAlign='left';
  g.fillText(Math.abs(view.yaw??-51)<1?'正面叠放':yaw<0?'前景 → 后景':'后景 → 前景',13,10);g.restore();
 }
 return hits;
}
