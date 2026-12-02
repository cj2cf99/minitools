import {imageAt,partImage,revisionFor,sceneFor,displayed,assembled} from './appearance.js';
import {projectScene} from './planes.js';
export {revisionFor} from './appearance.js';
export const categories={core:'头与躯干',arms:'双臂与手',legs:'双腿与脚',outer:'头发与衣服'};
export const partsInfo={
 head:{label:'头部',group:'core',detail:'脸与耳',front:'前发',color:'#087e73'},
 neck:{label:'颈部',group:'core',detail:'头与胸廓的连接',front:'下颌、衣领',color:'#4e887d'},
 torso:{label:'躯干',group:'core',detail:'胸腹与腰部',front:'连衣裙',color:'#ae677e'},
 pelvis:{label:'骨盆',group:'core',detail:'腰髋与大腿接点',front:'裙摆',color:'#a26886'},
 'hair-front':{label:'前发',group:'outer',detail:'头顶与刘海',front:'完整可见',color:'#8966a1'},
 'hair-back':{label:'后发',group:'outer',detail:'双马尾与后发',front:'身体、前发',color:'#795f9b'},
 dress:{label:'连衣裙',group:'outer',detail:'袖口、衣身与裙摆',front:'完整可见',color:'#4b789d'},
};
for(const [side,cn] of [['right','右'],['left','左']]){
 for(const [id,name,group,detail,front] of [
  ['upperarm','上臂','arms','肩至肘','袖口'],['forearm','前臂','arms','肘至腕','完整可见'],
  ['hand','手','arms','手腕至指尖',side==='right'?'试样挡板':'完整可见'],
  ['thigh','大腿','legs','髋至膝','裙摆'],['shin','小腿','legs','膝至踝','完整可见'],['foot','脚','legs','脚踝至鞋尖','完整可见']]){
    partsInfo[id+'-'+side]={label:cn+name,group,detail:cn+detail,front,color:group==='arms'?(side==='right'?'#a9683e':'#b2764f'):(side==='right'?'#507a91':'#687f9c')};
 }
}
const paints=new WeakMap();
export async function paintStage(canvas,meta,state,view){
  const seq=(paints.get(canvas)||0)+1;paints.set(canvas,seq);
  const item=meta.parts.find(p=>p.id===state.part);
  const stage=state.stage,mode=view.mode, zoom=view.zoom;
  let im,bounds,areas=[],records;
  if(stage===0&&mode!=='source'||stage===2&&mode!=='source'||stage===1&&mode==='overlay'){
    const all=await sceneFor(meta,state);
    records=displayed(all,state,stage===1?[]:state.hidden,mode!=='exploded'||!view.spread);
    if(mode!=='exploded'||((view.spread??1)===0&&!view.focus))im=assembled(records,meta.width,meta.height);
    bounds=[0,0,meta.width,meta.height];
  }else if(stage===1&&mode!=='overlay'){
    im=await partImage(item,revisionFor(state,item.id),mode);
    const [x,y]=item.crop;bounds=item.bounds.map((v,i)=>v-(i%2?y:x));
  }else{im=await imageAt('/preview-media/source.png');bounds=[0,0,meta.width,meta.height];}
  if(paints.get(canvas)!==seq || !canvas.isConnected)return null;
  const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return null;
  const dpr=Math.min(devicePixelRatio||1,1.8),width=canvas.clientWidth,height=canvas.clientHeight;
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  const g=canvas.getContext('2d',{willReadFrequently:true});g.setTransform(dpr,0,0,dpr,0,0);
  if(!im&&mode==='exploded')return projectScene(g,width,height,meta,records,state,view);
  const whole=stage!==1 || mode==='overlay';
  const scale=(whole?Math.min((width-26)/(bounds[2]-bounds[0]),(height-28)/(bounds[3]-bounds[1])):
    Math.min((width-75)/(bounds[2]-bounds[0]),(height-84)/(bounds[3]-bounds[1]),2.2))*zoom;
  const x=width/2-(bounds[0]+bounds[2])/2*scale,y=height/2-(bounds[1]+bounds[3])/2*scale;
  g.drawImage(im,x,y,im.width*scale,im.height*scale);
  if(mode==='exploded'){
    const mat=[scale,0,0,scale,x,y];
    return records.map(r=>({...r,mat,b:r.rect.map((v,i)=>v*scale+(i%2?y:x))}));
  }
  if(stage===0 && mode==='groups'){
    areas=meta.parts.map(p=>({id:p.id,b:p.bounds.map((v,i)=>v*scale+(i%2?y:x))}));
    const active=areas.find(a=>a.id===item.id);
    const [l,t,r,b]=active.b;const tone=partsInfo[item.id].color;
    g.strokeStyle=tone;g.lineWidth=1;g.setLineDash([4,4]);g.strokeRect(l,t,r-l,b-t);g.setLineDash([]);
    const mark=7;g.lineWidth=2.3;
    for(const [cx,cy,sx,sy] of [[l,t,1,1],[r,t,-1,1],[l,b,1,-1],[r,b,-1,-1]]){
      g.beginPath();g.moveTo(cx+sx*mark,cy);g.lineTo(cx,cy);g.lineTo(cx,cy+sy*mark);g.stroke();
    }
    g.font='bold 12px "Microsoft YaHei", sans-serif';
    const title=partsInfo[item.id].label,tw=g.measureText(title).width+17;
    const rightSpace=width-r>tw+32;
    const ax=rightSpace?r:l,tagX=rightSpace?Math.min(width-tw-8,r+21):Math.max(6,l-tw-21);
    const tagY=Math.max(30,Math.min(height-15,t+(b-t)*.42));
    g.lineWidth=1;g.beginPath();g.moveTo(ax,tagY);g.lineTo(rightSpace?tagX:tagX+tw,tagY);g.stroke();
    g.fillStyle=tone;g.beginPath();g.roundRect(tagX,tagY-10,tw,21,5);g.fill();
    g.fillStyle='white';g.fillText(title,tagX+8,tagY+4);
  }
  return areas;
}
