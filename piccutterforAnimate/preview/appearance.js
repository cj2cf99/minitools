const base='/preview-data/';
export const defaultLook={handRight:'follow',handLeft:'follow',shoes:'original',hair:'twin',mouth:'auto',top:'#f7ecd7',bottom:'#f0e1c6',baseOnly:false};
export const families={
 rear:{name:'后发',color:'#73618d'},body:{name:'身体四肢',color:'#477b72'},upper:{name:'上衣',color:'#507c9b'},
 lower:{name:'下装',color:'#867191'},tips:{name:'手与脚',color:'#a76b47'},face:{name:'面部五官',color:'#ad6877'},front:{name:'前发',color:'#706a9b'},
};
export const facePlanes={foundation:'脸底与耳',white:'眼白',iris:'虹膜',lash:'睫毛',brow:'眉毛',nose:'鼻',mouth:'嘴'};
export const presetNames={handRight:'右手',handLeft:'左手',shoes:'鞋款',hair:'发型',mouth:'嘴形'};
export const presets={handRight:{follow:'随动作',original:'原手',open:'张手',fist:'握拳'},handLeft:{follow:'随动作',original:'原手',open:'张手',fist:'握拳'},shoes:{original:'原皮鞋',sneaker:'帆布鞋'},hair:{twin:'双马尾',bob:'短波波头'},mouth:{auto:'随表情',closed:'闭口',open:'张口'}};
export const swappableSlot=id=>({'hand-right':'handRight','hand-left':'handLeft','foot-right':'shoes','foot-left':'shoes','hair-front':'hair','hair-back':'hair',mouth:'mouth'}[id]);
export function familyFor(id){
 if(id==='hair-back')return 'rear';if(id==='hair-front')return 'front';
 if(id==='bodice')return 'upper';if(id==='skirt')return 'lower';
 if(/^(hand|foot)-/.test(id))return 'tips';
 if(id==='head'||id==='face-base'||/^(ear|white|iris|lash|brow)-/.test(id)||id==='nose'||id==='mouth')return 'face';
 return 'body';
}
export const facePlane=id=>id==='face-base'||id.startsWith('ear-')?'foundation':id.split('-')[0];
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
 return {...original,rect:box,im:c};
}
const cache=new WeakMap();
export function sceneFor(meta,s){
 const key=JSON.stringify([s.look,s.uploads,s.chosen,s.drafts]);
 let entries=cache.get(meta);if(!entries){entries=new Map();cache.set(meta,entries);}
 if(!entries.has(key)){if(entries.size>=4)entries.delete(entries.keys().next().value);
  entries.set(key,buildScene(meta,s).catch(e=>{entries.delete(key);throw e;}));}
 return entries.get(key);
}
async function buildScene(meta,s){
 const look={...defaultLook,...s.look};
 const groups=await Promise.all(meta.parts.map(async p=>{
  const id=p.id,rev=revisionFor(s,id);
  if(meta.details?.[id]){
   const seen=id==='head'&&(rev.dx||rev.dy)?await imageAt(base+'pieces/head/visible.png'):null;
   return Promise.all(meta.details[id].map(async child=>{
    let im=await imageAt(base+'detail/'+child.id+'.png'),rect=child.rect;
    if(child.id==='mouth'&&look.mouth==='open'){im=await imageAt('/preview-rig/images/mouth_o.png');const x=(rect[0]+rect[2])/2,y=(rect[1]+rect[3])/2;rect=[x-15,y-16,x+15,y+16];}
    const r={id:child.id,parent:id,group:familyFor(child.id),label:child.label,im,rect};
    return seen?shiftDetail(r,p,seen,rev):r;
   }));
  }
  let r={id,parent:id,group:familyFor(id),label:null,rect:p.crop,im:await partImage(p,rev)};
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
  if(id.startsWith('foot-')){
   const url=bankUrl(s,'shoes',look.shoes);if(url){
    const src=await imageAt(url),right=id.endsWith('right'),x=right?469:614;
    const rect=[x-49,1316,x+49,1432],c=bitmap(98,116),g=c.getContext('2d');
    if(!right){g.translate(98,0);g.scale(-1,1);}g.drawImage(src,1,0,96,116);r={...r,im:c,rect};
   }
  }
  if(id==='hair-front'||id==='hair-back'){
   const side=id==='hair-front'?'front':'back',url=bankUrl(s,'hair',look.hair,side);
   if(url)r={...r,im:await imageAt(url),rect:side==='front'?[364,7,718,394]:[353,12,729,408]};
  }
  return [r];
 }));
 return groups.flat();
}
export function displayed(records,s,hidden=s.hidden||[],withOuter=true){
 const dismissed=new Set(hidden);
 return records.filter(r=>!(s.look?.baseOnly&&r.parent==='dress')&&!dismissed.has(r.id)&&!dismissed.has(r.parent)
   &&!(/^white-|^iris-|^lash-/.test(r.id)&&dismissed.has('eye-'+r.id.split('-')[1]))).map(r=>withOuter&&!s.look?.baseOnly&&!dismissed.has('dress')&&!dismissed.has(r.id.startsWith('upperarm')?'bodice':'skirt')&&r.withOuter?r.withOuter:r);
}
export function assembled(records,width,height){
 const c=bitmap(width,height),g=c.getContext('2d');for(const r of records)paintRecord(g,r);return c;
}
