(() => {
  const api = window.hanama;
  const el = id => document.getElementById(id);
  const escape = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let state,latestTasks;
  // A long-running command can return a workspace snapshot older than the latest task event.
  function rememberTasks(snapshot){
    if(!Array.isArray(snapshot?.activeBookJobs)||!Number.isSafeInteger(snapshot.taskRevision))return false;
    if(latestTasks&&snapshot.taskRevision<=latestTasks.taskRevision)return false;
    const {taskRevision,busy,activeBookJobs,exclusiveTaskBusy,exclusiveTaskStoryId,exclusiveAllowsBookClean,bookImageConcurrency}=snapshot;
    latestTasks={taskRevision,busy,activeBookJobs,exclusiveTaskBusy,exclusiveTaskStoryId,exclusiveAllowsBookClean,bookImageConcurrency};
    return true;
  }
  function setState(next){
    rememberTasks(next);
    state=next;
    if(latestTasks&&next?.story){
      const jobs=latestTasks.activeBookJobs;
      state={...next,...latestTasks,activeBookJob:jobs.find(job=>job.storyId===next.story.id)||jobs[0]||null};
    }
  }
  document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="desktop-ui.css">');
  const links = document.createElement('div');
  links.innerHTML = '<button class="nav" id="assistantNav"><span>✧</span>AI 助手</button><button class="nav" id="settingsNav"><span>⚙</span>模型与设置</button>';
  document.querySelector('.side-label').before(links);
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="settingsDialog" class="large-dialog"><div class="dialog-heading"><div><div class="eyebrow">PREFERENCES</div><h2>让 AI 成为你的创作伙伴</h2></div><button class="btn" id="settingsClose">关闭</button></div>
    <p>选择在线服务或本地模型，并分别设置助手对话和自动化任务的提示词。</p>
    <label class="field-label" for="baseUrl">Base URL（包含 /v1 等服务要求的路径）</label><input class="text-field" id="baseUrl" placeholder="https://你的服务地址/v1">
    <label class="field-label" for="apiKey">API Key</label><input class="text-field" type="password" id="apiKey" autocomplete="off" placeholder="仅保存在本机系统加密存储中">
    <label class="check"><input type="checkbox" id="clearKey">清除已保存的密钥</label>
    <div class="setting-row"><div><label class="field-label" for="modelSelect">当前模型</label><select class="text-field" id="modelSelect"><option value="">请先获取模型列表</option></select></div><button class="btn" id="fetchModels">保存连接并获取模型</button></div>
    <label class="field-label" for="manualModel">手动指定模型（服务不支持模型列表时填写）</label><input class="text-field" id="manualModel" placeholder="优先使用这里填写的模型 ID">
    <label class="field-label" for="globalPrompt">配图与自动化提示词（原全局提示词）</label><textarea class="text-field" id="globalPrompt" rows="4" style="font-family:inherit"></textarea>
    <label class="field-label" for="assistantPrompt">AI 助手提示词（可选）</label><textarea class="text-field" id="assistantPrompt" rows="3" style="font-family:inherit" placeholder="留空使用通用助手。也可以写下聊天偏好，例如：讨论剧情时，先给结论，再说明依据。"></textarea>
    <label class="field-label" for="assistantRoundLimit">助手调用上限（每条消息）</label>
    <input class="text-field" id="assistantRoundLimit" type="number" min="1" max="128" step="1" value="32" aria-describedby="assistantLimitHint">
    <small id="assistantLimitHint">可设 1–128 次，默认 32 次。每次模型回复算一次，任务完成后立即结束。</small>
    <button class="btn" id="testModel">保存并检测模型连接</button>
    <div class="rule-card"><div class="rule-head">NovelAI 绘图连接</div><label class="field-label" for="naiUrl">绘图服务地址</label><input class="text-field" id="naiUrl" placeholder="https://image.novelai.net"><label class="field-label" for="naiKey">NovelAI API Token</label><input class="text-field" id="naiKey" type="password" autocomplete="off" placeholder="留空保留本机加密凭据"><label class="check"><input type="checkbox" id="clearNaiKey">清除绘图 Token</label><button class="btn" id="testNai">保存并检测绘图连接 / 余额</button><p id="naiStatus" role="status">尚未检测</p></div>
    <div class="rule-card"><div class="rule-head">助手的工作文件夹<button class="btn" id="chooseFolder">选择文件夹</button><button class="btn" id="clearFolder" disabled>清除授权</button></div><small id="rootPath">尚未授权</small><p>默认不授权任何目录。选择后助手可列出这里的文件；发送文件内容给模型前会询问。清除授权不会删除文件。</p></div>
    <p id="settingsStatus" role="status"></p><div class="dialog-actions"><button class="btn primary" id="saveSettings">保存设置</button></div></dialog>
    <section id="assistantPanel" hidden aria-label="AI 助手"><p id="assistantStatus" role="status">正在读取本书对话…</p>
    <details class="assistant-shortcuts"><summary>常用提问与操作</summary><div class="chips"><button class="chip quick">和我聊聊这本书里主角的选择</button><button class="chip quick">检查全书多余符号</button><button class="chip quick">清理全书多余符号</button><button class="chip quick">检查全书 HTML 标签</button><button class="chip quick">列出本书角色和已保存的外貌设定</button><button class="chip quick">把刚才确定的角色外貌和提示词保存到对应档案</button><button class="chip quick">查看本书的目录、书签和配图数量</button><button class="chip quick">规划适合配图的位置</button><button class="chip quick">列出工作文件夹里的文件</button><button class="chip quick">把当前故事导出成 HTML</button></div></details>
    <div class="chat-log" id="chatLog" role="log" aria-label="本书助手对话"></div>
    <div class="chat-compose"><textarea class="text-field" id="chatInput" rows="3" maxlength="20000" aria-label="给助手的消息" placeholder="输入给助手的消息…"></textarea><button class="btn primary" id="sendChat">发送</button></div><div class="assistant-actions"><button class="btn" id="clearChat">清空对话</button></div></section>`);
  async function run(action, args) {
    if (!api) throw Error('请通过 npm start 启动桌面应用；浏览器中仅展示界面');
    const usesTextPositions=['bookJob.run','console.retry','drawing.generate','image.redraw','image.quickRedraw','image.batchRun'].includes(action)
      ||action==='tool'&&['plan_illustrations','generate_illustration'].includes(args?.name);
    if(usesTextPositions||['story.switch','story.remove','import.commit','image.locate'].includes(action))await window.flushDocumentEditor?.();
    return api.invoke(action, args);
  }
  const report = e => toast(e.message || String(e));
  const savedCredential = {apiKey:false,naiKey:false};
  for(const id of Object.keys(savedCredential)){
    const row=document.createElement('div');row.className='credential-state';
    const status=document.createElement('span');status.id=id+'State';status.setAttribute('role','status');
    const change=document.createElement('button');change.className='btn';change.id=id+'Change';change.textContent='更换密钥';
    change.onclick=()=>{savedCredential[id]=false;el(id).readOnly=false;el(id).value='';status.textContent='填写新密钥后保存；留空保留原配置';el(id).focus();};
    row.append(status,change);el(id).after(row);
  }
  function syncCredentials(){
    for(const [id,hasKey] of [['apiKey',state?.config?.hasKey],['naiKey',state?.drawing?.hasKey]]){
      savedCredential[id]=!!hasKey;el(id).readOnly=!!hasKey;el(id).value=hasKey?'••••••••••••••••':'';
      el(id+'State').textContent=hasKey?'✓ 已配置，可直接使用，无需再次输入':'尚未配置';el(id+'Change').hidden=!hasKey;
    }
  }
  const credentialValue=id=>savedCredential[id]?'':el(id).value;
  const localUI=LocalModelUI.create({run,getState:()=>state,onState:s=>{setState(s);renderStory();},notify:toast});
  function showSettings() {
    const c = state?.config;
    el('assistantRoundLimit').value=c?.assistantRoundLimit??32;
    if (c) { el('baseUrl').value = c.baseUrl; el('globalPrompt').value = c.globalPrompt; el('assistantPrompt').value = c.assistantPrompt || ''; el('apiKey').placeholder = c.hasKey ? '已保存密钥；留空则保留' : '输入 API Key'; el('manualModel').value = c.model; if(c.model){if(![...el('modelSelect').options].some(o=>o.value===c.model))el('modelSelect').add(new Option(c.model,c.model));el('modelSelect').value=c.model;} }
    el('rootPath').textContent = state?.root || '尚未授权';
    el('clearFolder').disabled = !state?.root;
    el('naiUrl').value=state?.drawing?.baseUrl||'https://image.novelai.net';el('naiKey').placeholder=state?.drawing?.hasKey?'已保存 Token；留空保留':'输入 NovelAI API Token';
    el('naiStatus').textContent=drawingUI?.accountLabel(state?.account)||'尚未检测';
    el('settingsStatus').textContent=(state?.configurationIssues||[]).join('\n');
    syncCredentials();
    localUI.fill();
    el('settingsDialog').showModal();
  }
  el('settingsNav').onclick = showSettings;
  el('settingsClose').onclick = () => el('settingsDialog').close();
  const assistantChat = AssistantChatUI.create({run, api, getState:()=>state, notify:toast});
  async function saveSettings() {
    const assistantRoundLimit=el('assistantRoundLimit').valueAsNumber;
    if(!Number.isInteger(assistantRoundLimit)||!el('assistantRoundLimit').checkValidity()){
      el('assistantRoundLimit').focus();
      throw Error('助手每条消息的调用上限请填写 1–128 的整数');
    }
    const clearing=[el('clearKey').checked?'大模型密钥':null,el('clearNaiKey').checked?'NovelAI 绘图密钥':null].filter(Boolean);
    if(clearing.length&&!window.confirm('确认清除 '+clearing.join(' 和 ')+'？\n清除后将无法使用对应服务，需要重新填写密钥。其他连接不会被清除。')){el('clearKey').checked=false;el('clearNaiKey').checked=false;throw Error('已取消清除，原连接设置保留');}
    setState(await run('settings.save', { provider:localUI.provider(),local:localUI.value(),baseUrl: el('baseUrl').value, apiKey: credentialValue('apiKey'), clearKey: el('clearKey').checked, model: el('manualModel').value.trim() || el('modelSelect').value, globalPrompt: el('globalPrompt').value, assistantPrompt: el('assistantPrompt').value, assistantRoundLimit, drawing:{baseUrl:el('naiUrl').value.trim()||'https://image.novelai.net',apiKey:credentialValue('naiKey'),clearKey:el('clearNaiKey').checked} }));
    el('naiKey').value='';el('clearNaiKey').checked=false;drawingUI?.sync();
    el('apiKey').value = ''; el('clearKey').checked = false; el('settingsStatus').textContent = '设置已保存到本机。';
    syncCredentials();
  }
  el('saveSettings').onclick = async () => { try { await saveSettings(); toast('模型与提示词已保存'); } catch(e) { el('settingsStatus').textContent = e.message; } };
  el('fetchModels').onclick = async () => {
    el('fetchModels').disabled = true; el('settingsStatus').textContent = '正在连接模型服务…';
    try { await saveSettings(); const models = await run('models'); el('modelSelect').replaceChildren(...models.map(id => new Option(id, id))); if (models.includes(state.config.model)) el('modelSelect').value = state.config.model; el('settingsStatus').textContent = `已获取 ${models.length} 个模型，请选择并保存。`; }
    catch(e) { el('settingsStatus').textContent = e.message; } finally { el('fetchModels').disabled = false; }
  };
  el('modelSelect').onchange = () => { el('manualModel').value = ''; };
  el('testModel').onclick=async()=>{el('testModel').disabled=true;try{await saveSettings();el('settingsStatus').textContent='正在检测与场景识别相同的流式请求…';const result=await run('model.test');el('settingsStatus').textContent=`连接成功 · ${result.model} 已返回有效响应（场景识别同一路径）`;}catch(e){el('settingsStatus').textContent=e.message;}finally{el('testModel').disabled=false;}};
  el('testNai').onclick=async()=>{el('testNai').disabled=true;el('naiStatus').textContent='正在检测…';try{await saveSettings();setState(await run('drawing.account'));el('naiStatus').textContent=drawingUI.accountLabel(state.account);drawingUI.sync();}catch(e){el('naiStatus').textContent=e.message;}finally{el('testNai').disabled=false;}};
  el('chooseFolder').onclick = async () => { try { setState(await run('folder')); el('rootPath').textContent = state.root || '尚未授权';el('clearFolder').disabled=!state.root; } catch(e) { report(e); } };
  el('clearFolder').onclick = async () => { el('clearFolder').disabled=true;try { setState(await run('folder.clear'));el('rootPath').textContent=state.root||'尚未授权';toast('已清除助手文件夹授权，原文件未删除'); } catch(e){report(e);}finally{el('clearFolder').disabled=!state?.root;} };
  let documentEditor,characterReviewUI,readerUI,drawingUI,workbenchUI,bookFilesUI,bookJobsUI,bookCoverUI,appShell,readerSignature='';
  function renderStory() {assistantChat.sync();const key=JSON.stringify([state.story.id,state.story.title,state.story.contentRevision,state.story.bookmarks,state.rules,state.bookRules,state.globalRules,state.useGlobalRules,state.story.images.map(i=>[i.id,i.afterId,i.offset,i.pending,i.deletedAt])]);if(key!==readerSignature&&!documentEditor?.isEditing(state.story.id)){readerSignature=key;readerUI?.update(state);}documentEditor?.sync();drawingUI?.sync();workbenchUI?.update();bookJobsUI?.update();bookCoverUI?.update();appShell?.update();characterReviewUI?.update();}
  if (!api) {
    el('assistantNav').onclick=()=>toast('请在花间序桌面版打开 AI 助手');
    return;
  }
  api.onState?.(s=>{setState(s);renderStory();});
  api.onBusy?.((busy,tasks)=>{
    if(!state||!rememberTasks(tasks))return;
    setState(state);
    workbenchUI?.updateBatch();
    if(!busy)characterReviewUI?.update();
  });
  api.onBookJob?.(({tasks})=>{
    if(!state||!rememberTasks(tasks))return;
    const wasBusy=state.busy,wasDrawBlocked=DrawingWorkflow.blocked(state);
    setState(state);
    bookJobsUI?.syncConcurrency?.(state);
    if(wasBusy!==state.busy||wasDrawBlocked!==DrawingWorkflow.blocked(state))drawingUI?.sync();
  });
  ConsoleUI.create({run,api,getState:()=>state,notify:toast});
  ImageEditorUI.create({run,getState:()=>state,onState:setState,render:renderStory,notify:toast});
  document.querySelector('.demo').textContent = '桌面开发版 · 本地工作空间';
  document.querySelector('.prototype').textContent = 'v0.2';
  document.querySelector('.profile small').textContent = '桌面开发版';
  document.querySelector('.session-box').innerHTML='<span>♧</span><div><strong>本地工作空间</strong>当前故事与规则自动保存在本机。支持插入本地图片并导出为一个 HTML 文件。</div>';
  readerUI=ReaderUI.create({run,onState:setState,notify:toast});
  documentEditor=window.DocumentEditorUI?.create({run,getState:()=>state,render:renderStory,notify:toast});
  const importStory=()=>bookFilesUI.choose();
  ['importTop','importSide','libraryImport'].forEach(id=>el(id).onclick=importStory);
  drawingUI=DrawingUI.create({run,api,getState:()=>state,onState:setState,render:renderStory,notify:toast});
  workbenchUI=WorkbenchUI.create({run,api,getState:()=>state,onState:setState,render:renderStory,notify:toast});
  bookFilesUI=BookFilesUI.create({run,getState:()=>state,onState:setState,render:renderStory,notify:toast,onNewBook:id=>{
    if(appShell?.workspace)appShell.workspace.open('reader');else appShell?.show('read');
    documentEditor?.open(id);
  }});
  bookJobsUI=window.BookJobsUI?.create({run,api,getState:()=>state,onState:setState,render:renderStory,notify:toast});
  bookCoverUI=window.BookCoverUI?.create({run,getState:()=>state,onState:setState,render:renderStory,notify:toast});
  appShell=window.AppShellUI?.create({run,api,getState:()=>state,onState:setState,render:renderStory,bookJobsUI,workbenchUI,notify:toast});
  if(appShell)appShell.workspace=workbenchUI.enableWorkspace?.({host:appShell.workspaceHost,readerNode:appShell.readerNode,taskNode:appShell.taskNode,onReveal:()=>appShell.show('read')});
  document.head.insertAdjacentHTML('beforeend','<link rel="stylesheet" href="reader-views.css"><link rel="stylesheet" href="book-cover-ui.css"><link rel="stylesheet" href="workbench-layout.css"><link rel="stylesheet" href="app-shell.css">');
  characterReviewUI=CharacterReviewUI.create({run,getState:()=>state,onState:setState,render:renderStory,notify:toast});
  api.onBatchRedraw?.(job=>{
    if(!state)return;
    state.batchRedraw=job;
    workbenchUI?.updateBatch();
    appShell?.update();
  });
  api.onImageLocation?.(value=>{setState(value.state);renderStory();readerUI.locateImage(value.imageId);});
  api.onPick?.(value=>document.dispatchEvent(new CustomEvent(value.imageId?'hanama:pick-image-position':'hanama:pick-insertion',{detail:value})));
  api.onSelection?.(value=>document.dispatchEvent(new CustomEvent('hanama:illustration-selection',{detail:value})));
  document.addEventListener('hanama:illustration-selection',e=>{if(!e.detail.remote)run('selection.send',e.detail).catch(report);});
  document.querySelectorAll('dialog').forEach(dialog=>{let outsideDown=false;const outside=e=>{const r=dialog.getBoundingClientRect();return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;};dialog.addEventListener('pointerdown',e=>{outsideDown=e.target===dialog&&outside(e)});dialog.addEventListener('pointerup',e=>{if(outsideDown&&e.target===dialog&&outside(e))dialog.close();outsideDown=false;});});
  el('exportPreview').textContent='导出 HTML 文件';
  document.querySelector('#export .note').textContent='当前已实现单文件 HTML 导出；EPUB / PDF 待开发。';
  document.querySelectorAll('input[name=format]').forEach(r=>{r.disabled=r.value!=='HTML'});
  el('exportName').disabled=true;
  document.querySelectorAll('#export input[type=checkbox]').forEach(c=>c.disabled=true);
  el('exportPreview').onclick=async()=>{try{const result=await run('tool',{name:'export_story'});if(result.result.saved)toast('故事已导出到 '+result.result.saved)}catch(e){report(e)}};
  window.StartupUI?.stage(30,'正在读取上次保存的书籍');
  requestAnimationFrame(()=>setTimeout(()=>run('state').then(async s=>{setState(s);window.StartupUI?.stage(65,'正在排版正文与恢复阅读位置');renderStory();if(new URLSearchParams(location.search).has('panel'))window.StartupUI?.ready();}).catch(e=>{window.StartupUI?.fail(e);report(e);}),0));
})();
