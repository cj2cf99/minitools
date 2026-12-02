import {families,facePlanes,facePlane,paintRecord} from './appearance.js';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const mainOrder=['rear','body','lower','upper','tips','face','front'];
const bodyPlanes={core:'颈、躯干与骨盆',arms:'双臂',legs:'双腿'};
const tipPlanes={hands:'双手',feet:'双脚'};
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
function grouped(records,view){
 const selected=view.family||'face';
 const filtered=view.focus?records.filter(r=>r.group===selected):records;
 const names=!view.focus?Object.fromEntries(mainOrder.map(k=>[k,families[k].name])):selected==='face'?facePlanes:selected==='body'?bodyPlanes:selected==='tips'?tipPlanes:{[selected]:families[selected].name};
 const key=r=>!view.focus?r.group:selected==='face'?facePlane(r.id):selected==='body'?(/arm-/.test(r.id)?'arms':/^(thigh|shin)-/.test(r.id)?'legs':'core'):selected==='tips'?(r.id.startsWith('hand')?'hands':'feet'):selected;
 return Object.entries(names).map(([id,name])=>{const parts=filtered.filter(r=>key(r)===id);return {id,name,parts,group:view.focus?selected:id};}).filter(p=>p.parts.length);
}
function outline(g,pts,fill,stroke,weight=1){
 g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();
 if(fill){g.fillStyle=fill;g.fill();}if(stroke){g.strokeStyle=stroke;g.lineWidth=weight;g.stroke();}
}
const rectPts=b=>[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]];
function leaders(g,marks,w,h,compact){
 // 用两行排布近似重合的标注，引线仍然连接各自所在平面。
 const rows=[[],[]],valid=compact?marks.filter(m=>m.selected):marks;
 for(const m of [...valid].sort((a,b)=>a.x-b.x)){
  const font=compact?11:12;g.font='600 '+font+'px "Microsoft YaHei UI",sans-serif';
  const size=g.measureText(m.name).width+18,selected=m.selected;
  let row=rows[0].length&&m.x-size/2<rows[0].at(-1).right+5?1:0;
  let left=clamp(m.x-size/2,6,w-size-6);if(rows[row].length)left=Math.max(left,rows[row].at(-1).right+4);left=Math.min(left,w-size-5);
  const y=h-13-row*23;rows[row].push({right:left+size});
  g.strokeStyle=rgba(m.color,selected?.9:.52);g.lineWidth=selected?1.5:1;g.beginPath();g.moveTo(m.x,m.y);g.lineTo(m.x,Math.max(m.y+3,y-18));g.lineTo(left+size/2,y-13);g.stroke();
  g.beginPath();g.arc(m.x,m.y,selected?2.8:2,0,Math.PI*2);g.fillStyle=m.color;g.fill();
  g.beginPath();g.roundRect(left,y-11,size,20,5);g.fillStyle=selected?m.color:m.labelBg;g.fill();g.strokeStyle=rgba(m.color,.5);g.lineWidth=.7;g.stroke();
  g.fillStyle=selected?'#fff':m.ink;g.textAlign='center';g.textBaseline='middle';g.fillText(m.name,left+size/2,y-.4);
  m.hits.push({id:m.id,group:m.group,labelHit:true,b:[left,y-11,left+size,y+9]});
 }
}

export function projectScene(g,w,h,meta,records,state,view){
 const plates=grouped(records,view),hits=[],spread=clamp(view.spread??1,0,1);
 if(!plates.length)return hits;
 const focus=!!view.focus,compact=w<500,zoom=view.zoom||1,all=plates.flatMap(p=>p.parts);
 let box=focus?bbox(all):[230,6,848,1440];
 const cx=(box[0]+box[2])/2,cy=(box[1]+box[3])/2,worldH=box[3]-box[1],worldW=box[2]-box[0];
 const yaw=(view.yaw??51)*Math.PI/180*spread,pitch=(view.pitch??14)*Math.PI/180*spread;
 const co=Math.cos(yaw),si=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 const gap=focus?Math.max(worldH*.17,worldW*.45):400;
 const focal=Math.max(worldH*5.5,worldW*5,gap*plates.length*3.1);
 const project=(x,y,z)=>{
   const depth=(z*co-(x-cx)*si);
   const k=focal/(focal-z*co*cp);
   return [((x-cx)*co+z*si)*k,((y-cy)*cp+depth*sp)*k];
 };
 for(const [i,p] of plates.entries()){
   p.z=(i-(plates.length-1)/2)*gap*spread;
   const b=bbox(p.parts),pad=focus?Math.max(9,worldW*.04):23;
   p.box=[b[0]-pad,b[1]-pad,b[2]+pad,b[3]+pad];
   p.world=rectPts(p.box).map(([x,y])=>project(x,y,p.z));
 }
 const ext=plates.flatMap(p=>p.world);
 const xMin=Math.min(...ext.map(p=>p[0])),xMax=Math.max(...ext.map(p=>p[0])),yMin=Math.min(...ext.map(p=>p[1])),yMax=Math.max(...ext.map(p=>p[1]));
 const padX=compact?15:27,topPadding=focus?19:24,bottomPadding=mix(18,compact?37:58,spread);
 const scale=Math.min((w-padX*2)/Math.max(1,xMax-xMin),(h-topPadding-bottomPadding)/Math.max(1,yMax-yMin))*zoom;
 const tx=w/2-(xMin+xMax)/2*scale,ty=(h+topPadding-bottomPadding)/2-(yMin+yMax)/2*scale;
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
   const color=families[p.group].color,selected=focus?(p.parts.some(r=>r.id===chosenDetail)):p.group===view.family;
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
     marks.push({name:p.name,id:p.parts[0].id,group:p.group,x,y:Math.min(y,h-62),selected,color,ink,labelBg,hits});
   }
 }
 leaders(g,marks,w,h,compact);
 return hits;
}
