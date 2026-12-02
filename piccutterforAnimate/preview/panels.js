import {categories,partsInfo,revisionFor} from './stage.js';

const paths={
 stack:'<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
 group:'<path d="M3 9V4h5m8 0h5v5M3 15v5h5m13-5v5h-5"/><rect x="7.5" y="8" width="9" height="8" rx="1.3"/>',
 brush:'<path d="m11 13 8-9c1.5-1.5 3 .1 1.6 1.7l-7.9 9M10.6 14c-4-1-5 2-5 4-1 .5-2 .8-3 1 4 2 10 1 10-3z"/>',
 layers:'<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
 bone:'<circle cx="6" cy="17" r="3"/><circle cx="16" cy="5" r="2.5"/><circle cx="20" cy="17" r="2"/><path d="m8 15 6.2-8m2.8.3 2.4 7.6"/>',
 wave:'<path d="M2 12h3l2-6 4 13 3-15 3 11 2-3h3"/>',
 library:'<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M5 3h14m-9 7 5 3-5 3z"/>',
 eye:'<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
 off:'<path d="m3 3 18 18M10 6c6-1 11 6 11 6l-3 3M3 9l-1 3s4 6 10 6c1.5 0 3-.4 4.2-1"/>',
 arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',back:'<path d="m14 6-6 6 6 6"/>',chev:'<path d="m9 6 6 6-6 6"/>',
 grid:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18m6-18v18M3 9h18M3 15h18"/>',
 frame:'<path d="M3 9V4h5m8 0h5v5M3 15v5h5m13-5v5h-5"/>',
 minus:'<path d="M5 12h14"/>',plus:'<path d="M5 12h14M12 5v14"/>',check:'<path d="m4 12 5 5 11-11"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
 sliders:'<path d="M3 6h8m4 0h6M3 12h3m4 0h11M3 18h12m4 0h2"/><circle cx="13" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
 refresh:'<path d="M20 10a8 8 0 1 0-1 7m1-13v6h-6"/>',folder:'<path d="M3 7V5h6l2 2h10v13H3z"/>',
 play:'<path d="m8 5 11 7-11 7z"/>',pause:'<path d="M8 5v14m8-14v14"/>',prev:'<path d="M5 5v14m13-14L8 12l10 7z"/>',
 next:'<path d="M19 5v14M6 5l10 7-10 7z"/>',loop:'<path d="M3 11V7h14l-3-3m7 9v4H7l3 3"/>',
 photo:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m4 18 5-5 3 2 4-6 5 7"/>',
 clip:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 9 5 3-5 3z"/>',close:'<path d="m5 5 14 14M19 5 5 19"/>',
 save:'<path d="M4 3h13l3 3v15H4zM8 3v6h8V3m-8 17v-7h8v7"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
 split:'<path d="M12 3v18M4 5h5v14H4zM15 5h5v14h-5z"/>',select:'<path d="m4 3 5 16 3-6 6-3z"/>',
};
export const ico=(id)=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+(paths[id]||paths.layers)+'</svg>';
export const esc=value=>String(value??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
export const stages=[
 ['素材分组','group','确认角色的大部件和遮挡关系。','确认分组'],
 ['遮挡补全','brush','比较可见区域和补绘稿，采用满意的结果。','采用补绘稿'],
 ['图层重构','layers','开关图层，检查拼回后的轮廓与遮挡。','确认分层'],
 ['关节绑定','bone','点选关节试摆，检查转轴和图层跟随。','确认绑定'],
 ['动作调优','wave','对照参考视频，微调指定时间段的动作。','采用动作'],
 ['动作入库','library','保存当前动作，之后可回放和继续修改。','保存入库'],
];
export const labels={chest:'上身',head:'头部',hip:'骨盆',foot_r:'右踝',foot_l:'左踝',upperarm_r:'右肩',forearm_r:'右肘',hand_r:'右腕',upperarm_l:'左肩',forearm_l:'左肘',hand_l:'左腕',thigh_r:'右髋',shin_r:'右膝',thigh_l:'左髋',shin_l:'左膝'};
export const order=Object.keys(partsInfo);
export const clock=t=>Math.max(0,t).toFixed(2)+' s';
export const iconBtn=(act,icon,title,extra='')=>`<button type="button" class="pc-icon" data-do="${act}" aria-label="${esc(title)}" title="${esc(title)}" ${extra}>${ico(icon)}</button>`;
const tag=(text,level='')=>`<span class="pc-tag ${level}">${esc(text)}</span>`;
const line=(k,v)=>`<div class="pc-detail"><span>${k}</span><strong>${v}</strong></div>`;
function partTabs(group){
 return '<div class="pc-group-tabs pc-tab-list" aria-label="部件类别">'+Object.entries(categories).map(([id,n])=>`<button class="pc-button" data-category="${id}" aria-pressed="${group===id}">${n}</button>`).join('')+'</div>';
}
function partsList(state,meta,only){
 return '<div class="pc-part-list">'+only.map(id=>{
  const p=partsInfo[id],item=meta.parts.find(a=>a.id===id),mine=state.part===id;
  const status=!item.observed?'全遮挡':item.inferred?'半遮挡':'可见';
  return `<button class="pc-part ${mine?'selected':''}" type="button" data-part="${id}" aria-pressed="${mine}"><span class="pc-part-thumb"><img src="/preview-data/${id}-thumb.webp" loading="lazy" alt=""></span><span class="pc-part-name">${p.label}</span><small>${status}</small><i style="--swatch:${p.color}"></i></button>`;
 }).join('')+'</div>';
}
const header=(icon,title,meta='')=>`<div class="pc-panel-title">${ico(icon)}<h3>${title}</h3>${meta?'<span>'+meta+'</span>':''}</div>`;
const section=(title,content)=>`<section class="pc-section"><h4>${title}</h4>${content}</section>`;
function tuneFields(s,duration){
 const p=s.pending;
 const option=(value,label,current)=>`<option value="${esc(value)}" ${value===current?'selected':''}>${esc(label)}</option>`;
 const poses=[['follow','随动作'],['original','原手'],['fist','握拳'],['open','张手'],...(s.uploads||[]).filter(u=>u.slot?.startsWith('hand')).map(u=>[u.id,u.name])];
 const hand=p.channel==='hand'?`<div class="pc-look-pair"><label class="pc-label">调节哪只手<select data-field="side">${option('r','右手',p.side)}${option('l','左手',p.side)}</select></label><label class="pc-label">区间手势<select data-field="handPose">${poses.map(([id,n])=>option(id,n,p.handPose)).join('')}</select></label></div>`:'';
 return `<label class="pc-label">调整部位<select data-field="channel">${Object.entries({hand:'手势与手腕',face:'表情 · 嘴形',body:'主体 · 右肘'}).map(([k,t])=>`<option value="${k}" ${p.channel===k?'selected':''}>${t}</option>`).join('')}</select></label>
 ${hand}<div class="pc-timefields"><label>从（秒）<input type="number" min="0" max="${duration}" step=".05" data-field="start" value="${p.start}"></label><label>到（秒）<input type="number" min="0" max="${duration}" step=".05" data-field="end" value="${p.end}"></label></div>
 <label class="pc-range-label"><span>${p.channel==='face'?'表情幅度':'角度修正'}</span><output id="pc-tune-value">${p.amount}${p.channel==='face'?'':'°'}</output></label>
 <input class="pc-range" aria-label="局部调整量" type="range" min="-30" max="30" value="${p.amount}" data-field="amount">
 <label class="pc-label">调优备注<input data-field="note" maxlength="120" value="${esc(p.note)}" placeholder="例如，抬手时腕部再放松一点"></label>`;
}
export function inspector(s,meta,view,clip){
 const p=partsInfo[s.part],item=meta.parts.find(i=>i.id===s.part);
 if(s.stage===0)return header('layers','部件分组',meta.parts.length+' 件')+partTabs(p.group)+partsList(s,meta,order.filter(id=>partsInfo[id].group===p.group))+section('所选部件',
  line('部位',p.detail)+line('前方遮挡',p.front)+line('可信原像素',item.observed.toLocaleString('zh-CN'))+line('推测像素',item.inferred.toLocaleString('zh-CN')))+
  (s.part==='head'?`<button class="pc-outline" data-do="inspect-face">${ico('layers')}拆看五官</button>`:'')+`<div class="pc-note">${ico('lock')}<span>人形基础 16 件 · 按角色自身区分左右。</span></div>`;
 if(s.stage===1){const drafts=s.drafts[s.part]||[],idx=s.chosen[s.part]||0;
  return header('brush','补绘审稿')+partsList(s,meta,Object.keys(s.drafts))+section('当前稿件',
    line('已选版本','第 '+(idx+1)+' 稿')+line('补绘像素',item.inferred.toLocaleString('zh-CN'))+
    `<p class="pc-small">${esc(revisionFor(s,s.part).note || '已对齐的试样补绘稿。')}</p><button class="pc-outline" data-do="revise">${ico('refresh')}退回调整</button>`)+
    (drafts.length>1?section('稿件记录',drafts.map((d,i)=>`<button class="pc-revision ${i===idx?'active':''}" data-version="${i}">第 ${i+1} 稿<span>${esc(d.note||'初稿')}</span></button>`).join('')):'');}
 if(s.stage===2){
 const names=order.filter(id=>partsInfo[id].group===p.group).map(id=>[id,partsInfo[id].label]);
 if(p.group==='core')names.splice(1,0,['eye-right','右眼'],['eye-left','左眼']);
 return header('layers','图层重构',(meta.parts.length+2)+' 层')+partTabs(p.group)+`<div class="pc-layer-list">${names.map(([id,n])=>`<button class="pc-layer ${s.hidden.includes(id)?'muted':''} ${id.startsWith('eye-')?'child':''}" data-layer="${id}" aria-pressed="${!s.hidden.includes(id)}" aria-label="${n}图层">${ico(s.hidden.includes(id)?'off':'eye')}<span>${n}</span></button>`).join('')}</div>`+
  section('叠回检查',line('裁区坐标','原图像素')+line('双眼与头部余层','无损回拼'))+
  `<button class="pc-outline" data-do="all-layers">${ico('eye')}显示全部图层</button>`;}
 if(s.stage===3)return header('bone','关节试摆','23 节点')+section('当前关节',
  `<label class="pc-label">部位<select data-field="joint">${Object.entries(labels).map(([v,n])=>`<option value="${v}" ${s.joint===v?'selected':''}>${n}</option>`).join('')}</select></label>
  <label class="pc-range-label"><span>旋转角度</span><output id="pc-angle-value">${s.manual[s.joint]||0}°</output></label>
  <input class="pc-range" type="range" min="-60" max="60" value="${s.manual[s.joint]||0}" data-field="angle" aria-label="关节旋转角度">
  <button class="pc-outline" data-do="reset-joints">${ico('refresh')}恢复中立姿势</button>`)+
  section('试摆姿势',`<div class="pc-pill-row"><button class="pc-button" data-preset="raise">抬右手</button><button class="pc-button" data-preset="lean">侧倾</button><button class="pc-button" data-preset="bend">屈膝</button></div>`)+
  `<div class="pc-note">${ico('bone')}<span>使用同一白发角色已标定的样例骨架。</span></div>`;
 if(s.stage===4)return header('sliders','局部调优')+tuneFields(s,clip?.duration||6.04)+
  `<button class="pc-outline" data-do="keep-edit">${ico('check')}保存调优稿</button>`+
  section('动作稿件',s.versions.map((v,i)=>`<button class="pc-revision ${s.base===i?'active':''}" data-motion-version="${i}">第 ${i+1} 稿<span>${esc(v.label)}</span></button>`).join(''))+
  (s.pending.channel==='body'?'':`<div class="pc-note">${ico('lock')}<span>主体动作与原始节拍已锁定。</span></div>`);
 return header('library','动作库',s.library.length+' 段')+section('当前动作',`<label class="pc-label">动作名称<input data-field="actionName" maxlength="32" value="${esc(s.actionName)}"></label>`+
  line('时长',clock(clip?.duration||0))+line('采用稿','第 '+(s.base+1)+' 稿'))+
  section('已保存动作',s.library.length?s.library.map(a=>`<div class="pc-saved-action">${ico('clip')}<span>${esc(a.name)}</span><button class="pc-button" data-replay="${a.id}" title="回放" aria-label="回放${esc(a.name)}">${ico('play')}</button><button class="pc-button" data-open-motion="${a.id}">编辑</button></div>`).join(''):'<p class="pc-small">保存后可在这里回放或继续编辑。</p>');
}

export function revisionDialog(s){
 const rev=revisionFor(s,s.part);
 return `<div class="pc-dialog-heading"><h3>调整${partsInfo[s.part].label}补绘稿</h3>${iconBtn('close-dialog','close','关闭')}</div>
 <p>更改补绘层的位置并保存意见，可见像素锁定在原图坐标。</p>
 <form id="pc-revision-form" class="pc-field-list"><div class="pc-timefields"><label>水平偏移（px）<input name="dx" type="number" min="-32" max="32" value="${rev.dx}" required></label><label>垂直偏移（px）<input name="dy" type="number" min="-32" max="32" value="${Math.max(-32,rev.dy-4)}" required></label></div>
 <label class="pc-label">退回意见<textarea name="feedback" maxlength="140" rows="3" placeholder="例如，额头边缘略高，下移后再叠回查看。" required></textarea></label>
 <p class="pc-small">预览使用已有候选在本机重新合成。</p><button class="pc-primary" type="submit">保存修订预览 ${ico('check')}</button></form>`;
}
