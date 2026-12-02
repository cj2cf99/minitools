import {defaultLook,sceneFor,displayed,bitmap,partImage,revisionFor,handRecord,paintRecord} from './appearance.js';

function atlas(meta,rect,records){
 const c=bitmap(rect.w,rect.h),g=c.getContext('2d'),side=Math.max(meta.width,meta.height),k=1024/side;
 g.setTransform(k,0,0,k,(side-meta.width)*k/2-rect.x,(side-meta.height)*k/2-rect.y);
 for(const record of records)paintRecord(g,record);
 return c;
}
// 原模型的裙摆覆盖髋至大腿中段。把腿网格向髋部补一行，取首行原有的大腿骨权重。
function extendLeg(mesh,box){
 const pad=144,oldHeight=box.h,count=mesh.uvs.length/2;
 let cols=0;while(cols<count&&mesh.uvs[cols*2+1]===0)cols++;
 const step=mesh.uvs[cols*2+1]*oldHeight;
 const top=mesh.vertices.slice(0,cols*10);
 for(let i=1;i<mesh.uvs.length;i+=2)mesh.uvs[i]=(pad+oldHeight*mesh.uvs[i])/(pad+oldHeight);
 for(let c=0;c<cols;c++){
  const a=c*5,b=(cols+c)*5;
  if(top[a]!==1||top[b]!==1||top[a+1]!==top[b+1])throw Error('大腿材质的绑定行与原模型不匹配');
  mesh.vertices.push(1,top[a+1],top[a+2]+(top[a+2]-top[b+2])*pad/step,top[a+3]+(top[a+3]-top[b+3])*pad/step,1);
  mesh.uvs.push(mesh.uvs[c*2],0);
  if(c+1<cols)mesh.triangles.push(count+c,c,count+c+1,count+c+1,c,c+1);
 }
 mesh.height*=1+pad/oldHeight;box.y-=pad;box.h+=pad;
}
function resizeRegion(att,from,to){
 const sx=att.width/from.w,sy=att.height/from.h,rot=(att.rotation||0)*Math.PI/180;
 const dx=(to.x+to.w/2-from.x-from.w/2)*sx,dy=-(to.y+to.h/2-from.y-from.h/2)*sy;
 att.x=(att.x||0)+dx*Math.cos(rot)-dy*Math.sin(rot);att.y=(att.y||0)+dx*Math.sin(rot)+dy*Math.cos(rot);
 att.width=to.w*sx;att.height=to.h*sy;Object.assign(from,to);
}
// 原裙装骨架从裙摆露出的第一个像素附近起算大腿。上移髋轴，同时对消静止姿势的位移。
function raiseHipPivot(json,mesh,side,lift){
 const index=json.bones.findIndex(b=>b.name==='thigh_'+side),bone=json.bones[index];
 const angle=bone.rotation*Math.PI/180,dx=lift*Math.cos(angle),dy=-lift*Math.sin(angle);
 bone.x=(bone.x||0)+lift;bone.length-=dx;
 for(const child of json.bones.filter(b=>b.parent===bone.name)){
  child.x=(child.x||0)-dx;child.y=(child.y||0)-dy;
 }
 for(let i=0;i<mesh.vertices.length;){
  const count=mesh.vertices[i++];
  for(let j=0;j<count;j++,i+=4)if(mesh.vertices[i]===index){mesh.vertices[i+1]-=dx;mesh.vertices[i+2]-=dy;}
 }
}
export function fitWardrobeRig(json,manifest){
 const slots=json.skins[0].attachments,boxes=Object.fromEntries(manifest.parts.map(p=>[p.name,p]));
 for(const side of ['r','l']){
  const leg='leg_'+side,hand='hand_'+side;
  const mesh=slots[leg][leg],lift=120*mesh.height/boxes[leg].h;
  extendLeg(mesh,boxes[leg]);raiseHipPivot(json,mesh,side,lift);
  resizeRegion(slots[hand][hand],boxes[hand],{x:side==='r'?301:607,y:524,w:118,h:135});
 }
}

// 生成本套材质的纹理；播放只读预先上传的纹理，不逐帧处理位图。
export async function rigMaterials(meta,s,images,manifest){
 const records=displayed(await sceneFor(meta,s),s,[]),look={...defaultLook,...s.look},boxes=Object.fromEntries(manifest.parts.map(r=>[r.name,r]));
 const replacements=new Map(),hands={};
 const render=(name,ids)=>atlas(meta,boxes[name],ids.map(id=>records.find(r=>r.id===id)).filter(Boolean));
 for(const [side,short] of [['left','l'],['right','r']]){
  const name='leg_'+short;
  replacements.set(name,render(name,['thigh-'+side,'shin-'+side,'foot-'+side,'ankle-'+side,'shoe-'+side]));
  if(look.baseOnly)replacements.set('upperarm_'+short,render('upperarm_'+short,['upperarm-'+side,'forearm-'+side]));
  const slot=short==='r'?'handRight':'handLeft',key='hand_'+short;
  const p=meta.parts.find(r=>r.id==='hand-'+side);
  const raw={id:p.id,rect:p.crop,im:await partImage(p,revisionFor(s,p.id))};
  const choices=new Set(['original','open','fist',look[slot],...(s.uploads||[]).filter(u=>u.slot?.startsWith('hand')).map(u=>u.id)]);
  hands[key]={};
  for(const v of choices){
    if(v==='follow')continue;
    const hand=await handRecord(raw,s,v),name=v==='original'?key:key+'@'+v;
    hands[key][v]=name;replacements.set(name,atlas(meta,boxes[key],[hand]));
  }
 }
 if(look.baseOnly)replacements.set('torso',render('torso',['neck','torso','pelvis']));
 if(look.hair!=='twin'){
  replacements.set('hair_back',render('hair_back',['hair-back']));
  const r=records.find(r=>r.id==='hair-front'),slot=images.get('hair_front'),c=bitmap(slot.width,slot.height);
  c.getContext('2d').drawImage(r.im,0,0,c.width,c.height);replacements.set('hair_front',c);
 }
 return {replacements,hands,look};
}
export function resolveHand(look,side,frame,track,time,edits){
 const slot=side==='r'?'handRight':'handLeft';
 const cue=edits.filter(e=>e.channel==='hand'&&(e.side||'r')===side&&time>=e.start&&time<=e.end&&e.handPose&&e.handPose!=='follow').at(-1);
 if(cue)return cue.handPose;
 const chosen=look[slot]||'follow';if(chosen!=='follow')return chosen;
 if(!frame||!track)return 'original';
 // 相邻采样取中值，跳转和顺播得到一致手势，单帧遮挡不会触发换图。
 const i=Math.max(0,Math.min(track.frames.length-1,Math.round(time*track.fps)));
 const samples=track.frames.slice(Math.max(0,i-2),i+3).map(f=>f.h?.[side]).filter(Number.isFinite).sort((a,b)=>a-b);
 if(!samples.length)return 'original';const openness=samples[Math.floor(samples.length/2)];
 return openness<.63?'fist':openness>.91?'open':'original';
}
