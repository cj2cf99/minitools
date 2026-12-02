const base='/preview-data/';
export const defaultLook={handRight:'follow',handLeft:'follow',shoes:'original',hair:'twin',mouth:'auto',top:'#f7ecd7',bottom:'#f0e1c6',baseOnly:false};
// 优先从画面前方读取。没有相交证据的层用装饰、衣服、人物次序打破平局。
export const families={
 ornament:{name:'配饰',tier:'装饰',color:'#a27840'},
 upper:{name:'上衣',tier:'衣服',color:'#4d7897'},lower:{name:'下装',tier:'衣服',color:'#72799a'},shoes:{name:'鞋履',tier:'衣服',color:'#5b8591'},
 front:{name:'前发',tier:'人物',color:'#78689c'},face:{name:'面部五官',tier:'人物',color:'#a8687c'},tips:{name:'手与脚',tier:'人物',color:'#aa7052'},
 body:{name:'身体四肢',tier:'人物',color:'#477b72'},rear:{name:'后发',tier:'人物',color:'#746888'},
};
export const facePlanes={mouth:'嘴',nose:'鼻',brow:'眉毛',lash:'睫毛',iris:'虹膜',white:'眼白',foundation:'脸底与耳'};
export const innerPlanes={face:facePlanes,body:{arms:'双臂',core:'颈、躯干与骨盆',legs:'双腿'},tips:{hands:'双手',feet:'双脚'}};
export function planeFor(id,group){
 if(group==='face')return facePlane(id);
 if(group==='body')return id.includes('arm-')?'arms':/^(thigh|shin)-/.test(id)?'legs':'core';
 if(group==='tips')return id.startsWith('hand-')?'hands':'feet';
 return group;
}
function familyOf(item,parent=item){
 const key=item.display_group;
 if(Object.hasOwn(families,key))return key;
 const family=familyFor(item.appearance_slot||item.body_role||item.id);
 return family==='body'&&item!==parent?familyOf(parent):family;
}
const stacks=new WeakMap(),cache=new WeakMap();
const sceneKey=s=>JSON.stringify([s.look,s.uploads,s.chosen,s.drafts]);
function orderLayers(meta,overlaps=[]){
 const rows=[],refs=new Map(),fronts=new Map();
 for(const part of meta.parts)for(const item of meta.details?.[part.id]||[part]){
  const family=familyOf(item,part),row={id:item.id,parent:part.id,label:item.label,family,tier:families[family].tier};
  rows.push(row);
  for(const id of new Set([part.id,item.id])){
   if(!refs.has(id))refs.set(id,[]);
   refs.get(id).push(row);
  }
  fronts.set(row.id,new Set([...(part.occluded_by||[]),...(item===part?[]:item.occluded_by||[])]));
 }
 for(const [back,front] of overlaps)fronts.get(back)?.add(front);
 const familyOrder=Object.keys(families),byPriority=[...rows].reverse().sort((a,b)=>familyOrder.indexOf(a.family)-familyOrder.indexOf(b.family));
 const before=row=>[...fronts.get(row.id)].flatMap(id=>refs.get(id)||[]).filter(r=>r.id!==row.id);
 const seen=new Set(),sorted=[];
 function place(row){
  if(seen.has(row.id))return;
  seen.add(row.id);for(const front of before(row))place(front);sorted.push(row);
 }
 for(const band of tierRuns(byPriority)){
  // 若一只手遮住某件衣服，先放这只手，再连续放衣服。关节归属相同的另一只手仍可留在人体层。
  for(const row of band.items)for(const front of before(row))if(front.tier!==band.tier)place(front);
  for(const row of band.items)place(row);
 }
 const runs=[];
 for(const row of sorted){
  if(runs.at(-1)?.family!==row.family)runs.push({id:row.family,family:row.family,...families[row.family],parts:[]});
  runs.at(-1).parts.push(row);
 }
 for(const group of runs){
  const same=runs.filter(g=>g.family===group.family);
  if(same.length>1&&group!==same.reduce((largest,g)=>g.parts.length>=largest.parts.length?g:largest)){
   const first=group.parts[0];group.id=group.family+'-'+first.id;
   const handName={'hand-left':'左手','hand-right':'右手'};
   group.name=group.parts.every(r=>handName[r.id])?(group.parts.length===2?'双手':handName[first.id]):first.label||group.name;
  }
  if(group.family==='ornament'&&group.parts.length===1&&group.parts[0].label)group.name=group.parts[0].label;
 }
 return runs;
}
export function visualStack(meta){
 if(!stacks.has(meta))stacks.set(meta,orderLayers(meta));
 return stacks.get(meta);
}
export function currentStack(meta,s){
 const stack=cache.get(meta)?.get(sceneKey(s))?.order||visualStack(meta);
 return s.look?.baseOnly?stack.filter(g=>g.parts.some(p=>p.parent!=='dress')):stack;
}
export function tierRuns(ordered){
 const runs=[];
 for(const item of ordered){
  if(runs.at(-1)?.tier!==item.tier)runs.push({tier:item.tier,items:[]});
  runs.at(-1).items.push(item);
 }
 return runs;
}
export const presetNames={handRight:'右手',handLeft:'左手',shoes:'鞋款',hair:'发型',mouth:'嘴形'};
export const presets={handRight:{follow:'随动作',original:'原手',open:'张手',fist:'握拳'},handLeft:{follow:'随动作',original:'原手',open:'张手',fist:'握拳'},shoes:{original:'原皮鞋',sneaker:'帆布鞋'},hair:{twin:'双马尾',bob:'短波波头'},mouth:{auto:'随表情',closed:'闭口',open:'张口'}};
export const swappableSlot=id=>({'hand-right':'handRight','hand-left':'handLeft','foot-right':'shoes','foot-left':'shoes','hair-front':'hair','hair-back':'hair',mouth:'mouth','ankle-left':'shoes','ankle-right':'shoes','shoe-left':'shoes','shoe-right':'shoes'}[id]);
export function familyFor(id){
 if(id==='hair-back')return 'rear';if(id==='hair-front')return 'front';
 if(id==='neck-bow')return 'ornament';if(id.startsWith('shoe-'))return 'shoes';
 if(id==='bodice'||id==='dress')return 'upper';if(id==='skirt')return 'lower';
 if(/^(hand|foot|ankle)-/.test(id))return 'tips';
 if(id==='head'||id==='face-base'||/^(ear|white|iris|lash|brow)-/.test(id)||id==='nose'||id==='mouth')return 'face';
 return 'body';
}
export const facePlane=id=>id==='head'||id==='face-base'||id.startsWith('ear-')?'foundation':id.split('-')[0];
const images=new Map();
export function imageAt(url){
 if(!images.has(url)){const im=new Image();im.src=url;images.set(url,im.decode().then(()=>im).catch(e=>{images.delete(url);throw e;}));}
 return images.get(url);
}
export const bitmap=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
export function paintRecord(ctx,r,origin=[0,0]){ctx.drawImage(r.im,r.rect[0]-origin[0],r.rect[1]-origin[1],r.rect[2]-r.rect[0],r.rect[3]-r.rect[1]);}
export function bankUrl(s,slot,choice,side='front'){
 const entry=(s.uploads||[]).find(i=>i.id===choice && (i.slot===slot||i.slot?.startsWith('hand')&&slot.startsWith('hand')));
 if(entry){const file=entry.files[side==='back'?1:0];if(file&&/^[0-9a-f-]{36}$/.test(file))return '/preview-swap/'+file+'.png';}
 const file=slot==='hair'&&choice==='bob'?'bob-'+side:slot==='shoes'&&choice==='sneaker'?'sneaker':slot.startsWith('hand')&&['fist','open'].includes(choice)?choice:null;
 return file?'/preview-art/'+file+'.png':null;
}
const shaded=new Map();
async function sport(item,hex){
 if(!/^#[0-9a-f]{6}$/i.test(hex))hex='#f7ecd7';
 const key=item.id+hex;if(shaded.has(key))return shaded.get(key);
 const im=await imageAt(base+'detail/tone-'+item.id+'.png'),c=bitmap(im.width,im.height),g=c.getContext('2d');
 g.drawImage(im,0,0);const data=g.getImageData(0,0,c.width,c.height),p=data.data;
 const color=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
 for(let i=0;i<p.length;i+=4){if(!p[i+3])continue;const tone=p[i]/237;for(let k=0;k<3;k++)p[i+k]=Math.min(255,Math.round(color[k]*tone));}
 g.putImageData(data,0,0);if(shaded.size>40)shaded.clear();shaded.set(key,c);return c;
}
const union=(a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
export function revisionFor(state,id){return state.drafts?.[id]?.[state.chosen?.[id]||0]||{dx:0,dy:0};}
export async function partImage(item,revision,mode='complete'){
 const layer=name=>imageAt(base+'pieces/'+item.id+'/'+name+'.png');
 if(mode==='visible'||(!revision.dx&&!revision.dy)||!item.inferred)return layer(mode);
 const [seen,extra]=await Promise.all([layer('visible'),layer('inferred')]);
 const c=bitmap(seen.width,seen.height),g=c.getContext('2d');g.drawImage(extra,revision.dx,revision.dy);
 g.globalCompositeOperation='destination-out';g.drawImage(seen,0,0);
 if(mode!=='inferred'){g.globalCompositeOperation='source-over';g.drawImage(seen,0,0);}return c;
}
function shiftDetail(r,parent,seen,rev){
 if(!rev.dx&&!rev.dy)return r;
 const delta=[rev.dx,rev.dy],box=r.rect,rect=union(box,box.map((v,i)=>v+delta[i%2]));
 const piece=bitmap(box[2]-box[0],box[3]-box[1]),pg=piece.getContext('2d');
 const mask=(op)=>{pg.globalCompositeOperation=op;pg.drawImage(seen,parent.crop[0]-box[0],parent.crop[1]-box[1]);};
 const c=bitmap(rect[2]-rect[0],rect[3]-rect[1]),g=c.getContext('2d'),x=box[0]-rect[0],y=box[1]-rect[1];
 pg.drawImage(r.im,0,0);mask('destination-out');g.drawImage(piece,x+rev.dx,y+rev.dy);
 g.globalCompositeOperation='destination-out';g.drawImage(seen,parent.crop[0]-rect[0],parent.crop[1]-rect[1]);
 pg.clearRect(0,0,piece.width,piece.height);pg.globalCompositeOperation='source-over';pg.drawImage(r.im,0,0);mask('destination-in');
 g.globalCompositeOperation='source-over';g.drawImage(piece,x,y);return {...r,im:c,rect};
}
export async function handRecord(original,s,choice){
 const right=original.id.endsWith('right'),slot=right?'handRight':'handLeft',url=bankUrl(s,slot,choice);
 if(!url)return original;
 const src=await imageAt(url),box=right?[249,743,403,930]:[682,743,836,930];
 const c=bitmap(box[2]-box[0],box[3]-box[1]),g=c.getContext('2d');
 g.save();g.beginPath();g.rect(0,0,c.width,802-box[1]);g.clip();paintRecord(g,original,box);g.restore();
 const width=choice==='fist'?71:87,height=choice==='fist'?78:108;
 g.translate((right?325:757)-box[0],795-box[1]);g.scale(right?1:-1,1);g.rotate(.24);
 g.drawImage(src,-width*.49,-3,width,height);
 return {...original,rect:box,im:c,changed:true};
}
function crosses(a,b){
 const l=Math.floor(Math.max(a.rect[0],b.rect[0])),t=Math.floor(Math.max(a.rect[1],b.rect[1]));
 const r=Math.ceil(Math.min(a.rect[2],b.rect[2])),bottom=Math.ceil(Math.min(a.rect[3],b.rect[3]));
 if(r<=l||bottom<=t)return false;
 const g=bitmap(r-l,bottom-t).getContext('2d',{willReadFrequently:true});
 paintRecord(g,a,[l,t]);g.globalCompositeOperation='destination-in';paintRecord(g,b,[l,t]);
 const pixels=g.getImageData(0,0,r-l,bottom-t).data;
 for(let i=3;i<pixels.length;i+=4)if(pixels[i])return true;
 return false;
}
export function sceneFor(meta,s){
 const key=sceneKey(s);
 let entries=cache.get(meta);if(!entries){entries=new Map();cache.set(meta,entries);}
 if(!entries.has(key)){
  if(entries.size>=4)entries.delete(entries.keys().next().value);
  const entry={order:visualStack(meta)};
  entry.promise=buildScene(meta,s,entry).catch(e=>{if(entries.get(key)===entry)entries.delete(key);throw e;});
  entries.set(key,entry);
 }
 return entries.get(key).promise;
}
async function buildScene(meta,s,entry){
 const look={...defaultLook,...s.look};
 const groups=await Promise.all(meta.parts.map(async p=>{
  const id=p.id,rev=revisionFor(s,id);
  const altShoe=id.startsWith('foot-')?bankUrl(s,'shoes',look.shoes):null;
  if(meta.details?.[id]&&!altShoe){
   const seen=id==='head'&&(rev.dx||rev.dy)?await imageAt(base+'pieces/head/visible.png'):null;
   return Promise.all(meta.details[id].map(async child=>{
    let im=await imageAt(base+'detail/'+child.id+'.png'),rect=child.rect;
    if(child.id==='mouth'&&look.mouth==='open'){im=await imageAt('/preview-rig/images/mouth_o.png');const x=(rect[0]+rect[2])/2,y=(rect[1]+rect[3])/2;rect=[x-15,y-16,x+15,y+16];}
    const r={id:child.id,parent:id,group:familyOf(child,p),label:child.label,im,rect,changed:!!(rev.dx||rev.dy||child.id==='mouth'&&look.mouth==='open')};
    return seen?shiftDetail(r,p,seen,rev):r;
   }));
  }
  let r={id,parent:id,group:familyOf(p),label:null,rect:p.crop,im:await partImage(p,rev),changed:!!(rev.dx||rev.dy)};
  const garment=meta.wear?.[id];
  if(garment){
   const tone=await sport(p,look[garment.piece]),baseRect=garment.rect;
   let worn={...r,rect:baseRect,im:tone};
   if(id.startsWith('upperarm-')){
    const rect=union(baseRect,p.crop),c=bitmap(rect[2]-rect[0],rect[3]-rect[1]),g=c.getContext('2d');
    g.save();g.beginPath();g.rect(0,587-rect[1],c.width,c.height);g.clip();paintRecord(g,r,rect);g.restore();paintRecord(g,worn,rect);
    worn={...r,im:c,rect};
   }
   if((rev.dx||rev.dy)&&p.inferred){
    const seen=await imageAt(base+'pieces/'+id+'/visible.png');worn=shiftDetail(worn,p,seen,rev);
   }
   r=worn;
   if(/^(thigh|shin)-/.test(id)||id.startsWith('upperarm-')){
    const seen=await imageAt(base+'pieces/'+id+'/visible.png'),rect=union(r.rect,p.crop),c=bitmap(rect[2]-rect[0],rect[3]-rect[1]),g=c.getContext('2d');
    paintRecord(g,r,rect);paintRecord(g,{rect:p.crop,im:seen},rect);r.withOuter={...r,rect,im:c};
   }
  }
  if(id.startsWith('hand-'))r=await handRecord(r,s,look[swappableSlot(id)]);
  if(altShoe){
   const src=await imageAt(altShoe),right=id.endsWith('right'),x=right?469:614;
   const rect=[x-49,1316,x+49,1432],c=bitmap(98,116),g=c.getContext('2d');
   if(!right){g.translate(98,0);g.scale(-1,1);}g.drawImage(src,1,0,96,116);
   const child=meta.details?.[id]?.find(part=>part.id.startsWith('shoe-'));
   r={...r,id:child?.id||id,group:child?'shoes':r.group,im:c,rect,changed:true};
  }
  if(id==='hair-front'||id==='hair-back'){
   const side=id==='hair-front'?'front':'back',url=bankUrl(s,'hair',look.hair,side);
   if(url)r={...r,im:await imageAt(url),changed:true,rect:side==='front'?[364,7,718,394]:[353,12,729,408]};
  }
  return [r];
 }));
 const all=groups.flat(),overlaps=[];
 if(all.some(r=>r.changed)){
  // 换图可能刚好越过衣缘。只检查本套材质有变化且确有交叠的像素，按原模型的绘制顺序记录遮挡。
  const active=all.filter(r=>!look.baseOnly||r.parent!=='dress');
  for(const [index,front] of active.entries())for(const back of active.slice(0,index)){
   if((front.changed||back.changed)&&front.group!==back.group&&crosses(front,back))overlaps.push([back.id,front.id]);
  }
  if(overlaps.length)entry.order=orderLayers(meta,overlaps);
 }
 const byId=new Map(all.map(r=>[r.id,r])),ordered=[];
 for(const group of [...entry.order].reverse())for(const row of [...group.parts].reverse()){
  const r=byId.get(row.id);if(!r)continue;
  if(r.withOuter)r.withOuter.group=group.id;
  ordered.push(r.group===group.id?r:{...r,group:group.id});
 }
 return ordered;
}
export function displayed(records,s,hidden=s.hidden||[],withOuter=true){
 const dismissed=new Set(hidden);
 return records.filter(r=>!(s.look?.baseOnly&&r.parent==='dress')&&!dismissed.has(r.id)&&!dismissed.has(r.parent)
   &&!(/^white-|^iris-|^lash-/.test(r.id)&&dismissed.has('eye-'+r.id.split('-')[1]))).map(r=>withOuter&&!s.look?.baseOnly&&!dismissed.has('dress')&&!dismissed.has(r.id.startsWith('upperarm')?'bodice':'skirt')&&r.withOuter?r.withOuter:r);
}
export function assembled(records,width,height){
 const c=bitmap(width,height),g=c.getContext('2d');for(const r of records)paintRecord(g,r);return c;
}
