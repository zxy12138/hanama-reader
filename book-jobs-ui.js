window.BookJobsUI={
 runningLabel(kind,phase,task){
  if(task?.pauseRequested)return kind==='draw'&&phase==='generating'?'正在暂停，等待本张绘图完成':'正在暂停';
  if(kind==='clean')return '正在整理正文';
  if(task?.waitingForImage)return '等待空闲绘图位置';
  if(phase==='generating')return '正在绘图';
  if(phase==='prompt')return '提示词已就绪';
  return '正在准备配图';
 },
 summarizeBilling(units=[]){
  const billing={known:0,total:0,unknown:0,concurrent:0};
  for(const unit of units){
   if(!unit.imageId)continue;
   const charge=unit.billing;
   if(charge?.reason==='concurrent'){
    billing.unknown++;billing.concurrent++;
   }else if(Number.isFinite(charge?.delta)&&charge.delta>=0){
    billing.known++;billing.total+=charge.delta;
   }else{
    billing.unknown++;
   }
  }
  return billing;
 },
 billingLabel(billing){
  if(!billing)return '';
  const {known=0,total=0,unknown=0,concurrent=0}=billing,parts=[];
  if(known)parts.push(known+' 张已核对，余额合计减少 '+total+' Anlas');
  if(concurrent)parts.push(concurrent+' 张同时绘图，单张扣费无法单独核对');
  if(unknown>concurrent)parts.push((unknown-concurrent)+' 张缺少可核对的余额记录');
  return parts.join('。');
 },
 blocked(state,kind,storyId,busy=state?.busy){
  if(!Array.isArray(state?.activeBookJobs))return !!busy;
  if(state.activeBookJobs.some(task=>task.storyId===storyId))return true;
  return !!state.exclusiveTaskBusy&&!(kind==='clean'&&state.exclusiveAllowsBookClean&&state.exclusiveTaskStoryId!==storyId);
 },
 create({run,api,getState,onState,render,notify}){
 const $=id=>document.getElementById(id);let busy=false,live={},bookId=null,preview={},previewKey='',refreshing=false,draftDraw=false,startingDraw=false,refreshAgain=false,editRevision=0,submittedRevision=-1,loadedJobId=null,busyKnown=false,startingClean=false,resumingDraw=false,refreshTimer=null,pausePending=false,activeTask;
 const starts=new Map(),pauseRequests=new Set();
 const blocked=kind=>BookJobsUI.blocked(getState(),kind,getState()?.story.id,busy);
 function beginStart(storyId,kind,resume=false){
  starts.set(storyId,{kind,resume,revision:editRevision});
 }
 const dialog=document.createElement('dialog');dialog.id='bookJobsDialog';dialog.className='large-dialog book-jobs-dialog';
 dialog.innerHTML=`<div class="dialog-heading"><div><div class="eyebrow">BOOK AUTOPILOT</div><h2>整书自动化</h2></div><button class="btn" id="closeBookJobs">收起</button></div>
 <p id="bookJobsTitle"></p><p class="note">进度自动保存。切换书籍即可开始另一本书的整理或配图，在「后台任务」可分别查看进度。</p>
 <div class="book-job-grid"><section class="book-job-card"><span class="book-job-step">01 · 整理正文</span><h3>AI 整书优化</h3><p>逐批识别模型思考、写作规划和无用符号。只隐藏杂内容，不改写剧情；原文可展开查看，也可一键撤销。</p><div id="cleanJobPreview" class="job-estimate">正在统计全文…</div><progress id="cleanJobProgress" max="1" value="0"></progress><p id="cleanJobStatus" role="status"></p><button class="btn primary wide" id="runCleanJob">开始整书优化</button><button class="btn wide" id="resetCleanJob">撤销 AI 屏蔽并清除优化进度</button></section>
 <section class="book-job-card"><span class="book-job-step">02 · 连续配图</span><h3>一键配图</h3><p>选好密度和角色来源后开始。切换书籍后，可以继续为其他书开启一键配图。</p><p class="job-auto-summary">新角色会弹窗确认，确认后才继续生成；服装随后自动处理。详细设置可在下方高级选项中调整。</p><label class="field-label">配图密度<select id="bookJobGroup" class="text-field"><option value="paragraph">每个自然段 1 张（超长段每 6,000 字拆分）</option><option value="passage">按字数配图（自定义，合并短段落）</option></select></label><div id="drawJobPreview" class="job-estimate">正在统计段落…</div><progress id="drawJobProgress" max="1" value="0"></progress><p id="drawJobStatus" role="status"></p><button class="btn primary wide" id="runDrawJob">一键配图</button><button class="btn wide" id="resetDrawJob">重新配图</button>
 <div id="uncertainImage" tabindex="-1" hidden><p id="uncertainImageHint"></p><button class="btn primary" id="skipBookImage">跳过本张并继续</button><button class="btn" id="retryBookImage">重试本张并继续（可能再次扣费）</button></div></section></div>
 <details class="job-details"><summary>当前提示词与用量</summary><pre id="bookJobPrompt"></pre><p id="bookJobUsage"></p><p class="note">用量取自服务返回；未返回时无法统计。失败请求、网络中断与服务端额外计费以服务账单为准。NovelAI 另按 Anlas 计费，页面估算不含额外参考图。</p></details>
 <div class="dialog-actions"><span id="bookJobMessage" role="status"></span><button class="btn" id="pauseBookJobs">暂停任务</button></div>`;
 document.body.append(dialog);const reviewButton=document.createElement('button');reviewButton.id='reviewCharactersEntry';reviewButton.className='btn wide';reviewButton.textContent='查看待确认角色';reviewButton.onclick=()=>document.dispatchEvent(new Event('hanama:review-characters'));$('runDrawJob').after(reviewButton);$('pauseBookJobs').before(Object.assign(document.createElement('button'),{id:'returnBackgroundBook',className:'btn',textContent:'返回后台任务书籍',hidden:true}));$('returnBackgroundBook').onclick=async()=>{if(!activeTask)return;try{onState(await run('story.switch',{id:activeTask.storyId}));render();}catch(e){notify(e.message);}};
 $('bookJobGroup').parentElement.insertAdjacentHTML('afterend','<div class="drawing-grid"><label>从第几段 / 组<input id="bookJobFrom" class="text-field" type="number" min="1" value="1"></label><label>到第几段 / 组<input id="bookJobTo" class="text-field" type="number" min="1" placeholder="留空直到末尾"></label></div><p class="note" id="drawDraftHint">按上方分段方式编号。可直接修改密度和范围，点击开始才创建新任务；旧图片保留。</p>');
 $('bookJobGroup').parentElement.insertAdjacentHTML('afterend','<div id="bookJobCharsRow" hidden><label class="field-label">每张配图约多少字<input id="bookJobChars" class="text-field" type="number" min="100" max="6000" step="1" value="2000" required></label><div class="chips"><button class="chip" data-image-chars="800">800 字</button><button class="chip" data-image-chars="1000">1,000 字</button><button class="chip" data-image-chars="2000">2,000 字</button></div><p class="note">支持 100–6,000 字，按整理后正文分组；分组可能在邻近段尾结束。字数越少，配图越多。修改字数后范围重新计数，原任务进度保留。</p></div>');
 $('cleanJobStatus').insertAdjacentHTML('afterend','<details id="cleanReviewPanel" hidden><summary id="cleanReviewSummary">有内容需要检查</summary><p>这些内容保留原文，没有强行隐藏。可先完成整书，之后仅重试待检查批次；重试会再次调用模型。</p><button class="btn" id="showCleanIssues">查看 / 刷新待检查内容</button><div id="cleanIssuesList"></div><div><button class="btn" id="previousCleanIssues" hidden>上一页</button><button class="btn" id="nextCleanIssues" hidden>下一页</button></div><button class="btn wide" id="retryCleanIssues">仅重试待检查批次</button></details>');
 $('resetDrawJob').before(Object.assign(document.createElement('button'),{id:'resumeOriginalDraw',className:'btn wide',textContent:'继续原任务（保留新设置）',hidden:true}),Object.assign(document.createElement('button'),{id:'discardDrawChanges',className:'btn wide',textContent:'撤销设置修改',hidden:true}));
 $('resetDrawJob').insertAdjacentHTML('beforebegin','<label class="field-label">在线模型拒绝时<select id="bookRefusalPolicy" class="text-field"><option value="skip">直接跳过，继续下一段（推荐）</option><option value="landscape">尝试风景替代，再次拒绝则跳过</option></select></label><p class="note">暂停后可修改，立即应用于原任务，不会清除进度。网络、余额和上下文错误仍会暂停。</p><button id="skipTextJob" class="btn wide" hidden>跳过当前段并继续</button>');
 const paramsBox=document.createElement('div');$('drawJobPreview').before(paramsBox);const drawingFields=BookDrawingUI.create({container:paramsBox,run,getState,onState,onEdit:editDrawSettings,refresh});

 $('bookJobGroup').parentElement.insertAdjacentHTML('beforebegin',`<div id="bookImageConcurrencySetting">
   <div class="concurrency-controls">
     <label for="bookImageConcurrency">同时绘图书数 <small>所有书共用</small></label>
     <input id="bookImageConcurrency" class="text-field" type="number" inputmode="numeric" required min="1" step="1" value="10" aria-describedby="bookImageConcurrencyHint">
     <button type="button" class="btn" id="applyBookImageConcurrency" disabled>应用</button>
   </div>
   <p class="note" id="bookImageConcurrencyHint">超出数量的书会排队，可在绘图时调整。</p>
   <p class="note" id="bookImageConcurrencyStatus" role="status"></p>
 </div>`);
 const concurrencyInput=$('bookImageConcurrency'),applyConcurrency=$('applyBookImageConcurrency'),concurrencyStatus=$('bookImageConcurrencyStatus');
 let savedConcurrency=10,concurrencyRevision=-1,concurrencyDraft=false,savingConcurrency=false;

 function syncConcurrency(state){
  const value=state?.bookImageConcurrency;
  if(!Number.isSafeInteger(value)||value<1)return;
  if(Number.isSafeInteger(state.taskRevision)){
   if(state.taskRevision<=concurrencyRevision)return;
   concurrencyRevision=state.taskRevision;
  }
  if(savedConcurrency===value)return;
  savedConcurrency=value;
  if(!concurrencyDraft&&!savingConcurrency){
   concurrencyInput.value=value;
   concurrencyStatus.textContent='';
  }else if(!savingConcurrency){
   concurrencyStatus.textContent='其他窗口已将上限改为 '+value+' 本。点「应用」可采用当前输入。';
  }
  applyConcurrency.disabled=savingConcurrency||!concurrencyDraft||value===concurrencyInput.valueAsNumber;
 }
 concurrencyInput.oninput=()=>{
  concurrencyInput.setCustomValidity('');
  concurrencyStatus.textContent='';
  concurrencyDraft=concurrencyInput.valueAsNumber!==savedConcurrency;
  applyConcurrency.disabled=!concurrencyDraft;
 };
 async function saveConcurrency(){
  if(savingConcurrency)return;
  const limit=concurrencyInput.valueAsNumber;
  if(!Number.isSafeInteger(limit)||limit<1){
   concurrencyInput.setCustomValidity('请输入可准确表示的正整数。');
   concurrencyInput.reportValidity();
   return;
  }
  if(!concurrencyDraft||limit===savedConcurrency)return;
  const expectedLimit=savedConcurrency,revision=concurrencyRevision;
  savingConcurrency=true;concurrencyInput.disabled=true;applyConcurrency.disabled=true;
  try{
   const result=await run('bookJob.setImageConcurrency',{limit,expectedLimit});
   if(concurrencyRevision===revision)savedConcurrency=result.limit;
   concurrencyInput.value=savedConcurrency;concurrencyDraft=false;
   concurrencyStatus.textContent='已应用，所有书共用 '+savedConcurrency+' 个绘图位置。';
  }catch(error){
   concurrencyStatus.textContent=error.message;
  }finally{
   savingConcurrency=false;concurrencyInput.disabled=false;
   applyConcurrency.disabled=concurrencyInput.valueAsNumber===savedConcurrency;
  }
 }
 applyConcurrency.onclick=saveConcurrency;
 concurrencyInput.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();saveConcurrency();}};

 const advanced=document.createElement('details');advanced.id='simpleDrawingSettings';advanced.className='job-details';advanced.innerHTML='<summary>更多设置 · 范围、画风、尺寸</summary>';
 const range=$('bookJobFrom').closest('.drawing-grid'),refusal=$('bookRefusalPolicy').parentElement,refusalNote=refusal.nextElementSibling;
 $('drawJobPreview').before(advanced);advanced.append(range,paramsBox,refusal,refusalNote);
 const estimateDetails=document.createElement('details');estimateDetails.id='drawingCostDetails';estimateDetails.className='job-details';estimateDetails.innerHTML='<summary>预计用量与费用</summary>';$('drawJobPreview').before(estimateDetails);estimateDetails.append($('drawJobPreview'));
 const reviewLabel=document.createElement('label');reviewLabel.className='field-label';
 reviewLabel.innerHTML='角色来源<select class="text-field" id="bookCharacterReview"><option value="all">逐个核对 · 搜索并指认每个新角色</option><option value="original-review">全是原创 · 新角色先由我定外貌</option><option value="mixed">原创与已有作品混合 · 仅搜索并指认疑似已有角色</option><option value="original">全是原创 · 自动建档，跳过搜索和指认</option></select>';
 advanced.before(reviewLabel);
 const roleMode=$('bookCharacterReview');
 const setupLooks=document.createElement('button');setupLooks.id='setupCharacterLooks';setupLooks.className='btn';setupLooks.textContent='设定角色外貌';
 reviewLabel.after(setupLooks);
 const appearanceSetup=CharacterAppearanceUI.setup({button:setupLooks,run,getState,onState,render,notify,drawing:()=>({...drawingFields.value(),style:drawingFields.extra().style})});
 const autoCast=dialog.querySelector('[data-auto-characters]');
 roleMode.onchange=async()=>{
  const draw=job('draw');
  if(roleMode.value==='original-review')autoCast.checked=true;
  if(!draftDraw&&draw&&['paused','failed'].includes(draw.status)){
   const id=bookId;
   try{const next=await run('bookJob.characterReviewMode',{storyId:id,jobId:draw.id,mode:roleMode.value});
    if(bookId===id){onState(next);delete live.draw;loadedJobId=null;render();$('bookJobMessage').textContent='角色指认方式已保存，可以继续原任务。';}
   }catch(e){roleMode.value=draw.characterReviewMode||'all';notify(e.message);}
  }else editDrawSettings();
 };
 const brief=document.createElement('p');brief.id='simpleDrawingSummary';brief.className='job-estimate';advanced.before(brief);
 for(const id of ['drawJobProgress','drawJobStatus','runDrawJob','reviewCharactersEntry','resumeOriginalDraw','discardDrawChanges','resetDrawJob','uncertainImage','skipTextJob'])advanced.before($(id));advanced.append($('drawDraftHint'));
 const insertedCount=document.createElement('p');
 insertedCount.id='bookInsertedImageCount';
 dialog.querySelectorAll('.book-job-card h3')[1].after(insertedCount);
 insertedCount.insertAdjacentHTML('afterend','<section id="afterImagePanel" aria-label="接着已有配图" hidden><button type="button" id="continueAfterImage" class="btn primary" disabled>从最后一张图继续</button><p id="afterImageEstimate" class="note" role="status"></p></section>');
 $('drawJobStatus').insertAdjacentHTML('afterend','<div id="drawExtensionPanel" hidden><p id="drawExtensionEstimate" role="status"></p><button type="button" id="extendDrawJob" class="btn primary wide">续配新增章节</button></div>');
 const restart=document.createElement('dialog');restart.id='restartDrawingDialog';restart.innerHTML='<h2>重新配图</h2><p id="restartDrawingSummary"></p><label class="format"><input type="radio" name="restartOldImages" value="gallery" checked><span>移出正文旧配图，保留在图库（推荐）</span></label><label class="format"><input type="radio" name="restartOldImages" value="keep"><span>保留正文旧配图，继续追加新图</span></label><p class="note">开始后替换原任务进度；会重新调用模型和绘图服务。图库里的图片不会删除。取消不改变正文与进度。</p><div class="dialog-actions"><button class="btn" id="cancelRestartDrawing">取消</button><button class="btn primary" id="confirmRestartDrawing">开始重新配图</button></div>';
 document.body.append(restart);let restartResolve=null,restartChoosing=false;
 function finishRestart(policy){
  const resolve=restartResolve;
  restartResolve=null;
  if(restart.open)restart.close();
  resolve?.(policy);
 }
 $('cancelRestartDrawing').onclick=()=>finishRestart(null);
 $('confirmRestartDrawing').onclick=()=>finishRestart(restart.querySelector('input:checked').value);
 restart.addEventListener('cancel',event=>{event.preventDefault();finishRestart(null);});
 // A close event from a previous opening can arrive after the dialog is reopened.
 restart.addEventListener('close',()=>{if(!restart.open)finishRestart(null);});
 function chooseRestart(){const s=getState(),count=StoryLayout.insertedImages(s.story).size;const range='第 '+$('bookJobFrom').value+' 至 '+($('bookJobTo').value||'末')+' 段 / 组';$('restartDrawingSummary').textContent=s.story.title+' · '+range+'。正文目前有 '+count+' 张配图，选择如何处理（包括手动插入的图片）。';restart.querySelector('[value=gallery]').checked=true;restart.showModal();return new Promise(resolve=>restartResolve=resolve);}
 const entry=document.createElement('button');entry.className='nav';entry.id='bookJobsNav';entry.innerHTML='<span>✦</span>整书自动化';$('assistantNav').before(entry);
 const readEntry=document.createElement('button');readEntry.id='readingBookJobs';readEntry.textContent='整书优化 / 配图';document.querySelector('.read-controls').append(readEntry);
 const summarized=j=>j?{...j,skipped:j.skipped??j.units?.filter(u=>u.skipReason).length??0,alternatives:j.alternatives??j.units?.filter(u=>u.refusalFallback&&u.imageId).length??0,billing:j.billing??BookJobsUI.summarizeBilling(j.units),total:j.total??j.units?.length??0,reviewBatches:j.reviewBatches??j.units?.filter(u=>u.cleanIssues?.length).length??0,reviewItems:j.reviewItems??j.units?.reduce((n,u)=>n+(u.cleanIssues?.length||0),0)??0,retryRemaining:j.retryRemaining??j.reviewQueue?.length??0,phase:j.phase??j.units?.[j.cursor]?.phase,prompt:typeof j.prompt==='string'?j.prompt:j.units?.[j.cursor]?.prompt?.prompt||''}:null;
 function job(kind){return live[kind]||summarized(getState()?.story.bookJobs?.[kind]);}
 function runningJob(j){return !!j&&busy&&j.status==='running'&&(activeTask===undefined||activeTask?.id===j.id&&activeTask?.storyId===getState()?.story.id);}
 function needsImageDecision(draw){
  return !!draw&&draw.status!=='completed'&&!runningJob(draw)&&['generating','uncertain'].includes(draw.phase);
 }
 function setActive(task){activeTask=task;if(getState())getState().activeBookJob=task;}
 function afterImageBlock(draw){
  if(runningJob(draw)){
   if(draw.pauseRequested||pausePending||activeTask?.pauseRequested)return draw.phase==='generating'?'正在暂停配图，等待本张结果保存后即可续画。':'正在暂停配图，进度保存后即可续画。';
   return '本书正在配图。如要改从最后一张图继续，请先暂停当前任务。';
  }
  if(['generating','uncertain'].includes(draw?.phase))return '上一张绘图的扣费结果待核对。请到「后台任务」确认重试或跳过，再从图片位置继续。';
  if(blocked('draw'))return '请在后台任务暂停当前冲突的任务后续画。';
  return '';
 }
 function afterImageOptions(draw){
  const base={kind:'draw',storyId:bookId,expectedJobId:draw?.id||null,afterLastImage:true};
  if(draw&&!draftDraw)return base;
  return {...base,useCurrentSettings:true,group:$('bookJobGroup').value,charsPerImage:Number($('bookJobChars').value),
   drawing:drawingFields.value(),...drawingFields.extra(),refusalPolicy:$('bookRefusalPolicy').value,characterReviewMode:roleMode.value};
 }
 function afterImageStamp(draw=job('draw')){
  const s=getState();if(!s||afterImageBlock(draw))return '';
  const images=StoryLayout.insertedImages(s.story);if(!images.size)return '';
  const saved=draw&&[draw.cursor,draw.total,draw.updatedAt,draw.status,draw.phase,draw.group,draw.charsPerImage,{...s.drawing,...draw.drawing},
   draw.style??s.story.drawingStyle,draw.autoCharacters,draw.characterReviewMode,draw.refusalPolicy];
  return JSON.stringify([afterImageOptions(draw),saved,s.story.contentRevision,s.rules,
   Array.from(images.values(),i=>[i.id,i.afterId,i.offset])]);
 }
 let afterImagePreview=null;
 async function refreshAfterImage(){
  const stamp=afterImageStamp();
  if(!stamp)return;
  if(afterImagePreview?.stamp===stamp&&!afterImagePreview.error)return;
  try{
   const result=await run('bookJob.preview',afterImageOptions(job('draw')));
   if(stamp===afterImageStamp())afterImagePreview={stamp,...result};
  }catch(e){if(stamp===afterImageStamp())afterImagePreview={stamp,error:e.message};}
 }
 function syncAfterImage(draw,placedCount){
  $('afterImagePanel').hidden=!placedCount;
  if(!placedCount)return;
  const blocked=afterImageBlock(draw);
  const p=afterImagePreview?.stamp===afterImageStamp(draw)?afterImagePreview:null;
  const plan=p?.afterLastImage,anchor=plan?.anchor;
  const button=$('continueAfterImage');
  button.disabled=!!blocked||!plan?.count||!plan.token||startingClean||startingDraw;
  let detail=blocked||p?.error||plan?.reason||'正在检查最后一张正文配图的位置…';
  if(!blocked&&plan?.count){
   const position=anchor?'第 '+anchor.messageNumber+' 条正文'+(anchor.offset?'的第 '+anchor.offset.toLocaleString()+' 字后':'开头'):'最后一张图后';
   const current=!draw||draftDraw;
   const density=current&&$('bookJobGroup').value==='passage'?'（每 '+$('bookJobChars').value+' 字一张）':'';
   detail=position+'至书末 · 预计续画 '+plan.count.toLocaleString()+' 张 · '+(current?'使用当前配图设置'+density:'沿用原任务设置');
   if(p.estimate)detail+=' · 按全部付费估算 '+p.estimate.paidTotal.toLocaleString()+' Anlas';
  }
  $('afterImageEstimate').textContent=detail;
 }
 const takeover=document.createElement('dialog');
 takeover.id='afterImageTakeoverDialog';
 takeover.setAttribute('aria-labelledby','afterImageTakeoverTitle');
 takeover.innerHTML='<h2 id="afterImageTakeoverTitle">改从最后一张图继续？</h2><p id="afterImageTakeoverHistory"></p><p id="afterImageTakeoverEstimate"></p><form method="dialog" class="dialog-actions"><button class="btn" id="cancelAfterImageTakeover" value="cancel" autofocus>取消</button><button class="btn primary" id="confirmAfterImageTakeover" value="continue">确认续画</button></form>';
 document.body.append(takeover);
 function confirmTail(draw){
  $('afterImageTakeoverHistory').textContent='原任务已处理 '+draw.cursor+' / '+draw.total+' 组。确认后，将停止原任务尚未执行的配图，按下面的范围继续。已插入的配图和已记录的费用都会保留。';
  $('afterImageTakeoverEstimate').textContent=$('afterImageEstimate').textContent;
  takeover.showModal();
  return new Promise(resolve=>{
   const form=takeover.querySelector('form');
   const finish=accepted=>{
    takeover.onclose=null;takeover.oncancel=null;form.onsubmit=null;
    if(takeover.open)takeover.close();
    resolve(accepted);
   };
   takeover.onclose=()=>{if(!takeover.open)finish(false);};
   takeover.oncancel=event=>{event.preventDefault();finish(false);};
   form.onsubmit=event=>{event.preventDefault();finish(event.submitter?.value==='continue');};
  });
 }
 function extensionStamp(j=job('draw')){
  const s=getState();
  if(j?.status!=='completed')return '';
  return JSON.stringify([s.story.id,j.id,j.cursor,s.story.contentRevision,s.rules,s.account]);
 }
 let extensionPreview=null;
 async function refreshExtension(){
  const stamp=extensionStamp();
  if(!stamp){extensionPreview=null;return;}
  if(extensionPreview?.stamp===stamp&&!extensionPreview.error)return;
  const s=getState(),j=job('draw');
  try{
   const result=await run('bookJob.preview',{storyId:s.story.id,kind:'draw',extend:true,expectedJobId:j.id});
   if(stamp===extensionStamp())extensionPreview={stamp,...result};
  }catch(e){
   if(stamp===extensionStamp())extensionPreview={stamp,error:e.message};
  }
 }
 function syncExtension(draw){
  const show=draw?.status==='completed';
  $('drawExtensionPanel').hidden=!show;
  if(!show)return;
  const p=extensionPreview?.stamp===extensionStamp(draw)?extensionPreview:null;
  const count=p?.extension?.count||0,e=p?.estimate;
  $('drawExtensionEstimate').textContent=count
   ? `上次书末之后新增 ${count} 个配图位置，沿用原任务设置。${e?'按全部付费估算 '+e.paidTotal.toLocaleString()+' Anlas。':''}`
   : p?.error||p?.extension?.reason||(p?'当前没有待续配的内容。':'正在检查新增章节…');
  $('extendDrawJob').textContent=count?`续配新增章节（${count} 张）`:'续配新增章节';
  $('extendDrawJob').disabled=!count||!p?.extension?.token||blocked('draw')||startingDraw||startingClean;
 }
 async function refresh(){
  if(refreshing){refreshAgain=true;return;}if(!getState()?.story.messages.length)return;refreshing=true;
  const revision=editRevision,id=getState().story.id,options={storyId:id,drawing:drawingFields.value(),replaceExisting:draftDraw,group:$('bookJobGroup').value,charsPerImage:Number($('bookJobChars').value),from:Number($('bookJobFrom').value),to:$('bookJobTo').value};try{await refreshAfterImage();await refreshExtension();for(const kind of ['clean','draw']){const result=await run('bookJob.preview',{...options,kind,from:kind==='draw'?options.from:1,to:kind==='draw'?options.to:undefined});if(revision===editRevision&&id===getState()?.story.id)preview[kind]=result;}}
  catch(e){if(revision===editRevision&&id===getState()?.story.id){preview.draw=null;$('bookJobMessage').textContent=e.message;}}finally{refreshing=false;sync();if(refreshAgain){refreshAgain=false;refresh();}}
 }

 const draftPrefix='hanama.book-job-draft.v1.',draftCache=new Map();
 function draftKey(id){return draftPrefix+encodeURIComponent(id);}
 function persistDraft(){
  if(!bookId)return;const key=draftKey(bookId);
  const value=draftDraw?JSON.stringify({version:1,characterReviewMode:roleMode.value,group:$('bookJobGroup').value,chars:$('bookJobChars').value,from:$('bookJobFrom').value,to:$('bookJobTo').value,refusalPolicy:$('bookRefusalPolicy').value,drawing:Object.fromEntries([...dialog.querySelectorAll('[data-job-param]')].map(n=>[n.dataset.jobParam,n.value])),...drawingFields.extra()}):null;
  if(draftCache.get(key)===value)return;draftCache.set(key,value);try{if(value)localStorage.setItem(key,value);else localStorage.removeItem(key);}catch{/* In-memory draft cache still protects book switches if storage is full. */}
 }
 function restoreDraft(id){
  const key=draftKey(id);let raw=draftCache.get(key);if(raw===undefined){try{raw=localStorage.getItem(key);}catch{raw=null;}draftCache.set(key,raw);}
  if(!raw)return;try{const d=JSON.parse(raw);if(d.version!==1||!['paragraph','passage'].includes(d.group)||!d.drawing||!d.style||typeof d.style.prompt!=='string'||typeof d.style.negativePrompt!=='string'||d.style.prompt.length>2000||d.style.negativePrompt.length>2000)return;
   roleMode.value=d.characterReviewMode||'all';drawingFields.fill(d.drawing,d.style,d.autoCharacters!==false);$('bookJobGroup').value=d.group;for(const [id,key] of [['bookJobChars','chars'],['bookJobFrom','from'],['bookJobTo','to']])$(id).value=String(d[key]??'').slice(0,24);$('bookJobChars').dataset.lastEdit=$('bookJobChars').value;$('bookRefusalPolicy').value=d.refusalPolicy==='landscape'?'landscape':'skip';draftDraw=true;
  }catch{/* Malformed UI drafts never replace a saved task. */}
 }
 window.addEventListener('beforeunload',persistDraft);

 let snapshot={},noticeQueued=false,submittedTailDraft=null,syncedTaskRevision;const resolvingImages=new Set();
 function sync(){if(!noticeQueued){noticeQueued=true;queueMicrotask(()=>{noticeQueued=false;document.dispatchEvent(new Event('hanama:book-jobs-updated'));});}
  const s=getState();if(!s)return;
  syncConcurrency(s);
  if(Array.isArray(s.activeBookJobs)){
   syncedTaskRevision=s.taskRevision;
   busy=!!(s.activeBookJobs.length||s.exclusiveTaskBusy);
   activeTask=s.activeBookJobs.find(t=>t.storyId===s.story.id)||(s.activeBookJobs.length===1?s.activeBookJobs[0]:null);
  }else{
   if(!busyKnown)busy=!!s.busy;
   if(activeTask===undefined&&Object.hasOwn(s,'activeBookJob'))activeTask=s.activeBookJob;
  }
  const startRequest=starts.get(s.story.id);
  startingDraw=startRequest?.kind==='draw';startingClean=startRequest?.kind==='clean';
  resumingDraw=startingDraw&&startRequest.resume;submittedRevision=startRequest?.revision;
  pausePending=!!activeTask&&pauseRequests.has(activeTask.id);
  if(s.story.id!==bookId){persistDraft();$('bookJobMessage').textContent='';bookId=s.story.id;live={};draftDraw=false;editRevision++;loadedJobId=null;roleMode.value='all';$('bookRefusalPolicy').value=s.story.bookJobs?.draw?.refusalPolicy||(s.story.bookJobs?.draw?'landscape':'skip');drawingFields.fill(s.story.bookJobs?.draw?.drawing||s.drawing||{});$('bookJobGroup').value='paragraph';$('bookJobChars').value=2000;$('bookJobChars').dataset.lastEdit='2000';$('bookJobFrom').value=1;$('bookJobTo').value='';preview={};previewKey='';$('cleanIssuesList').replaceChildren();$('cleanReviewPanel').open=false;restoreDraft(bookId);}
  $('bookJobCharsRow').hidden=$('bookJobGroup').value!=='passage';
  $('bookJobsTitle').textContent='当前书籍 · '+s.story.title;
  const placedCount=StoryLayout.insertedImages(s.story).size;
  insertedCount.textContent='本书正文已插入 '+placedCount.toLocaleString()+' 张配图';
  const clean=job('clean'),draw=job('draw');
  const imageDecision=needsImageDecision(draw);
  if(submittedTailDraft?.storyId===bookId&&submittedTailDraft.revision===editRevision&&draw&&
     (draw.id!==submittedTailDraft.jobId||draw.total>submittedTailDraft.total)){
   draftDraw=false;loadedJobId=null;submittedTailDraft=null;
  }
  syncAfterImage(draw,placedCount);
  syncExtension(draw);snapshot={clean,draw,draftDraw,busy,activeTask,activeTasks:s.activeBookJobs,imageDecision};if(!draftDraw&&draw&&draw.id!==loadedJobId){loadedJobId=draw.id;roleMode.value=draw.characterReviewMode||'all';$('bookRefusalPolicy').value=draw.refusalPolicy||'landscape';$('bookJobGroup').value=draw.group;$('bookJobChars').value=draw.charsPerImage??2000;$('bookJobChars').dataset.lastEdit=$('bookJobChars').value;$('bookJobFrom').value=draw.from||1;$('bookJobTo').value=draw.to||'';drawingFields.fill(draw.drawing||s.drawing||{},draw.style??s.story.drawingStyle,draw.autoCharacters!==false);}drawingFields.showAccount(s.account);$('bookJobCharsRow').hidden=$('bookJobGroup').value!=='passage';
  for(const kind of ['clean','draw']){
   const j=job(kind),label=kind==='clean'?'批':'组',p=$(kind+'JobProgress');p.max=j?.total||preview[kind]?.total||1;p.value=j?.cursor||0;
   const running=runningJob(j);
   const progressLabel=running?BookJobsUI.runningLabel(kind,j.phase,{
    waitingForImage:activeTask?.waitingForImage,
    pauseRequested:pausePending||activeTask?.pauseRequested||j.pauseRequested
   }):'已保存，可继续';
   const statuses={paused:'已暂停',failed:'任务失败',completed:j?.reviewItems?'全文已处理，部分内容待检查':'已完成',running:progressLabel};
   const status=kind==='draw'&&imageDecision?`任务已停止，第 ${j.cursor+1} 组绘图结果待核对`:statuses[j?.status]||'已保存';
   $(kind+'JobStatus').textContent=j?`${kind==='draw'&&draftDraw?'原任务：':''}${status} · ${j.cursor} / ${j.total} ${label}${j.skipped?' · 已跳过 '+j.skipped+' '+label:''}${j.alternatives?' · 替代画面 '+j.alternatives+' 张':''}${j.addedCharacters?' · 自动新增 '+j.addedCharacters+' 位角色':''}${j.hiddenChars?' · 已标记隐藏 '+j.hiddenChars+' 字':''}${j.retryRemaining?' · 待重试 '+j.retryRemaining+' 批':''}${j.error?'\n'+j.error:''}`:'尚未开始';
   const button=$(kind==='clean'?'runCleanJob':'runDrawJob'),newDraw=kind==='draw'&&draftDraw;
   if(newDraw)button.textContent=j?'按新设置重新配图':'一键配图';
   else if(running)button.textContent=progressLabel;
   else if(kind==='draw'&&s.story.bookJobs?.draw?.pendingCharacters?.length)button.textContent='确认角色并继续';
   else if(j)button.textContent=({completed:'已完成',failed:'重试并继续'}[j.status]||'从上次位置继续');
   else button.textContent=kind==='clean'?'开始整书优化':'一键配图';
   if(kind==='draw')button.hidden=imageDecision||!newDraw&&j?.status==='completed';
   button.disabled=blocked(kind)||startingDraw||startingClean||!s.story.messages.length||!newDraw&&j?.status==='completed'||kind==='draw'&&(imageDecision||(!j||newDraw)&&$('bookJobGroup').value==='passage'&&!$('bookJobChars').checkValidity());
   $(kind==='clean'?'resetCleanJob':'resetDrawJob').disabled=kind==='clean'&&(blocked('clean')||startingClean||startingDraw||!j);
  }
  reviewButton.hidden=!s.story.bookJobs?.draw?.pendingCharacters?.length;$('resetDrawJob').hidden=!draw&&!placedCount;$('resetDrawJob').disabled=blocked('draw')||startingDraw||startingClean||['generating','uncertain'].includes(draw?.phase);
  if(!draw&&placedCount)$('runDrawJob').textContent='一键配图（按所选范围）';
  $('runDrawJob').classList.toggle('primary',!!draw||!placedCount||$('continueAfterImage').disabled);
  $('resumeOriginalDraw').textContent=draw?.status==='failed'?'重试原任务（保留新设置）':'继续原任务（保留新设置）';
  const canResume=draw&&draw.status!=='completed'&&!['generating','uncertain'].includes(draw.phase);$('resumeOriginalDraw').hidden=!draftDraw||!canResume;$('resumeOriginalDraw').disabled=blocked('draw')||startingDraw||startingClean;$('discardDrawChanges').hidden=!draftDraw;$('discardDrawChanges').disabled=(startingDraw||startingClean)&&!blocked('draw');
  appearanceSetup.sync();setupLooks.disabled=!s.story.messages.length;
  if(roleMode.value==='original-review')autoCast.checked=true;
  const automatic=drawingFields.extra();dialog.querySelector('.job-auto-summary').textContent=(automatic.autoCharacters?({original:'新角色按原文建立外貌档案，自动继续配图。','original-review':'已定稿的角色直接使用。首次发现其他原创角色时会暂停，等你设定外貌。',mixed:'发现疑似已有作品角色时暂停，核对后继续。',all:'每个新角色先搜索，再由你确认形象。'}[roleMode.value]):'已关闭自动角色与换装，使用已有角色设定。')+(automatic.style.enabled?' 画风已固定。':' 画风跟随提示词。');
  drawingFields.disable(false,busy||startingDraw||startingClean);$('bookJobGroup').disabled=false;$('bookJobChars').disabled=false;for(const id of ['bookJobFrom','bookJobTo'])$(id).disabled=false;
  autoCast.disabled=roleMode.value==='original-review';
  autoCast.title=autoCast.disabled?'发现新角色后暂停定稿，需要开启角色识别':'';
  $('drawDraftHint').textContent=(blocked('draw')||startingDraw)?'后台任务使用开始时的参数。现在可以选择下一任务的密度、范围和画风；待当前任务结束或暂停后，点击开始才应用。':draftDraw?(draw?'新设置不会影响原任务。继续原任务可保留草稿；按新设置重新配图会替换原进度，并可能重复生成已有位置。':'新设置尚未执行；点击开始建立任务。'):'使用当前设置开始；需要调整画风或尺寸时展开「更多设置」。';
  $('bookRefusalPolicy').disabled=blocked('draw')||startingDraw||startingClean;$('skipTextJob').hidden=!draw||!['paused','failed'].includes(draw.status)||draw.cursor>=draw.total||['generating','uncertain','done'].includes(draw.phase);$('skipTextJob').disabled=blocked('draw')||startingDraw||startingClean;
  $('cleanReviewPanel').hidden=!clean?.reviewItems;$('cleanReviewSummary').textContent=`${clean?.reviewBatches||0} 批 / ${clean?.reviewItems||0} 项待检查 · 原文保留`;$('retryCleanIssues').disabled=blocked('clean')||clean?.status!=='completed';
  $('cleanJobPreview').textContent=preview.clean?`全文 ${preview.clean.chars.toLocaleString()} 字 · ${preview.clean.total} 批 · 每批最多约 6,000 字`:'打开面板后统计全文';
  const completed=draw?.status==='completed'&&!draftDraw;
  const displayPreview=completed?(extensionPreview?.extension&&extensionPreview.stamp===extensionStamp(draw)?extensionPreview:null):preview.draw;
  const e=displayPreview?.estimate,amount=completed?displayPreview?.extension?.count:displayPreview?.total;
  const simpleParams=drawingFields.value();
  const parameterSummary=`${simpleParams.width} × ${simpleParams.height} · `+(automatic.style.enabled?'已固定画风':'未固定画风');
  $('simpleDrawingSummary').textContent=completed?'原任务设置 · '+parameterSummary:
   (placedCount?(draftDraw||!draw?'按所选范围 · ':'原任务 · '):'')+(amount!=null?`预计 ${amount.toLocaleString()} 张 · `:'')+parameterSummary+(e?' · 剩余付费预算 '+e.paidTotal.toLocaleString()+' Anlas':'');
  $('drawJobPreview').textContent=e?`${completed?'续配新增 ':''}${(amount||0).toLocaleString()} 张 · ${e.width} × ${e.height}\n当前单张预计 ${e.perImage} Anlas · 常规付费 ${e.paid} Anlas / 张\n剩余 ${e.remaining} 张：${e.free||e.conditionalFree?'免费额度适用时可为 0；按全部付费预算 ': '预计合计 '}${(e.free||e.conditionalFree?e.paidTotal:e.total).toLocaleString()} Anlas${e.accountKnown?'':'（未检测订阅，按付费估算）'}\n${draftDraw?'以上是新任务预算，原任务进度仍显示在下方。':draw?'续跑沿用任务创建时的参数。':'按本面板参数生成；大量短段落会生成大量图片。'}`:'打开面板后统计段落';
  if(e&&s.account?.balance!=null){const budget=e.paidTotal;$('drawJobPreview').textContent+=`\n按全部付费预算，当前余额${s.account.balance>=budget?'可覆盖':'还差 '+(budget-s.account.balance).toLocaleString()+' Anlas'}。`; }
  const billingText=BookJobsUI.billingLabel(job('draw')?.billing);
  if(billingText)$('drawJobPreview').textContent+='\n'+billingText+'。';
  $('drawJobPreview').textContent+='\n预算不含额外参考图；未收到结果的请求仍可能扣费。';
  $('uncertainImage').hidden=!imageDecision;
  if(imageDecision){
   const last=draw.cursor+1===draw.total;
   $('uncertainImageHint').textContent=`第 ${draw.cursor+1} 组已提交，但没有收到完整图片。NovelAI 可能已经扣费。`+
    (blocked('draw')?'后台操作结束后可选择跳过或重试。':'跳过会保留已有配图，重试会再次提交本张。');
   $('skipBookImage').textContent=last?'跳过本张并完成任务':'跳过本张并继续';
   $('skipBookImage').disabled=$('retryBookImage').disabled=blocked('draw')||resolvingImages.has(s.story.id)||startingDraw||startingClean;
   $('resetDrawJob').hidden=true;
  }
  $('bookJobPrompt').textContent=draw?.prompt||'提示词生成后会先保存，再开始绘图。';
  $('bookJobUsage').textContent=[['优化',clean],['配图提示词',draw]].map(([title,j])=>`${title}：${j?.usage?.reported||0} 次返回用量 · 输入 ${(j?.usage?.input||0).toLocaleString()} / 输出 ${(j?.usage?.output||0).toLocaleString()} tokens`).join('；');
  persistDraft();
  $('returnBackgroundBook').hidden=!busy||!activeTask||activeTask.storyId===s.story.id;
  $('pauseBookJobs').hidden=!busy||!activeTask&&!['clean','draw'].some(kind=>runningJob(job(kind)));
  const pauseTarget=activeTask||['clean','draw'].map(job).find(runningJob);
  const pausing=pauseTarget?.pauseRequested||pauseRequests.has(pauseTarget?.id);
  const remoteTitle=activeTask?.storyId!==s.story.id&&s.books?.find(book=>book.id===activeTask?.storyId)?.title;
  $('pauseBookJobs').textContent=pausing?'正在暂停…':remoteTitle?'暂停《'+remoteTitle+'》的任务':'暂停任务';
  $('pauseBookJobs').disabled=!pauseTarget||pausing||!busy;
 }
 async function open(){sync();if(window.appShell)window.appShell.show('studio');else if(!dialog.open)dialog.showModal();await refresh();if(getState()?.drawing?.hasKey&&!busy)await drawingFields.check();}
 function editDrawSettings(){editRevision++;draftDraw=true;preview.draw=null;sync();$('bookJobMessage').textContent=job('draw')?'已修改新任务设置，原任务继续按原参数处理。可选择继续原任务或按新设置重新配图。':'请选择配图密度与范围，然后点击开始。';clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,250);}
 entry.onclick=readEntry.onclick=open;$('closeBookJobs').onclick=()=>dialog.close();$('bookJobGroup').onchange=()=>{$('bookJobFrom').value=1;$('bookJobTo').value='';editDrawSettings();};for(const id of ['bookJobFrom','bookJobTo']){$(id).oninput=editDrawSettings;$(id).onchange=editDrawSettings;}
 function editChars(){const value=$('bookJobChars').value;if(value===$('bookJobChars').dataset.lastEdit)return;$('bookJobChars').dataset.lastEdit=value;$('bookJobFrom').value=1;$('bookJobTo').value='';editDrawSettings();}$('bookJobChars').oninput=editChars;$('bookJobChars').onchange=editChars;dialog.querySelectorAll('[data-image-chars]').forEach(b=>b.onclick=()=>{$('bookJobGroup').value='passage';$('bookJobChars').value=b.dataset.imageChars;editChars();});
 $('resumeOriginalDraw').onclick=()=>start('draw',false,true);$('discardDrawChanges').onclick=()=>{clearTimeout(refreshTimer);editRevision++;draftDraw=false;loadedJobId=null;preview.draw=null;if(!job('draw')){roleMode.value='all';drawingFields.fill(getState().drawing||{});$('bookJobGroup').value='paragraph';$('bookJobChars').value=2000;$('bookJobFrom').value=1;$('bookJobTo').value='';}sync();$('bookJobMessage').textContent='已撤销设置修改，原任务进度未改变。';refresh();};
 async function start(kind,retryReview=false,resumeExisting=false,forceRestart=false){
  if(startingDraw||startingClean||blocked(kind)||restartChoosing)return;if(kind==='draw'&&!forceRestart&&(!draftDraw||resumeExisting)&&getState()?.story.bookJobs?.draw?.pendingCharacters?.length){document.dispatchEvent(new Event('hanama:review-characters'));return;}clearTimeout(refreshTimer);const revision=editRevision,id=getState().story.id,expectedJobId=job(kind)?.id||null;
  if(resumeExisting&&!expectedJobId)return;let oldImagePolicy='keep';const replacing=kind==='draw'&&(forceRestart||draftDraw&&!resumeExisting);if(replacing&&(expectedJobId||StoryLayout.insertedImages(getState().story).size)){restartChoosing=true;try{oldImagePolicy=await chooseRestart();}finally{restartChoosing=false;}if(!oldImagePolicy||getState()?.story.id!==id)return;}if(forceRestart)draftDraw=true;
  beginStart(id,kind,resumeExisting);
  const options={storyId:id,kind,expectedJobId,characterReviewMode:roleMode.value,drawing:drawingFields.value(),...drawingFields.extra(),refusalPolicy:$('bookRefusalPolicy').value,group:$('bookJobGroup').value,charsPerImage:Number($('bookJobChars').value),from:Number($('bookJobFrom').value),to:$('bookJobTo').value,retryReview,replaceExisting:replacing,oldImagePolicy};
  sync();try{window.flushReadingPosition?.();await window.flushDrawingDraft?.();if(getState()?.story.id===id)$('bookJobMessage').textContent=resumeExisting?'正在继续原任务，新设置仍保留为草稿。':'正在执行；可以收起面板继续阅读。';const result=await run('bookJob.run',options);if(getState().story.id!==id||result.story.id!==id)return;onState(result);if(kind==='draw'&&!resumeExisting&&editRevision===revision)draftDraw=false;live={};render();$('bookJobMessage').textContent=resumeExisting&&draftDraw?'原任务进度已保存，新设置仍保留。':editRevision===revision?'进度已保存。':'当前任务进度已保存；你修改的新设置仍保留，尚未执行。';await refresh();}catch(e){if(getState().story.id===id)$('bookJobMessage').textContent=e.message;}finally{starts.delete(id);sync();}
 }
 $('bookRefusalPolicy').onchange=async()=>{const j=job('draw');if(!j)return;try{onState(await run('bookJob.refusalPolicy',{storyId:getState().story.id,jobId:j.id,policy:$('bookRefusalPolicy').value}));delete live.draw;render();$('bookJobMessage').textContent='拒绝处理方式已保存，继续原任务即可生效。';}catch(e){$('bookRefusalPolicy').value=j.refusalPolicy||'landscape';notify(e.message);}};
 const skippingText=new Set();
 $('skipTextJob').onclick=async()=>{
  const id=getState().story.id;if(skippingText.has(id)||blocked('draw'))return;
  skippingText.add(id);
  try{const result=await run('bookJob.skipText',{storyId:id,jobId:job('draw')?.id});if(getState()?.story.id!==id||result.story.id!==id)return;onState(result);delete live.draw;render();if(job('draw')?.status!=='completed')await start('draw',false,true);}
  catch(e){notify(e.message);}finally{skippingText.delete(id);sync();}
 };
 let issueOffset=0;
 async function showIssues(offset=0){try{const id=getState().story.id,result=await run('bookJob.issues',{storyId:id,offset});if(getState().story.id!==id)return;issueOffset=result.offset;const list=$('cleanIssuesList');list.replaceChildren();for(const issue of result.items){const row=document.createElement('section'),title=document.createElement('strong'),why=document.createElement('p'),quote=document.createElement('pre'),source=document.createElement('details'),heading=document.createElement('summary'),excerpt=document.createElement('pre');title.textContent=`第 ${issue.batch} 批${issue.piece===null?'':' · 片段 '+(issue.piece+1)}`;why.textContent=issue.message;quote.textContent=issue.text||'本批返回格式无法校验，未应用。';heading.textContent='本批片段开头参考（最多 800 字）';excerpt.textContent=issue.source;source.append(heading,excerpt);row.append(title,why,quote,source);list.append(row);}if(!result.total)list.textContent='当前没有待检查内容';$('previousCleanIssues').hidden=issueOffset===0;$('nextCleanIssues').hidden=issueOffset+result.items.length>=result.total;}catch(e){notify(e.message);}}
 $('showCleanIssues').onclick=()=>showIssues();$('previousCleanIssues').onclick=()=>showIssues(Math.max(0,issueOffset-20));$('nextCleanIssues').onclick=()=>showIssues(issueOffset+20);$('retryCleanIssues').onclick=()=>start('clean',true);
 $('runCleanJob').onclick=()=>start('clean');$('runDrawJob').onclick=()=>start('draw');
 async function continueDrawing(fromImage){
  const stampForScope=fromImage?afterImageStamp:extensionStamp;
  const stamp=stampForScope(),p=fromImage?afterImagePreview:extensionPreview;
  const plan=fromImage?p?.afterLastImage:p?.extension;
  if(!stamp||p?.stamp!==stamp||!plan?.count||!plan.token||blocked('draw')||startingClean||startingDraw||restartChoosing)return;
  const id=bookId,draw=job('draw'),revision=editRevision;
  const options=fromImage?{...afterImageOptions(draw),afterLastImageToken:plan.token}:
   {kind:'draw',storyId:id,expectedJobId:draw.id,extend:true,extensionToken:plan.token};
  beginStart(id,'draw',true);sync();
  try{
   if(fromImage&&plan.requiresTakeover){
    if(!await confirmTail(draw))return;
    options.confirmTakeover=true;
   }
   window.flushReadingPosition?.();await window.flushDrawingDraft?.();
   if(getState()?.story.id!==id)return;
   if(stamp!==stampForScope())throw Error('续配范围或设置已变化，请核对新的预计张数。');
   $('bookJobMessage').textContent=fromImage?'正在从最后一张图之后配图。':'正在为新增章节配图。';
   if(options.useCurrentSettings&&draftDraw)submittedTailDraft={storyId:id,revision,jobId:draw?.id,total:draw?.total||0};
   const result=await run('bookJob.run',options);
   if(getState()?.story.id!==id||result.story.id!==id)return;
   if((!draw||options.useCurrentSettings)&&revision===editRevision)draftDraw=false;
   live={};loadedJobId=null;onState(result);render();
   $('bookJobMessage').textContent='续配进度已保存。';
  }catch(e){if(getState()?.story.id===id)$('bookJobMessage').textContent=e.message;}
  finally{starts.delete(id);if(getState()?.story.id===id){submittedTailDraft=null;extensionPreview=null;afterImagePreview=null;}sync();if(getState()?.story.id===id)await refresh();}
 }
 $('extendDrawJob').onclick=()=>continueDrawing(false);
 $('continueAfterImage').onclick=()=>continueDrawing(true);
 for(const kind of ['clean','draw'])$(kind==='clean'?'resetCleanJob':'resetDrawJob').onclick=async()=>{
  if(kind==='draw'){await start('draw',false,false,true);return;}
  if(!window.confirm(kind==='clean'?'撤销本书所有 AI 屏蔽并清除优化进度？原有手动规则不受影响。':'清除配图任务进度？已有图片保留，再次开始会重新生成，可能重复配图。'))return;
  try{onState(await run('bookJob.reset',{storyId:getState().story.id,kind}));delete live[kind];render();await refresh();}catch(e){notify(e.message);}
 };
 async function pauseTask(task){
  if(!task?.id||pauseRequests.has(task.id)||task.pauseRequested)return;
  pauseRequests.add(task.id);sync();
  try{
   const requested=await run('bookJob.pause',{storyId:task.storyId??getState().story.id,jobId:task.id});
   if(!requested)notify('该任务已经结束');
  }catch(e){notify(e.message);}finally{pauseRequests.delete(task.id);sync();}
 }
 $('pauseBookJobs').onclick=()=>pauseTask(activeTask||['clean','draw'].map(job).find(runningJob));
 async function resolveImage(decision){
  const draw=job('draw'),storyId=getState()?.story.id;
  if(!needsImageDecision(draw)||blocked('draw')||resolvingImages.has(storyId)||startingDraw||startingClean)return;
  if(decision==='retry'&&!window.confirm(`第 ${draw.cursor+1} 组上次提交后可能已经扣费。现在重新提交这张图，并继续后面的任务吗？`))return;
  resolvingImages.add(storyId);sync();
  try{
   const result=await run('bookJob.resolve',{storyId,jobId:draw.id,expectedCursor:draw.cursor,decision});
   if(getState()?.story.id!==storyId||result.story.id!==storyId)return;
   delete live.draw;onState(result);render();
   const resolved=job('draw');
   if(resolved?.id===draw.id&&resolved.status==='paused')await start('draw',false,true);
  }catch(e){if(getState()?.story.id===storyId)notify(e.message);}
  finally{resolvingImages.delete(storyId);sync();}
 }
 $('retryBookImage').onclick=()=>resolveImage('retry');
 $('skipBookImage').onclick=()=>resolveImage('skip');
 api.onBookJob?.(({storyId,job:j,account})=>{
  const s=getState();
  if(!Array.isArray(s?.activeBookJobs)){
   if(j.status==='running')setActive({id:j.id,kind:j.kind,storyId,pauseRequested:!!j.pauseRequested});
   else if(activeTask?.id===j.id)setActive(null);
  }
  if(storyId===s?.story.id){
   if(j.kind==='draw'&&startingDraw&&!resumingDraw&&editRevision===submittedRevision)draftDraw=false;
   live[j.kind]=j;if(account!==undefined)s.account=account;
   sync();
  }else if(!Array.isArray(s?.activeBookJobs)||s.taskRevision!==syncedTaskRevision)sync();
 });
 api.onBusy?.(value=>{busyKnown=true;busy=value;if(!value&&!Array.isArray(getState()?.activeBookJobs)){pausePending=false;setActive(null);}sync();if(!value)refreshChanged();});
 function refreshChanged(){if(!dialog.open||blocked('draw')&&blocked('clean'))return;const s=getState();const key=JSON.stringify([s?.story.id,s?.story.contentRevision,s?.rules,s?.drawing,extensionStamp(),afterImageStamp()]);if(key!==previewKey){previewKey=key;refresh();}}
 function update(){live={};sync();refreshChanged();}
 return {update,open,refresh,pauseTask,syncConcurrency,snapshot:()=>snapshot};
}};
