window.DrawingWorkflow={
 blocked(state,storyId=state?.story?.id){
   if(!Array.isArray(state?.activeBookJobs))return !!state?.busy;
   return !!state.exclusiveTaskBusy||state.activeBookJobs.some(job=>job.kind!=='clean'||job.storyId===storyId);
 },
 create({characters,run,getState,onState,render,notify,setBusy,params,save,sync}){
 const $=id=>document.getElementById(id),layout=StoryLayout;let chapters=[],storyId=null,selection=null,dirty=false,active=false,previewId=null,signature='',draftSignature='',draftTimer,draftTask=Promise.resolve(),draftPending=false,selectionTime=0,draftRevision=0,savingDraft=0;
 let plannedPrompt=null;
 function promptPurpose(){return plannedPrompt!==null && $('promptText').value===plannedPrompt?'story':'manual';}
 function saveDraft(){clearTimeout(draftTimer);const s=getState();if(!s?.story.messages.length||!draftPending)return draftTask;const revision=draftRevision,id=s.story.id,args={...characters?.selection(),drawingPurpose:promptPurpose(),storyId:id,afterId:$('imageAfter').value,offset:Number($('imageOffset').value),prompt:$('promptText').value,negativePrompt:$('negativePrompt').value};draftPending=false;savingDraft++;draftTask=draftTask.catch(()=>{}).then(()=>run('drawing.draft',args)).then(result=>{if(getState()?.story.id===id)draftSignature=JSON.stringify(result.story?.drawingDraft);return result;}).catch(e=>{if(getState()?.story.id===id&&draftRevision===revision)draftPending=true;throw e;}).finally(()=>{savingDraft--;});return draftTask;}
 function queueDraft(){draftRevision++;draftPending=true;clearTimeout(draftTimer);draftTimer=setTimeout(()=>saveDraft().catch(e=>notify('提示词尚未保存：'+e.message)),700);}
 window.flushDrawingDraft=()=>saveDraft();document.addEventListener('hanama:cast-changed',queueDraft);
 $('generateBtn').insertAdjacentHTML('beforebegin',`<button class="btn wide" id="openPaintConsole">⌘ 查看模型返回控制台</button><div class="scope-card"><label class="field-label" for="sceneScope">场景识别范围</label><select class="text-field" id="sceneScope"><option value="chapters">章节范围</option><option value="messages">对话范围</option><option value="selection">选中的文字</option></select><div class="drawing-grid" id="scopeRange"><label>从<select class="text-field" id="scopeFrom"></select></label><label>到<select class="text-field" id="scopeTo"></select></label></div><div id="selectionSource" hidden><label class="field-label" for="sourceText">选中的生图素材</label><textarea id="sourceText" class="text-field" rows="5" readonly></textarea><small>点击生图时，先由大模型将这段素材转成绘图提示词。</small></div><div class="drawing-grid"><label>每批字数<select class="text-field" id="sceneChunk"><option value="6000">6,000</option><option value="12000" selected>12,000</option><option value="20000">20,000</option></select></label><label>每批最多场景<input class="text-field" id="sceneCount" type="number" value="3" min="1" max="6"></label></div><p id="scopeSummary" role="status"></p><small>每次最多 10 批，逐批保存，不截断正文。模型本身仍有上下文限制。</small></div>`);
 $('generateBtn').textContent='✧ 自动拆分画面并生成提示词';
 $('sceneScope').insertBefore(new Option('全文（手动选择）','all'),$('sceneScope').firstChild);
 const count=$('sceneCount'),autoCount=document.createElement('select');autoCount.id='sceneCount';autoCount.className='text-field';autoCount.append(new Option('自动决定张数','auto'),...[1,2,3,4,6,8,12].map(n=>new Option('最多 '+n+' 张 / 批',String(n))));count.replaceWith(autoCount);
 $('imageAfter').insertAdjacentHTML('afterend','<label class="field-label" for="imageOffset">消息中第几个字符后 · 0 为开头</label><input class="text-field" id="imageOffset" type="number" min="0"><button class="btn wide" id="pickInsertion">在正文中点选插入位置</button>');
 for(const id of ['promptText','negativePrompt','imageOffset'])$(id).addEventListener('input',queueDraft);
 $('createIllustration').insertAdjacentHTML('beforebegin','<label class="check"><input type="checkbox" id="autoInsertImage">生成后立即插入选定位置</label>');
 $('generationResult').insertAdjacentHTML('beforebegin','<select id="previewImage" class="text-field" aria-label="切换故事图片" hidden></select>');
 $('generationResult').insertAdjacentHTML('afterend','<div id="previewActions" hidden><button id="insertGeneratedImage" class="btn primary wide">插入到指定文字位置</button><button id="pickGeneratedImage" class="btn wide">在正文中点选放置位置</button><p class="note">也可直接拖动预览图到正文。待插入图片保存在当前故事中，未插入前不导出。</p></div>');
 function args(){const mode=$('sceneScope').value;if(mode==='selection'&&!selection)throw Error('请先选中正文，再点「将这些用于生图」');return {storyId:getState().story.id,scope:mode==='selection'?selection:{mode,from:Number($('scopeFrom').value),to:Number($('scopeTo').value)},chunkSize:Number($('sceneChunk').value),...($('sceneCount').value==='auto'?{autoScenes:true}:{autoScenes:false,maxScenes:Number($('sceneCount').value)})};}
 function describe(){const selected=$('sceneScope').value==='selection';$('selectionSource').hidden=!selected;$('scopeRange').hidden=selected||$('sceneScope').value==='all';try{const a=args(),s=getState(),source=layout.source(s.story,s.rules,a.scope),batches=layout.batches(source.pieces,a.chunkSize);$('scopeSummary').textContent=`${source.chars.toLocaleString()} 字 · ${batches.length} 批 · ${a.autoScenes?'按剧情自动决定张数（每批上限 12 张）':'最多 '+batches.length*a.maxScenes+' 个场景'}${chapters[0]?.fallback?' · 无章节标题，按对话或选文处理':''}`;if(selected)$('sourceText').value=source.text;return {source,batches};}catch(e){$('scopeSummary').textContent=e.message;return null;}}
 function fill(){const s=getState();if(!s)return;const from=$('scopeFrom').value,to=$('scopeTo').value,rows=$('sceneScope').value==='chapters'?chapters:s.story.messages.map((m,i)=>({title:`对话 ${i+1} · ${m.name}`}));for(const id of ['scopeFrom','scopeTo'])$(id).replaceChildren(...rows.map((c,i)=>new Option(`${i+1}. ${c.title}`,String(i))));if(from!==''&&rows[Number(from)])$('scopeFrom').value=from;if(to!==''&&rows[Number(to)])$('scopeTo').value=to;describe();}
 function label(){$('createIllustration').textContent=dirty?'✧ 先自动拆分选文并生成提示词':$('autoInsertImage').checked?'生成并插入正文':'生成这张图 · 保存到图库';}
 function position(){const m=getState()?.story.messages.find(m=>m.id===$('imageAfter').value);if(!m)return;const text=ReaderModel.normalize(m.text),value=layout.offset(text,$('imageOffset').value);$('imageOffset').max=text.length;$('imageOffset').value=value;($('imagePositionLabel')||document.querySelector('#paint .rule-result')).textContent=`⌖ ${m.name} · 第 ${value} / ${text.length} 个字符后${value?' · “…'+text.slice(Math.max(0,value-14),value).replace(/\s/g,' ')+'”':''}`;}
 function useScene(scene){plannedPrompt=scene.prompt;characters?.useScene(scene);document.dispatchEvent(new Event('hanama:cast-changed'));$('imageAfter').value=scene.afterId;$('imageOffset').value=scene.offset??ReaderModel.normalize(getState().story.messages.find(m=>m.id===scene.afterId)?.text||'').length;$('promptText').value=scene.prompt;$('negativePrompt').value=scene.negativePrompt||'';dirty=false;position();label();queueDraft();}
 function preview(){const images=getState().story.images||[];$('previewImage').hidden=!images.length;$('previewImage').replaceChildren(...images.map((p,i)=>new Option(`${i+1}. ${p.pending?'待插入':'已插入'} · ${p.caption||'故事插图'}`,p.id)));const picture=images.find(p=>p.id===previewId)||images.at(-1);previewId=picture?.id;$('previewActions').hidden=!picture;if(!picture){$('generationResult').replaceChildren();return;}$('previewImage').value=picture.id;const img=document.createElement('img');img.src=picture.dataUrl;img.alt='故事插图预览';img.draggable=true;img.dataset.previewImage=picture.id;const note=document.createElement('p');note.textContent=picture.pending?'图片已保存，等待插入正文':'图片已插入，可拖动修改位置';$('generationResult').replaceChildren(img,note);$('insertGeneratedImage').textContent=picture.pending?'插入到指定文字位置':'移动到指定文字位置';}
 function update(){const s=getState();if(!s)return;const changed=storyId!==(s.story.id||s.story.title);if(changed){storyId=s.story.id||s.story.title;selection=null;plannedPrompt=null;dirty=false;previewId=null;signature='';$('sourceText').value='';}
   const key=JSON.stringify([storyId,s.story.contentRevision,s.rules]);if(key!==signature){signature=key;chapters=layout.chapters(s.story,s.rules);if(changed){$('sceneScope').value=chapters[0]?.fallback?'messages':'chapters';if(s.selection?.storyId===s.story.id){selection={mode:'selection',start:s.selection.start,end:s.selection.end};$('sceneScope').value='selection';selectionTime=s.selection.updatedAt;dirty=selectionTime>(s.story.drawingDraft?.updatedAt||0);}}fill();}if(changed){clearTimeout(draftTimer);draftPending=false;draftRevision++;const m=s.story.messages[0];$('imageOffset').value=m?ReaderModel.normalize(m.text).length:0;draftSignature='';}const draft=s.story.drawingDraft,draftKey=JSON.stringify(draft);if(draft&&draftKey!==draftSignature&&(!dirty||draft.updatedAt>selectionTime)&&!draftPending&&!savingDraft&&!active){draftSignature=draftKey;dirty=false;
    const fromPlan=draft.drawingPurpose==='story'||(!draft.drawingPurpose&&s.story.plan?.some(scene=>scene.prompt===draft.prompt&&scene.afterId===draft.afterId));
    plannedPrompt=fromPlan?draft.prompt:null;characters?.apply(draft);$('promptText').value=draft.prompt;$('negativePrompt').value=draft.negativePrompt;$('imageAfter').value=draft.afterId;$('imageOffset').value=draft.offset;}position();preview();label();
 }
 function busy(value){active=value;setBusy(value);$('openPaintConsole').disabled=false;}
 async function plan(max){const a=args(),revision=draftRevision;if(max)a.maxScenes=max;const r=await run('tool',{name:'plan_illustrations',arguments:a});onState(r.state);sync();if(getState().story.id===a.storyId&&r.result.scenes[0]&&revision===draftRevision)useScene(r.result.scenes[0]);return r.result;}
 $('openPaintConsole').onclick=()=>document.dispatchEvent(new Event('hanama:open-console'));
 $('sceneScope').onchange=()=>{dirty=$('sceneScope').value==='selection'&&!!selection;fill();label();};$('scopeFrom').onchange=()=>{if(Number($('scopeTo').value)<Number($('scopeFrom').value))$('scopeTo').value=$('scopeFrom').value;describe();};$('scopeTo').onchange=describe;$('sceneChunk').onchange=describe;$('sceneCount').onchange=describe;
 $('imageAfter').onchange=()=>{$('imageOffset').value=ReaderModel.normalize(getState().story.messages.find(m=>m.id===$('imageAfter').value)?.text||'').length;position();queueDraft();};$('imageOffset').onchange=position;$('pickInsertion').onclick=()=>document.dispatchEvent(new Event('hanama:pick-insertion'));$('autoInsertImage').onchange=label;$('promptText').oninput=()=>{dirty=false;label();};$('previewImage').onchange=()=>{previewId=$('previewImage').value;preview();};
 $('insertGeneratedImage').onclick=async()=>{try{onState(await run('image.move',{storyId:getState().story.id,imageId:previewId,position:{messageId:$('imageAfter').value,offset:Number($('imageOffset').value)}}));render();$('drawingStatus').textContent='图片位置已保存。';}catch(e){notify(e.message);}};
 $('pickGeneratedImage').onclick=()=>document.dispatchEvent(new CustomEvent('hanama:pick-image-position',{detail:{storyId:getState().story.id,imageId:previewId}}));
 document.addEventListener('hanama:illustration-selection',e=>{if(active){notify('请等待当前任务完成后再更换素材');return;}if(e.detail.storyId!==getState().story.id)return;plannedPrompt=null;clearTimeout(draftTimer);draftPending=false;draftRevision++;document.dispatchEvent(new CustomEvent('hanama:cast-new-selection',{detail:{storyId:getState().story.id,accepted:true}}));selectionTime=e.detail.updatedAt||Date.now();selection={mode:'selection',start:e.detail.start,end:e.detail.end};dirty=true;$('sceneScope').value='selection';$('imageAfter').value=e.detail.afterId;$('imageOffset').value=e.detail.offset;$('promptText').value='';$('negativePrompt').value='';describe();position();label();$('selectionSource').scrollIntoView({block:'nearest'});});
 document.addEventListener('hanama:insertion-selected',e=>{$('imageAfter').value=e.detail.messageId;$('imageOffset').value=e.detail.offset;position();queueDraft();notify('插入位置已设定');});document.addEventListener('hanama:image-moved',update);
 async function planClick(){
   if(active)return;
   const origin=getState().story.id;
   busy(true);
   $('drawingStatus').textContent='正在分批识别范围，可打开控制台查看返回…';
   try{
     const r=await plan();
     if(getState().story.id!==origin)return;
     $('drawingStatus').textContent=`完成 ${r.batches} 批 · 建议 ${r.scenes.length} 张图，已逐张生成提示词。选择场景后生成图片。`;
     document.dispatchEvent(new Event('hanama:open-prompts'));
   }catch(e){
     if(getState().story.id===origin)$('drawingStatus').textContent=e.message;
     try{onState(await run('state'));sync();}catch{}
   }finally{busy(false);}
 }
 async function generateClick(){
   if(active)return;
   if(!$('imageAfter').value){notify('请先导入故事');return;}
   if(dirty){await planClick();return;}
   const {id:origin,title}=getState().story;
   const stillHere=()=>getState().story.id===origin;
   clearTimeout(draftTimer);
   busy(true);
   try{
     await draftTask.catch(()=>{});
     if(!stillHere())return;
     await characters?.judge();
     if(!stillHere())return;
     await saveDraft();
     if(!stillHere())return;
     const input={
       ...params(),drawingPurpose:promptPurpose(),storyId:origin,afterId:$('imageAfter').value,
       offset:Number($('imageOffset').value),prompt:$('promptText').value.trim(),
       negativePrompt:$('negativePrompt').value,deferInsert:!$('autoInsertImage').checked
     };
     if(!input.prompt)throw Error('请先选择素材、规划场景或填写提示词');
     $('drawingStatus').textContent='正在生成图片…';
     await save();
     if(!stillHere())return;
     const {state,result}=await run('drawing.generate',input);
     onState(state);
     if(!stillHere()){notify('《'+title+'》的图片已保存');return;}
     previewId=result.imageId;
     render();
     $('drawingStatus').textContent=`${result.inserted?'已生成并插入':'已生成并保存到图库'} · 种子 ${result.seed} · ${result.balanceDelta==null?'余额差额暂不可用':'余额差额 '+result.balanceDelta+' Anlas'}`;
     document.dispatchEvent(new Event('hanama:open-gallery'));
     notify(result.inserted?'图片已插入正文':'图片已保存到图库，可直接拖到正文');
   }catch(e){
     if(stillHere())$('drawingStatus').textContent=e.message;
     else notify('《'+title+'》配图未完成：'+e.message);
   }finally{busy(false);}
 }
 return {sync:update,useScene,planClick,generateClick};
}};
