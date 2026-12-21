window.WorkbenchUI={create({run,api,getState,onState,render,notify}){
 const $=id=>document.getElementById(id),host=$('paint'),childPanel=new URLSearchParams(location.search).get('panel');let layout;try{layout=JSON.parse(localStorage.getItem('hanama.panels.v2')||'{}');}catch{layout={};}const panes=new Map();let workspaceManager=null;
 const bar=document.createElement('div');bar.className='workbench-launcher';bar.innerHTML='<div class="studio-intro"><strong>AI 插画</strong><details class="studio-menu"><summary>面板与布局</summary><div id="studioLaunchers"></div><button class="btn wide" id="studioReset">恢复默认布局</button></details></div><p>选取内容 → 确认画面 → 生成</p>';host.prepend(bar);
 function range(first,last){const start=$(first),end=$(last),nodes=[];let at=start;while(at){nodes.push(at);if(at===end)break;at=at.nextSibling;}return nodes;}
 // Group existing live controls; moving DOM preserves values, selection and event handlers.
 const planningNodes=range('openPaintConsole','scenePlans');
 const positionStart=host.querySelector('.rule-result');positionStart.id='imagePositionLabel';
 const promptNodes=[];for(let at=positionStart;at;at=at.nextSibling){promptNodes.push(at);if(at===$('negativePrompt'))break;}
 const parameterNodes=[];for(let at=$('drawingModel').previousElementSibling;at;at=at.nextSibling){parameterNodes.push(at);if(at.classList?.contains('drawing-quote'))break;}
 const generateNodes=range('createIllustration','drawingStatus');const auto=$('autoInsertImage').closest('label');generateNodes.unshift(auto);
 const legacy=document.createElement('div');legacy.className='legacy-preview';for(const id of ['previewImage','generationResult','previewActions'])legacy.append($(id));host.append(legacy);
 const gallery=GalleryUI.create({run,getState,onState,render,notify});
 const tags=TagLibraryUI.create({run,api,getState,notify});
 const groups=[['planning','场景拆分','选定范围 → 自动拆分画面',planningNodes],['prompts','提示词与生成','选择场景 → 编辑 → 生成',[...promptNodes,...generateNodes]],['parameters','绘图参数','模型、分辨率与费用',parameterNodes],['gallery','图库','所有图片 · 拖到正文即可插入',[gallery.root]]];
 if($('characterProfiles'))groups.splice(1,0,['characters','角色档案','固定设定 · 角色定稿图',[$('characterProfiles')]]);
 groups.push(['tags','本地词库','中英搜索 · 网站同步 · AI 参考',[tags.root]]);
 const assistant=$('assistantPanel');
 groups.push(['assistant','AI 助手','', [assistant]]);
 assistant.hidden=false;
 $('assistantNav').onclick=()=>open('assistant');
 for(const [id,title,subtitle,nodes] of groups){const pane=document.createElement('section');pane.className='studio-pane';pane.dataset.workbench=id;pane.id='studio-'+id;pane.innerHTML=`<header class="studio-head"><div><strong>${title}</strong><small>${subtitle}</small></div><div class="studio-window-actions"><button class="btn float-pane" title="移到主窗口内，可拖动和缩放">窗口内悬浮</button><button class="btn pop-pane" title="弹出独立桌面窗口，可移到其他屏幕">独立窗口 ↗</button><button class="btn close-pane" title="隐藏面板，可从左侧导航或面板菜单重新打开">隐藏面板</button></div></header><div class="studio-content"></div>`;pane.querySelector('.studio-content').append(...nodes);
 const corner=document.createElement('div');corner.className='float-resize';corner.title='拖动调整悬浮面板大小';pane.append(corner);let resizing=null;
 corner.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();const r=pane.getBoundingClientRect();resizing={x:e.clientX,y:e.clientY,w:r.width,h:r.height};corner.setPointerCapture(e.pointerId);};
 corner.onpointermove=e=>{if(!resizing)return;pane.style.width=Math.min(innerWidth,Math.max(330,resizing.w+e.clientX-resizing.x))+'px';pane.style.height=Math.min(innerHeight,Math.max(250,resizing.h+e.clientY-resizing.y))+'px';};
 corner.onpointerup=corner.onpointercancel=corner.onlostpointercapture=()=>{if(!resizing)return;resizing=null;const r=pane.getBoundingClientRect();persist(id,{w:r.width,h:r.height});};host.append(pane);panes.set(id,pane);
 const launch=document.createElement('button');launch.className='btn';launch.textContent=title;launch.dataset.openPanel=id;launch.onclick=()=>open(id);$('studioLaunchers').append(launch);
 pane.querySelector('.float-pane').onclick=()=>setMode(id,'float');pane.querySelector('.pop-pane').onclick=()=>pop(id);pane.querySelector('.close-pane').onclick=()=>{pane.hidden=true;persist(id,{hidden:true});};drag(pane,id);
 }
 // The old headline is superseded by the workbench launcher.
 for(const node of [...host.children])if(![bar,legacy,...panes.values()].includes(node))node.hidden=true;
 const dock=document.createElement('div');dock.id='galleryDock';document.querySelector('.app').append(dock);dock.append(panes.get('gallery'));
 const resize=document.createElement('div');resize.id='galleryDockResize';resize.tabIndex=0;resize.setAttribute('role','separator');resize.setAttribute('aria-orientation','horizontal');resize.setAttribute('aria-label','调整图库高度');resize.title='上下拖动调整图库高度；双击恢复默认；方向键微调';resize.innerHTML='<span></span>';dock.prepend(resize);
 let dockDrag=null;
 const defaultHeight=()=>Math.min(250,Math.max(180,innerHeight*.25));
 function sizeDock(value,save=false){const max=Math.max(120,innerHeight-260),height=Math.round(Math.max(120,Math.min(max,Number(value)||defaultHeight())));dock.style.setProperty('--gallery-dock-height',height+'px');resize.setAttribute('aria-valuemin','120');resize.setAttribute('aria-valuemax',String(max));resize.setAttribute('aria-valuenow',String(height));if(save)persist('gallery',{dockHeight:height});}
 sizeDock(layout.gallery?.dockHeight);
 resize.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();dockDrag={y:e.clientY,height:dock.getBoundingClientRect().height};resize.setPointerCapture(e.pointerId);document.body.classList.add('resizing-gallery');};
 resize.onpointermove=e=>{if(dockDrag)sizeDock(dockDrag.height+dockDrag.y-e.clientY);};
 const finishResize=()=>{if(!dockDrag)return;dockDrag=null;document.body.classList.remove('resizing-gallery');sizeDock(parseFloat(dock.style.getPropertyValue('--gallery-dock-height')),true);};
 resize.onpointerup=resize.onpointercancel=resize.onlostpointercapture=finishResize;
 resize.ondblclick=()=>sizeDock(defaultHeight(),true);resize.onkeydown=e=>{if(['ArrowUp','ArrowDown','Home'].includes(e.key)){e.preventDefault();sizeDock(e.key==='Home'?defaultHeight():dock.getBoundingClientRect().height+(e.key==='ArrowUp'?20:-20),true);}};
 window.addEventListener('resize',()=>sizeDock(layout.gallery?.dockHeight));
 function syncDock(){if(workspaceManager){dock.hidden=true;document.body.classList.remove('gallery-docked');return;}const p=panes.get('gallery');dock.hidden=!!childPanel||p.hidden||p.parentElement!==dock;document.body.classList.toggle('gallery-docked',!dock.hidden);}
 const nav=document.createElement('button');nav.className='nav';nav.id='galleryNav';nav.innerHTML='<span>▧</span> 图库';$('consoleNav').after(nav);nav.onclick=()=>open('gallery');
 const tagNav=document.createElement('button');tagNav.className='nav';tagNav.id='tagLibraryNav';tagNav.innerHTML='<span>⌕</span> 本地词库';nav.after(tagNav);tagNav.onclick=()=>document.dispatchEvent(new Event('hanama:open-tags'));
 function persist(id,change){if(childPanel)return;layout[id]={...layout[id],...change};localStorage.setItem('hanama.panels.v2',JSON.stringify(layout));syncDock();}
 function raise(pane,id){pane.style.zIndex=String((layout[id]?.pinned?10000:0)+ ++z);}
 function setMode(id,mode){if(workspaceManager){workspaceManager.mode(id,mode);return;}const pane=panes.get(id);pane.hidden=false;pane.classList.toggle('floating',mode==='float');syncModeButtons(pane,mode);if(mode==='float'){document.body.append(pane);const box=layout[id]||{};pane.style.left=Math.max(0,Math.min(box.x??Math.max(20,innerWidth-560),innerWidth-340))+'px';pane.style.top=Math.max(0,Math.min(box.y??110,innerHeight-250))+'px';pane.style.width=Math.min(box.w??460,innerWidth-24)+'px';pane.style.height=Math.min(box.h??620,innerHeight-32)+'px';raise(pane,id);}else{(id==='gallery'?dock:host).append(pane);pane.removeAttribute('style');}persist(id,{mode,hidden:false});}
 function syncModeButtons(pane,mode){const floating=mode==='float';pane.querySelector('.float-pane').hidden=floating;const dockButton=pane.querySelector('.dock-pane');if(dockButton)dockButton.hidden=!floating;const quick=pane.querySelector('.quick-dock');if(quick)quick.hidden=!floating;const pin=pane.querySelector('.pin-pane');if(pin){pin.disabled=!floating;pin.title=floating?'保持在其他应用内面板上方':'仅在窗口内悬浮时可置顶';}pane.dataset.mode=floating?'floating':'docked';}
 function open(id){if(workspaceManager){workspaceManager.open(id);return;}if(childPanel&&id!==childPanel){run('panel.open',{id}).catch(e=>notify(e.message));return;}const pane=panes.get(id);if(!pane)return;pane.hidden=false;if(pane.classList.contains('floating'))raise(pane,id);else if(id!=='gallery'){panel('paint');pane.scrollIntoView({block:'nearest'});}persist(id,{hidden:false});syncDock();}
 async function pop(id){try{await run('panel.open',{id});if(!childPanel&&!workspaceManager){panes.get(id).hidden=true;persist(id,{hidden:true});}}catch(e){notify(e.message);}}
 let z=170;function drag(pane,id){const head=pane.querySelector('.studio-head');let moving=null;head.onpointerdown=e=>{if(childPanel||e.target.closest('button,details'))return;if(!pane.classList.contains('floating'))return;const r=pane.getBoundingClientRect();moving={x:e.clientX,y:e.clientY,left:r.left,top:r.top};head.setPointerCapture(e.pointerId);raise(pane,id);};head.onpointermove=e=>{if(!moving)return;pane.style.left=Math.max(0,Math.min(innerWidth-80,moving.left+e.clientX-moving.x))+'px';pane.style.top=Math.max(0,Math.min(innerHeight-50,moving.top+e.clientY-moving.y))+'px';};head.onpointerup=()=>{if(!moving)return;moving=null;const r=pane.getBoundingClientRect();persist(id,{x:r.x,y:r.y});};new ResizeObserver(()=>{if(pane.classList.contains('floating')&&!pane.hidden){const r=pane.getBoundingClientRect();persist(id,{w:r.width,h:r.height});}}).observe(pane);}
 $('studioReset').onclick=()=>{layout={};sizeDock(defaultHeight());localStorage.removeItem('hanama.panels.v2');for(const id of panes.keys()){setMode(id,'dock');const pane=panes.get(id);pane.hidden=['characters','parameters','tags','assistant'].includes(id);const pin=pane.querySelector('.pin-pane');if(pin){pin.textContent='面板置顶';pin.setAttribute('aria-pressed','false');}persist(id,{hidden:pane.hidden});}syncDock();};
 for(const [id,pane] of panes){const hidden=layout[id]?.hidden??['characters','parameters','tags','assistant'].includes(id);if(!childPanel&&layout[id]?.mode==='float')setMode(id,'float');if(!childPanel&&hidden){pane.hidden=true;persist(id,{hidden:true});}}
 if(childPanel){document.body.classList.add('panel-window');document.title='花间序 · '+(groups.find(g=>g[0]===childPanel)?.[1]||({reader:'阅读',rules:'屏蔽规则',export:'导出'}[childPanel])||'控制台');let pane=childPanel==='console'?$('modelConsole'):panes.get(childPanel);if(['reader','rules','export'].includes(childPanel)){pane=document.createElement('section');pane.className='studio-pane';pane.innerHTML='<header class="studio-head"><strong></strong><div class="studio-window-actions"></div></header><div class="studio-content"></div>';pane.querySelector('strong').textContent={reader:'阅读',rules:'屏蔽规则',export:'导出'}[childPanel];const content=$(childPanel);content.hidden=false;content.classList.remove('panel');pane.querySelector('.studio-content').append(content);if(childPanel==='reader'){document.body.classList.add('native-reader-window');pane.classList.add('native-reader');const library=content.querySelector('#libraryView'),reading=content.querySelector('#readingView');if(library)library.hidden=true;if(reading)reading.hidden=false;}};if(pane){document.body.append(pane);pane.hidden=false;pane.classList.add('native-pane');const back=document.createElement('button');back.className='btn';back.textContent='停靠回主窗口';back.title='关闭独立窗口，将面板放回主窗口的固定位置';back.onclick=()=>run('panel.close');if(childPanel==='console')pane.querySelector('.console-heading').append(back);else{pane.querySelector('.studio-window-actions').replaceChildren(back);}}}
 // Keep everyday controls visible; expose detailed editing only on demand.
 function fold(title,nodes,id){const details=document.createElement('details');details.className='studio-fold';if(id)details.id=id;const summary=document.createElement('summary');summary.textContent=title;nodes[0].before(details);details.append(summary,...nodes);return details;}
 const cast=$('characterCast');const promptDetails=fold('调整提示词与插入位置',promptNodes.filter(n=>n!==cast),'promptDetails');promptDetails.append(auto);
 const castDetails=cast?fold('出场角色 · 自动带入',[cast],'castDetails'):null;
 const quote=document.querySelector('.drawing-quote');$('createIllustration').before(quote);
 const current=document.createElement('p');current.id='currentSceneSummary';current.className='studio-current-scene';promptDetails.before(current);
 const shortcuts=document.createElement('div');shortcuts.className='studio-quick';shortcuts.innerHTML='<button class="btn" id="openDrawingParameters">绘图设置</button><button class="btn" id="openStudioCharacters">角色档案</button>';quote.before(shortcuts);
 $('openDrawingParameters').onclick=()=>open('parameters');$('openStudioCharacters').onclick=()=>open('characters');
 const tagShortcut=document.createElement('button');tagShortcut.className='btn';tagShortcut.textContent='查词库';tagShortcut.onclick=()=>document.dispatchEvent(new Event('hanama:open-tags'));shortcuts.append(tagShortcut);
 const batch=$('sceneChunk').closest('.drawing-grid'),note=batch.nextElementSibling?.nextElementSibling;fold('拆分数量与批次设置',[batch,...(note?[note]:[])]);
 const scopeDetails=fold('选择内容范围',[$('sceneScope').closest('.scope-card')],'planningScopeDetails');
 const excerpt=document.createElement('p');excerpt.className='studio-source-excerpt';scopeDetails.after(excerpt);
 function updateScope(){const mode=$('sceneScope'),from=$('scopeFrom'),to=$('scopeTo');let title=mode.selectedOptions[0]?.textContent||'选择内容';if(['chapters','messages'].includes(mode.value))title+=` ${Number(from.value)+1}–${Number(to.value)+1}`;scopeDetails.querySelector('summary').textContent=title+' · '+$('scopeSummary').textContent.split(' · ')[0];excerpt.textContent=mode.value==='selection'?$('sourceText').value.slice(0,100):'只处理指定范围；也可以直接选中文字来配图。';}
 new MutationObserver(updateScope).observe($('scopeSummary'),{childList:true,characterData:true,subtree:true});
 $('sourceText').rows=2;$('openPaintConsole').classList.remove('wide');$('openPaintConsole').textContent='控制台';if(childPanel!=='planning')shortcuts.append($('openPaintConsole'));
 $('generateBtn').textContent='自动识别画面与提示词';panes.get('planning').querySelector('.studio-head strong').textContent='画面方案';panes.get('prompts').querySelector('.studio-head strong').textContent='生成插画';
 for(const [id,pane] of panes){if(pane.classList.contains('native-pane'))continue;
  const actions=pane.querySelector('.studio-window-actions'),menu=document.createElement('details');menu.className='studio-menu pane-menu';const summary=document.createElement('summary');summary.textContent='布局 ▾';summary.setAttribute('aria-label','面板布局选项');actions.before(menu);menu.append(summary,actions);
  const dockButton=document.createElement('button');dockButton.className='btn dock-pane';dockButton.textContent=id==='gallery'?'停靠到底部':'停靠到右侧';dockButton.onclick=()=>setMode(id,'dock');actions.prepend(dockButton);
  const quick=document.createElement('button');quick.className='btn quick-dock';quick.textContent='停靠';quick.title=dockButton.textContent;quick.onclick=()=>setMode(id,'dock');menu.before(quick);
  const pin=document.createElement('button');pin.className='btn pin-pane';const show=()=>{pin.textContent=layout[id]?.pinned?'取消面板置顶':'面板置顶';pin.setAttribute('aria-pressed',String(!!layout[id]?.pinned));};show();
  pin.onclick=()=>{if(!pane.classList.contains('floating'))return;persist(id,{pinned:!layout[id]?.pinned});raise(pane,id);show();};actions.append(pin);syncModeButtons(pane,pane.classList.contains('floating')?'float':'dock');
  actions.addEventListener('click',()=>menu.open=false);
 }
 if(childPanel){const native=document.querySelector('.native-pane');if(native){const pin=document.createElement('button');pin.className='btn native-pin';pin.textContent='置顶窗口';pin.setAttribute('aria-pressed','false');const pinKey='hanama.window-pin.'+childPanel;
  const show=result=>{pin.textContent=result.pinned?'已置顶 · 取消':'置顶窗口';pin.setAttribute('aria-pressed',String(result.pinned));localStorage.setItem(pinKey,String(result.pinned));};
  pin.onclick=async()=>{pin.disabled=true;try{show(await run('panel.pin',{pinned:pin.getAttribute('aria-pressed')!=='true'}));}catch(e){notify(e.message);}finally{pin.disabled=false;}};
  (native.querySelector('.studio-window-actions')||native.querySelector('.console-heading')).prepend(pin);run('panel.pin',localStorage.getItem(pinKey)==='true'?{pinned:true}:{}).then(show).catch(e=>notify(e.message));
 }}
 document.addEventListener('pointerdown',e=>{document.querySelectorAll('.pane-menu[open]').forEach(menu=>{if(!menu.contains(e.target))menu.open=false;});});
 syncDock();
 api.onPanelClosed?.(id=>{if(!childPanel){if(id==='console')document.dispatchEvent(new Event('hanama:open-console'));else if(workspaceManager)workspaceManager.closeNative(id);else {setMode(id,'dock');open(id);}}});
 const consolePop=document.createElement('button');consolePop.className='btn';consolePop.textContent='独立窗口 ↗';consolePop.onclick=()=>run('panel.open',{id:'console'}).catch(e=>notify(e.message));$('modelConsole').querySelector('.console-heading').append(consolePop);
 if(childPanel){for(const [event,image] of [['hanama:pick-image-position',true],['hanama:pick-insertion',false]])document.addEventListener(event,e=>run('position.pick',image?e.detail:{storyId:getState().story.id}).catch(err=>notify(err.message)));}
 document.addEventListener('hanama:illustration-selection',()=>{if(!childPanel){panel('paint');open('planning');}});
 document.addEventListener('hanama:open-characters',()=>open('characters'));
 document.addEventListener('hanama:open-tags',()=>open('tags'));
 function updateSummary(){const s=getState();if(!s)return;const scene=s.story.plan?.find(p=>p.prompt===$('promptText').value);current.textContent=scene?.reason||($('promptText').value.trim()?'提示词已就绪，可以直接生成。':'先选中文字，或识别章节中的画面。');if(castDetails){const names=[...document.querySelectorAll('#castChoices input:checked')].map(n=>n.parentElement.textContent.trim());castDetails.querySelector('summary').textContent='出场角色 · '+(names.join('、')||'自动识别后带入');}}
 document.addEventListener('hanama:open-prompts',()=>{open('prompts');updateSummary();});document.addEventListener('hanama:open-gallery',()=>open('gallery'));document.addEventListener('hanama:cast-changed',updateSummary);
 const saveStatus=document.createElement('button');saveStatus.className='save-indicator';saveStatus.id='saveIndicator';saveStatus.textContent='自动保存已启用';saveStatus.title='图片、位置、规则和场景均自动保存';document.querySelector('.top-actions').prepend(saveStatus);
 api.onSave?.(e=>{saveStatus.dataset.status=e.status;saveStatus.textContent=e.status==='saving'?'正在保存…':e.status==='waiting'?'任务结束并保存后关闭':e.status==='error'?e.error:'已自动保存 · '+new Date(e.time).toLocaleTimeString();});
 const bookPicker=document.createElement('nav');bookPicker.id='savedBooks';bookPicker.className='sidebar-books';bookPicker.setAttribute('aria-label','我的藏书，点击继续阅读');document.querySelector('.book').replaceWith(bookPicker);document.querySelector('.side-label').textContent='我的藏书';
 const grid=document.querySelector('.library-grid'),importCard=$('libraryImport');let bookSignature='';
 async function switchBook(id){try{window.flushReadingPosition?.();await window.flushDrawingDraft?.();if(id!==getState().story.id){onState(await run('story.switch',{id}));render();}else $('readNav').click();}catch(e){notify(e.message);}}
 const bookOrder=[];
 function updateBooks(s){const books=[...(s.story.messages.length?[{id:s.story.id,title:s.story.title,messageCount:s.story.messages.length}]:[]),...(s.books||[]).filter(b=>b.id!==s.story.id)];const key=JSON.stringify(books);if(key===bookSignature)return;bookSignature=key;
  bookPicker.replaceChildren();bookPicker.dataset.currentBookId=s.story.id;grid.replaceChildren();
  for(const b of books)if(!bookOrder.includes(b.id))bookOrder.push(b.id);
  for(const b of [...books].sort((a,b)=>bookOrder.indexOf(a.id)-bookOrder.indexOf(b.id))){
   const button=document.createElement('button');button.type='button';button.className='sidebar-book';button.dataset.bookId=b.id;button.title=b.title;button.setAttribute('aria-current',String(b.id===s.story.id));button.onclick=()=>switchBook(b.id);
   const cover=document.createElement('span');cover.className='sidebar-book-cover';cover.setAttribute('aria-hidden','true');cover.textContent=Array.from(b.title.trim()).slice(0,2).join('')||'书';
   const info=document.createElement('span');info.className='sidebar-book-info';const title=document.createElement('span');title.className='sidebar-book-title';title.textContent=b.title;const status=document.createElement('small');status.textContent=`${b.messageCount??0} 条消息${b.id===s.story.id?' · 阅读中':''}`;info.append(title,status);button.append(cover,info);const entry=document.createElement('div');entry.className='sidebar-book-entry';const files=document.createElement('button');files.className='sidebar-book-files';files.textContent='···';files.title='文件信息与追加文件';files.setAttribute('aria-label',b.title+'的文件信息');files.onclick=()=>document.dispatchEvent(new CustomEvent('hanama:book-files',{detail:{id:b.id}}));entry.append(button,files);bookPicker.append(entry);
  }
  if(!books.length){const empty=document.createElement('p');empty.className='sidebar-books-empty';empty.textContent='导入的书会一本本保存在这里';bookPicker.append(empty);}
  for(const b of books){const card=document.createElement('article');card.className='library-card';card.dataset.bookId=b.id;const cover=document.createElement('div');cover.className='mini-cover';cover.textContent=b.title;const title=document.createElement('h2');title.textContent=b.title;const note=document.createElement('p');note.textContent=`${b.messageCount??0} 条消息 · ${b.id===s.story.id?'正在阅读':'已保存在本机'}`;const resume=document.createElement('button');resume.className='btn'+(b.id===s.story.id?' primary':'');resume.textContent='继续阅读 →';if(b.id===s.story.id)resume.id='resumeBtn';resume.onclick=()=>switchBook(b.id);const files=document.createElement('button');files.className='btn book-files-link';files.textContent='文件信息 / 追加';files.onclick=()=>document.dispatchEvent(new CustomEvent('hanama:book-files',{detail:{id:b.id}}));const rename=document.createElement('button');rename.className='btn book-rename-link';rename.textContent='修改书名';rename.onclick=()=>document.dispatchEvent(new CustomEvent('hanama:rename-book',{detail:{id:b.id,title:b.title}}));card.append(cover,title,note,resume,rename,files);grid.append(card);}
  for(const card of grid.querySelectorAll('.library-card')){const b=books.find(b=>b.id===card.dataset.bookId);const remove=document.createElement('button');remove.className='btn book-remove-link';remove.textContent='移出书架';remove.onclick=()=>document.dispatchEvent(new CustomEvent('hanama:remove-book',{detail:{id:b.id,title:b.title}}));card.append(remove);}
  grid.append(importCard);const count=document.querySelector('#libraryNav .count');if(count)count.textContent=books.length;
 }
 if(childPanel==='reader'){
  const originalPanel=window.panel,rulePane=$('rules'),ruleHome=document.createComment('native-reader-rule-home'),ruleDialog=document.createElement('dialog');rulePane.before(ruleHome);ruleDialog.id='nativeReaderRules';ruleDialog.className='large-dialog native-reader-rules';
  const ruleHead=document.createElement('div');ruleHead.className='dialog-heading';const title=document.createElement('h2');title.textContent='屏蔽规则';const close=document.createElement('button');close.className='btn';close.textContent='返回阅读';close.onclick=()=>ruleDialog.close();ruleHead.append(title,close);ruleDialog.append(ruleHead);document.body.append(ruleDialog);
  ruleDialog.addEventListener('close',()=>{ruleHome.after(rulePane);rulePane.hidden=true;});
  window.panel=function(id){if(id==='rules'){rulePane.hidden=false;ruleDialog.append(rulePane);if(!ruleDialog.open)ruleDialog.showModal();return;}if(['paint','export'].includes(id)){run('panel.open',{id:id==='paint'?'planning':id}).catch(e=>notify(e.message));return;}return originalPanel(id);};
 }
 function enableWorkspace({host:workspaceHost,readerNode,taskNode,onReveal}){if(childPanel||workspaceManager||!window.WorkbenchLayout)return workspaceManager;
 const entries=[{id:'reader',title:'正文',node:readerNode,pop:true},...groups.map(([id,title])=>({id,title,node:panes.get(id),pop:true})),{id:'rules',title:'屏蔽规则',node:$('rules'),pop:true},{id:'export',title:'导出',node:$('export'),pop:true}];
 if(taskNode)entries.push({id:'tasks',title:'任务',node:taskNode,pop:false});
 workspaceManager=WorkbenchLayout.create({host:workspaceHost,panels:entries.filter(e=>e.node),notify,onReveal,pop});
 dock.hidden=true;document.body.classList.remove('gallery-docked');bar.hidden=true;
 const originalPanel=window.panel;window.panel=function(id){if(['rules','export'].includes(id)){workspaceManager.open(id);return;}if(id==='paint'){onReveal?.();return;}return originalPanel(id);};
 return workspaceManager;
 }
 return {enableWorkspace,updateBatch:gallery.updateBatch,update(){gallery.update();const s=getState();if(!s)return;updateBooks(s);updateSummary();if(s.saveError){saveStatus.dataset.status='error';saveStatus.textContent=s.saveError;}else if(s.savedAt){saveStatus.dataset.status='saved';saveStatus.textContent='已自动保存 · '+new Date(s.savedAt).toLocaleTimeString();}},open};
}};
