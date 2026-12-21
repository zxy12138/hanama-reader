window.CharacterReviewUI={create({run,getState,onState,render,notify}){
 const dialog=document.createElement('dialog');dialog.id='characterReviewDialog';dialog.className='large-dialog';dialog.style.cssText='width:min(760px,92vw);max-height:88vh;overflow:auto';
 dialog.innerHTML=`<div class="dialog-heading"><div><div class="eyebrow">CHARACTER REVIEW</div><h2>确认角色后继续配图</h2></div><button class="btn" id="deferCharacterReview">稍后处理</button></div>
 <p id="reviewCharacterHeading"></p><p class="studio-note" id="reviewCharacterHint"></p>
 <details open><summary>原文依据与搜索资料</summary><p id="reviewCharacterEvidence"></p><div id="reviewCharacterSources"></div></details>
 <label class="field-label">采用哪种形象<select class="text-field" id="reviewCharacterMode"><option value="candidate">请选择并核对下面的设定</option><option value="confirmed">使用已有角色的形象</option><option value="original">按原创形象处理</option></select></label>
 <div class="drawing-grid"><label class="field-label">标准角色名<input class="text-field" id="reviewCharacterName" maxlength="120"></label><label class="field-label">作品 / 系列<input class="text-field" id="reviewCharacterWork" maxlength="180"></label></div>
 <label class="field-label">英文角色与作品标签<input class="text-field" id="reviewCharacterTags" maxlength="600" placeholder="例如：xin hua, vocaloid"></label>
 <button class="btn" id="searchReviewCharacter">重新搜索并识别（可能使用模型额度）</button>
 <label class="field-label">角色正面提示词<textarea class="text-field" id="reviewCharacterPrompt" rows="3" maxlength="4000"></textarea></label>
 <p class="studio-note" id="reviewIdentityHint">1girl / one girl 只表示一个女孩，不代表具体角色。已有角色使用身份标签；原创角色需补充发型、五官等具体特征，定稿参考图可作为补充。</p>
 <label class="field-label">档案参考图<select class="text-field" id="reviewCharacterReference"></select></label>
 <label class="check"><input type="checkbox" id="reviewCharacterEnabled" checked>让这个角色参与后续场景识别</label>
 <p class="studio-note">换装仍由剧情和衣橱处理。参考图只在支持该功能的绘图模型和流程中使用。</p>
 <label class="field-label">将采用的固定标签<pre id="reviewCharacterEffective" style="white-space:pre-wrap"></pre></label>
 <p id="reviewCharacterStatus" role="status"></p><div class="dialog-actions"><button class="btn primary" id="confirmReviewCharacter">确认角色</button></div>`;
 dialog.querySelector('.dialog-actions').style.cssText='position:sticky;bottom:-30px;background:#fffafc;border-top:1px solid #ead2de;padding:16px 0;margin-top:16px';dialog.querySelector('#reviewCharacterSources').style.cssText='max-height:180px;overflow:auto';document.body.append(dialog);const $=id=>document.getElementById(id);let current=null,key='',dismissed='',working=false,identity=null;
 const revision=()=>JSON.stringify(['reviewCharacterMode','reviewCharacterName','reviewCharacterWork','reviewCharacterTags','reviewCharacterPrompt','reviewCharacterNegative','reviewCharacterReference'].map(id=>$(id).value));
 let referencePicked=false;
 const ref=$('reviewCharacterReference');ref.addEventListener('change',()=>{referencePicked=true;});
 const editor=CharacterAppearanceUI.fields({
  prefix:'review',prompt:$('reviewCharacterPrompt'),run,getState,name:()=>current?.profile.name,
  drawing:()=>{const s=getState(),job=s.story.bookJobs?.draw;return {...s.drawing,...job?.drawing,style:job?.style??s.story.drawingStyle};},
  status:text=>{$('reviewCharacterStatus').textContent=text;},
  previewPrompt:value=>[$('reviewCharacterMode').value==='confirmed'?$('reviewCharacterTags').value.trim():'',value].filter(Boolean).join(', '),
  adopt:id=>{if(![...ref.options].some(o=>o.value===id))ref.add(new Option('本次外貌试画',id));ref.value=id;referencePicked=true;},
  forgetPreview:id=>{if(ref.value===id){ref.value='';referencePicked=false;}}
 });
 function effective(){
  const positive=[$('reviewCharacterMode').value==='confirmed'?$('reviewCharacterTags').value:'',$('reviewCharacterPrompt').value].filter(Boolean).join(', ');
  const negative=$('reviewCharacterNegative').value.trim();
  $('reviewCharacterEffective').textContent=['正面：'+(positive||'待填写'),negative?'负面：'+negative:''].filter(Boolean).join('\n');
 }
 for(const input of dialog.querySelectorAll('input,textarea,select'))input.addEventListener('input',effective);
 function sources(){const host=$('reviewCharacterSources');host.replaceChildren();const lookup=identity?.lookup;const note=document.createElement('p');note.className='studio-note';note.textContent='搜索范围：中英文维基百科，非全网。'+(!lookup?'尚无网络检索记录，请先搜索或手动确认。':({found:'有候选资料，请核对是否同一角色。','not-found':'未搜到不代表角色不存在。',unavailable:'网络查询失败，请手动核对或重试。',partial:'部分查询失败，以下为已获得的资料。'}[lookup.status]||'请核对资料。'));host.append(note);for(const r of lookup?.results||[]){const b=document.createElement('button');b.className='btn';b.textContent=r.title+' ↗';b.onclick=()=>run('character.source',{url:r.url}).catch(e=>notify(e.message));const p=document.createElement('p');p.className='studio-note';p.textContent=r.summary.slice(0,350);host.append(b,p);}}
 function fillIdentity(v){identity=v||{};$('reviewCharacterName').value=v?.name||'';$('reviewCharacterWork').value=v?.work||'';$('reviewCharacterTags').value=v?.tags||'';sources();effective();}
 function update(force=false){
  if(working)return;const s=getState(),j=s?.story.bookJobs?.draw;const pending=(j?.pendingCharacters||[]).map(id=>s.story.characters?.find(c=>c.id===id)).filter(Boolean);const next=j?.status==='paused'&&pending.length?JSON.stringify([s.story.id,j.id,j.cursor,j.characterReviewMode,pending.map(c=>[c.id,c.updatedAt])]):'';
  if(current&&current.storyId!==s?.story.id){dialog.close();dismissed='';key='';current=null;}
  if(!next){if(dialog.open)dialog.close();key='';current=null;return;}
  if(s.busy||document.getElementById('setupCharacterDialog')?.open)return;
  if(!force&&(next===dismissed||next===key&&dialog.open))return;
  key=next;const c=pending[0];current={storyId:s.story.id,jobId:j.id,profile:structuredClone(c),remaining:pending.length};
  $('reviewCharacterHeading').textContent=s.story.title+' · '+c.name+' · 还有 '+pending.length+' 个角色待确认';$('reviewCharacterEvidence').textContent=c.evidence||c.appearance||'请核对原文中的角色身份。';
  const original=j.characterReviewMode==='original-review';dialog.classList.toggle('original-appearance-review',original);
  dialog.querySelector('h2').textContent=original?'定下这个角色的外貌':'确认角色后继续配图';
  $('reviewCharacterHint').textContent=original?'任务已暂停。可以写自己的标签，或用中文描述外貌，由文字模型转成标签。确认后才为正文生成配图。':'任务已保存并暂停。请核对候选资料和形象，确认后才继续配图。';
  dialog.querySelector('details summary').textContent=original?'原文依据':'原文依据与搜索资料';
  for(const n of [$('reviewCharacterSources'),$('reviewCharacterMode').closest('label'),$('reviewCharacterName').closest('.drawing-grid'),$('reviewCharacterTags').closest('label'),$('searchReviewCharacter'),$('reviewIdentityHint')])n.hidden=original;
  $('reviewCharacterMode').value=original?'original':'candidate';editor.reset(c,s.story.id);referencePicked=false;$('reviewCharacterEnabled').checked=c.enabled!==false;
  $('reviewCharacterReference').replaceChildren(new Option('不指定参考图',''),...(s.gallery||[]).filter(p=>!p.deletedAt&&!p.missing).map(p=>new Option(p.caption||'图库图片',p.id)));$('reviewCharacterReference').value=c.referenceImageId||'';
  fillIdentity(c.identity);$('reviewCharacterStatus').textContent='';$('confirmReviewCharacter').textContent=pending.length>1?'确认并查看下一个角色':'确认并继续一键配图';if(!dialog.open)dialog.showModal();if(!original&&!c.identity?.lookup){const target=current;queueMicrotask(()=>{if(current===target&&!working&&dialog.open)$('searchReviewCharacter').click();});}
 }
 function lock(value){working=value;for(const e of dialog.querySelectorAll('button,input,select,textarea'))e.disabled=value;editor.syncButtons(value);$('deferCharacterReview').disabled=false;}
 dialog.addEventListener('close',()=>{dismissed=key;});$('deferCharacterReview').onclick=()=>dialog.close();
 $('searchReviewCharacter').onclick=async()=>{if(!current)return;const before=revision(),target=current;lock(true);$('reviewCharacterStatus').textContent='正在搜索资料并识别身份…';try{const r=await run('character.identify',{storyId:target.storyId,name:target.profile.name,hint:[$('reviewCharacterWork').value,target.profile.appearance].filter(Boolean).join('\n')});if(current!==target||getState()?.story.id!==target.storyId||revision()!==before)return;fillIdentity(r.identity);$('reviewCharacterStatus').textContent='资料已更新，请选择采用哪种形象并确认。';}catch(e){$('reviewCharacterStatus').textContent=e.message;}finally{lock(false);update();}};
 $('confirmReviewCharacter').onclick=async()=>{if(!current)return;const target=current;lock(true);try{
  const draft=await editor.values(),keepOriginal=draft.prompt===target.profile.prompt || editor.keepExtras();
  const profile={...target.profile,...draft,identity:{...identity,status:$('reviewCharacterMode').value,name:$('reviewCharacterName').value,work:$('reviewCharacterWork').value,tags:$('reviewCharacterTags').value},backPrompt:keepOriginal?target.profile.backPrompt:'',referenceImageId:keepOriginal||referencePicked?ref.value:'',enabled:$('reviewCharacterEnabled').checked};
  const r=await run('character.review',{storyId:target.storyId,jobId:target.jobId,expectedUpdatedAt:target.profile.updatedAt,profile});onState(r.state);render();const j=r.state.story.bookJobs?.draw;
  if(j?.id===target.jobId&&!j.pendingCharacters?.length){dialog.close();key='';current=null;const s=await run('bookJob.run',{storyId:target.storyId,kind:'draw',expectedJobId:target.jobId});onState(s);render();}
 }catch(e){$('reviewCharacterStatus').textContent=e.message;notify(e.message);}finally{lock(false);update();}};
 document.addEventListener('close',e=>{if(e.target.id==='setupCharacterDialog')update();},true);
 document.addEventListener('hanama:review-characters',()=>{dismissed='';if(!getState()?.story.bookJobs?.draw?.pendingCharacters?.length){notify('当前没有待确认角色');return;}update(true);});return {update};
}};
