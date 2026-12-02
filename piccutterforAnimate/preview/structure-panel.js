import {innerPlanes,planeFor,tierRuns,currentStack,defaultLook,presets,presetNames,swappableSlot} from './appearance.js';
import {esc,ico,iconBtn} from './panels.js';

export const representative={ornament:'neck-bow',upper:'bodice',lower:'skirt',shoes:'shoe-right',front:'hair-front',face:'face-base',tips:'hand-right',body:'torso',rear:'hair-back'};
function familyList(group,stack){
 return `<div class="pc-families pc-mode-list" aria-label="从前景到后景的图层">${tierRuns(stack).map(({tier,items})=>`<div class="pc-tier"><strong>${tier}</strong><div>${items.map(f=>`<button class="pc-button" data-family="${f.id}" aria-pressed="${f.id===group}" style="--plate-color:${f.color}"><i></i>${esc(f.name)}</button>`).join('')}</div></div>`).join('')}</div>`;
}
function picker(s,key){
 const look={...defaultLook,...s.look},uploads=(s.uploads||[]).filter(a=>a.slot===key||(a.slot?.startsWith('hand')&&key.startsWith('hand')));
 const choices=[...Object.entries(presets[key]),...uploads.map(a=>[a.id,a.name])];
 return `<label class="pc-label">${presetNames[key]}<select data-look="${key}">${choices.map(([v,n])=>`<option value="${esc(v)}" ${look[key]===v?'selected':''}>${esc(n)}</option>`).join('')}</select></label>`;
}
export function appearanceControls(s){
 const l={...defaultLook,...s.look};
 return `<div class="pc-looks pc-control-list"><div class="pc-look-pair">${picker(s,'handRight')}${picker(s,'handLeft')}</div><div class="pc-look-pair">${picker(s,'shoes')}${picker(s,'hair')}</div>${picker(s,'mouth')}
 <div class="pc-base-controls"><strong>运动底衣</strong><label class="pc-toggle"><input type="checkbox" data-look="baseOnly" ${l.baseOnly?'checked':''}>仅看底衣</label></div>
 <div class="pc-swatches">${[['top','上衣'],['bottom','紧身裤']].map(([k,n])=>`<label>${n}<input type="color" data-look="${k}" value="${esc(l[k])}" aria-label="${n}颜色"></label>`).join('')}</div>
 <div class="pc-look-actions pc-action-list"><button class="pc-outline" data-do="import-look">${ico('plus')}导入替换图</button><button class="pc-outline" data-do="reset-look">恢复默认</button></div></div>`;
}
export function structuralPanel(s,meta,v,info){
 const stack=currentStack(meta,s),family=stack.find(g=>g.id===v.family)||stack[0],f=family.family;
 const parts=family.parts.map(r=>({...r,label:r.label||info[r.parent]?.label||r.id}));
 const hasHidden=r=>s.hidden.includes(r.id)||s.hidden.includes(r.parent)||
  f==='face'&&/^(white|iris|lash)-/.test(r.id)&&s.hidden.includes('eye-'+r.id.split('-')[1]);
 const row=r=>`<div class="pc-struct-row ${r.id===v.detail?'selected':''}"><button class="pc-button pc-piece-select" data-piece="${r.id}" aria-pressed="${r.id===v.detail}">${esc(r.label)}</button><button class="pc-icon" data-layer="${r.id}" aria-label="${esc(r.label)}可见" aria-pressed="${!hasHidden(r)}">${ico(hasHidden(r)?'off':'eye')}</button></div>`;
 let listing='';
 if(innerPlanes[f]){
  listing=Object.entries(innerPlanes[f]).filter(([id])=>parts.some(r=>planeFor(r.id,f)===id)).map(([id,label])=>`<div class="pc-feature-row"><small>${label}</small><div>${parts.filter(r=>planeFor(r.id,f)===id).map(row).join('')}</div></div>`).join('');
 }else listing=`<div class="pc-struct-list">${parts.map(row).join('')}</div>`;
 const relevant=swappableSlot(v.detail)||({face:'mouth',front:'hair',rear:'hair'}[f]);
 const groupChoice=`<div class="pc-section-title"><h4>${esc(family.name)}</h4><button class="pc-button pc-focus" data-do="focus-plate" aria-pressed="${v.focus}">${ico(v.focus?'layers':'frame')}${v.focus?'回到总览':'组内拆分'}</button></div>`;
 return `<div class="pc-panel-title">${ico('layers')}<h3>结构分层</h3><span>前景 → 后景</span></div>${familyList(family.id,stack)}
 <div class="pc-section">${groupChoice}${listing}${s.hidden.length?'<button class="pc-outline" data-do="all-layers">全部可见</button>':''}</div>${relevant?picker(s,relevant):''}
 <details class="pc-outfit-details" ${v.outfitOpen?'open':''}><summary>${ico('sliders')}换图与底衣</summary>${appearanceControls(s)}</details>`;
}
export function uploadDialog(slot='handRight'){
 return `<div class="pc-dialog-heading"><h3>导入替换图</h3>${iconBtn('close-dialog','close','关闭')}</div>
 <form id="pc-attachment-form" class="pc-field-list"><label class="pc-label">替换位置<select name="slot" data-field="uploadSlot">${Object.entries(presetNames).filter(([k])=>k!=='mouth').map(([k,n])=>`<option value="${k}" ${slot===k?'selected':''}>${n}</option>`).join('')}</select></label>
 <label class="pc-label">名称<input name="name" required maxlength="30" placeholder="例如，指向前方"></label>
 <label class="pc-label"><span id="pc-upload-caption">${slot==='hair'?'前发 PNG':'透明 PNG'}</span><input type="file" name="front" accept="image/png" required></label>
 <label class="pc-label" id="pc-upload-back" ${slot==='hair'?'':'hidden'}>后发 PNG<input type="file" name="back" accept="image/png" ${slot==='hair'?'required':''}></label>
 <p class="pc-small" id="pc-upload-help">${uploadHelp(slot)}</p><p id="pc-upload-msg" role="status"></p>
 <button type="submit" class="pc-primary">采用这套图</button></form>`;
}
export function uploadHelp(slot){return slot==='hair'?'前发和后发分别上传，画面正面朝前，发顶朝上。':slot==='shoes'?'上传正面右鞋，鞋口向上。左鞋会镜像配对。':'上传角色右手朝向的手图，手腕在上。左手槽会镜像对齐。';}
