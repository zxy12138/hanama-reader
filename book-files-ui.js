window.BookFilesUI={create({run,getState,onState,render,notify,onNewBook}){
 const $=id=>document.getElementById(id),dialog=$('importDialog');let draft=null,order=[],importing=false,decoding=false,reviewing=false,review=null;
 const size=n=>n==null?'未知':n<1024*1024?(n/1024).toFixed(1)+' KB':(n/1024/1024).toFixed(2)+' MB';
 dialog.classList.add('large-dialog');dialog.innerHTML='<div class="dialog-heading"><h2>导入与合并书籍</h2><button class="btn" id="cancelBookImport">取消</button></div><p>按下面的顺序拼接；完全相同的文件自动跳过，部分重复的章节保留。原文件不会被修改。</p><label class="field-label">导入方式<select class="text-field" id="bookImportMode"><option value="new">合并为一本新书</option><option value="append">追加到当前书末尾</option></select></label><label class="field-label" id="bookTitleLabel">书名<input class="text-field" id="bookImportTitle" maxlength="200"></label><p id="bookImportTarget"></p><div id="bookImportFiles"></div><p id="bookImportStatus" role="status"></p><div class="dialog-actions"><button class="btn primary" id="confirmBookImport">确认导入</button></div>';
 const info=document.createElement('dialog');info.id='bookFilesDialog';info.className='large-dialog';info.innerHTML='<div class="dialog-heading"><h2 id="bookFilesTitle">书籍文件</h2><button class="btn" id="closeBookFiles">关闭</button></div><p id="bookFilesSummary"></p><div id="bookFilesList"></div><div class="dialog-actions"><button class="btn primary" id="appendBookFiles">追加文件到这本书</button></div>';document.body.append(info);
 dialog.querySelector('p').textContent='正文将复制到书架。导入多个文件时，按下列顺序拼接，完全相同的文件只导入一次。';
 $('bookImportFiles').insertAdjacentHTML('afterend','<div class="import-dedup-actions"><button class="btn" id="reviewImportDuplicates">检查合并后的重复内容</button><span id="importDedupStatus">未检查，部分重复内容将保留</span></div>');
 info.querySelector('.dialog-actions').insertAdjacentHTML('afterbegin','<button class="btn" id="removeBook">移出书架</button><button class="btn" id="checkBookDuplicates">检查重复内容</button><button class="btn" id="undoBookDuplicates">撤销本书全部去重</button>');
 function invalidateReview(){review=null;$('importDedupStatus').textContent='顺序或选项已变化，请重新检查；未确认的内容将保留';}
 dialog.addEventListener('change',e=>{if(e.target.matches('#bookImportMode,#bookImportTitle'))invalidateReview();});$('bookImportTitle').addEventListener('input',invalidateReview);
 $('reviewImportDuplicates').onclick=async()=>{
  if(!draft||decoding||importing||reviewing)return;
  const token=draft.token;
  reviewing=true;review=null;
  dialog.querySelectorAll('button,input,select').forEach(n=>n.disabled=true);
  $('importDedupStatus').textContent='正在检查重复内容…';
  try{
   const data=await run('import.review',{token,order,mode:$('bookImportMode').value,title:$('bookImportTitle').value,storyId:getState().story.id});
   if(draft?.token!==token||!dialog.open)return;
   const ids=await window.reviewBookDuplicates(data,true);
   if(ids!==null){review={token:data.token,ids};$('importDedupStatus').textContent='合并时隐藏 '+ids.length+' 组已确认重复内容，可撤销';}
   else $('importDedupStatus').textContent='已取消检查，导入时保留全部正文';
  }catch(e){$('importDedupStatus').textContent=e.message;}
  finally{
   reviewing=false;dialog.querySelectorAll('button,input,select').forEach(n=>n.disabled=false);
   if(draft)fileRows();
  }
 };
 function mode(){const append=$('bookImportMode').value==='append';$('bookTitleLabel').hidden=append;$('bookImportTarget').textContent=append?'追加到「'+getState().story.title+'」，保留已有图片、规则与阅读位置。':'导入后即可直接编辑书稿，也可以随时返回阅读。';}
 function fileRows(){const list=$('bookImportFiles');list.replaceChildren();order.forEach((index,position)=>{const f=draft.files[index],row=document.createElement('div');row.className='book-file-row';const text=document.createElement('div');const name=document.createElement('strong');name.textContent=(position+1)+'. '+f.name;const detail=document.createElement('small');detail.textContent=size(f.size)+' · '+f.messageCount+' 条消息';text.append(name,detail);
 const label=document.createElement('label');label.className='field-label';label.textContent='文本编码';const encoding=document.createElement('select');encoding.className='text-field';encoding.dataset.fileEncoding=index;for(const [v,t] of [['auto','自动识别'],['utf-8','UTF-8'],['gb18030','GB18030 / GBK / GB2312'],['utf-16le','UTF-16 LE'],['utf-16be','UTF-16 BE'],['big5','Big5（繁体中文）']])encoding.add(new Option(t,v));encoding.value=f.encodingDetected?'auto':f.encoding;encoding.disabled=importing||decoding;label.append(encoding);const status=document.createElement('small');status.textContent=f.error?'读取失败：'+f.error:'当前编码：'+f.encoding+(f.encodingWarning?' · '+f.encodingWarning:'');const preview=document.createElement('pre');preview.className='book-encoding-preview';preview.textContent=f.preview||'暂无可读预览';text.append(label,status,preview);
 encoding.onchange=async()=>{if(decoding)return;const token=draft.token,chosen=encoding.value;decoding=true;fileRows();try{const updated=await run('import.encoding',{token,index,encoding:chosen});if(draft?.token===token){draft.files[index]=updated;invalidateReview();}}catch(e){notify(e.message);}finally{decoding=false;if(draft)fileRows();}};
 const controls=document.createElement('div');for(const [label,delta] of [['上移',-1],['下移',1]]){const b=document.createElement('button');b.className='btn';b.textContent=label;b.disabled=importing||decoding||position+delta<0||position+delta>=order.length;b.onclick=()=>{[order[position],order[position+delta]]=[order[position+delta],order[position]];invalidateReview();fileRows();};controls.append(b);}row.append(text,controls);list.append(row);});$('confirmBookImport').disabled=importing||decoding||draft.files.some(f=>f.error);$('reviewImportDuplicates').disabled=importing||decoding||draft.files.some(f=>f.error);}
 async function choose(preferred='new'){
  if(importing||decoding||reviewing)return;try{window.flushReadingPosition?.();await window.flushDrawingDraft?.();notify('正在读取所选文件…');const selected=await run('import.prepare');if(selected.canceled)return;draft=selected;review=null;$('importDedupStatus').textContent='未检查，部分重复内容将保留';order=draft.files.map(f=>f.index);$('bookImportMode').value=preferred;$('bookImportMode').querySelector('[value=append]').disabled=!getState().story.messages.length;$('bookImportTitle').value=draft.files[0].title;$('bookImportStatus').textContent='每个文件支持 64 MB，合并后总大小最多 128 MB。';mode();fileRows();dialog.showModal();}catch(e){notify(e.message);}
 }
 $('bookImportMode').onchange=mode;$('cancelBookImport').onclick=()=>dialog.close();
 dialog.addEventListener('cancel',e=>{if(importing||reviewing)e.preventDefault();});dialog.addEventListener('close',()=>{if(!dialog.open&&draft&&!importing){run('import.discard',{token:draft.token}).catch(()=>{});draft=null;}});
 $('confirmBookImport').onclick=async()=>{if(!draft||importing||decoding||draft.files.some(f=>f.error))return;importing=true;dialog.querySelectorAll('button,input,select').forEach(n=>n.disabled=true);$('bookImportStatus').textContent='正在合并并保存，大文件可能需要一些时间…';try{const result=await run('import.commit',{token:draft.token,order,mode:$('bookImportMode').value,title:$('bookImportTitle').value,storyId:getState().story.id,reviewToken:review?.token,dedupIds:review?.ids});const openEditor=$('bookImportMode').value==='new';draft=null;onState(result.state);render();dialog.close();if(openEditor)onNewBook?.(result.state.story.id);notify(`已导入 ${result.added} 个文件${result.skipped?'，跳过 '+result.skipped+' 个重复文件':''}${result.dedup?.count?'，隐藏 '+result.dedup.count+' 组已确认重复内容':''}`);}catch(e){$('bookImportStatus').textContent=e.message;}finally{importing=false;dialog.querySelectorAll('button,input,select').forEach(n=>n.disabled=false);$('bookImportMode').querySelector('[value=append]').disabled=!getState().story.messages.length;if(draft)fileRows();}};
 let infoBook=null;
 async function showInfo(id){try{infoBook=await run('story.files',{id});$('bookFilesTitle').textContent=infoBook.title;$('bookFilesSummary').textContent=`${infoBook.messageCount} 条消息 · ${infoBook.files.length} 个源文件`;const list=$('bookFilesList');list.replaceChildren();
 if(infoBook.manuscript&&infoBook.files.length){
   const note=document.createElement('p');note.textContent='以下为导入记录。新增章节可通过「追加文件到这本书」写入净稿。';list.append(note);
 }else if(infoBook.files.some(f=>/\.jsonl?$/i.test(f.path))){
   const label=document.createElement('label'),toggle=document.createElement('input');
   toggle.type='checkbox';toggle.checked=infoBook.liveChat;
   const bookId=infoBook.id;
   toggle.onchange=async()=>{toggle.disabled=true;try{await run('story.liveChat',{id:bookId,enabled:toggle.checked});}catch(e){toggle.checked=!toggle.checked;notify(e.message);}finally{toggle.disabled=false;}};
   label.append(toggle,' 阅读时自动追加酒馆新消息');list.append(label);
 }
 if(!infoBook.files.length){const p=document.createElement('p');p.textContent='这本书没有已关联的来源文件，正文保存在书架中。';list.append(p);}infoBook.files.forEach((f,index)=>{const row=document.createElement('section');row.className='book-file-info';const name=document.createElement('strong');name.textContent=f.name;const location=document.createElement('input');location.className='text-field';location.readOnly=true;location.value=f.path;location.setAttribute('aria-label','源文件路径');location.onclick=()=>location.select();const detail=document.createElement('p');detail.textContent=`导入大小 ${size(f.size)} · 编码 ${f.encoding||'旧版未记录'} · 导入时修改时间 ${new Date(f.modifiedAt).toLocaleString()} · ${f.exists?'当前大小 '+size(f.currentSize)+' · 当前修改时间 '+new Date(f.currentModifiedAt).toLocaleString():f.missing?'源文件已移动或删除，已导入的正文仍可阅读':'暂时无法访问源文件，已保留来源记录'}`;const open=document.createElement('button');open.className='btn';open.textContent='打开所在目录';open.disabled=!f.exists;open.onclick=()=>run('story.reveal',{id,index}).catch(e=>notify(e.message));if(f.liveIssue)detail.textContent+=' · '+f.liveIssue;row.append(name,location,detail,open);
 if(f.missing){
  const forget=document.createElement('button');forget.className='btn';forget.textContent='移除来源';
  forget.title='仅移除这条失效的来源记录，书稿和插图仍保存在书架中';
  forget.onclick=async()=>{
   forget.disabled=true;
   try{
    await run('story.forgetSource',{id,index,path:f.path,contentId:f.contentId});
    if(info.open&&infoBook?.id===id)await showInfo(id);
    notify('已移除来源记录，书稿仍保存在书架中');
   }catch(error){forget.disabled=false;notify(error.message);}
  };
  row.append(forget);
 }
 list.append(row);});if(!info.open)info.showModal();}catch(e){notify(e.message);}}
 $('closeBookFiles').onclick=()=>info.close();$('appendBookFiles').onclick=async()=>{if(!infoBook)return;const id=infoBook.id;try{window.flushReadingPosition?.();await window.flushDrawingDraft?.();if(id!==getState().story.id){onState(await run('story.switch',{id}));render();}info.close();await choose('append');}catch(e){notify(e.message);}};
 document.addEventListener('hanama:book-files',e=>showInfo(e.detail.id));
 async function selectInfoBook(){window.flushReadingPosition?.();await window.flushDrawingDraft?.();if(infoBook.id!==getState().story.id){onState(await run('story.switch',{id:infoBook.id}));render();}}
 async function remove(id,title){if(!window.confirm(`将「${title}」移出书架？\n可从「已移除书籍」恢复。原文件、插图和阅读记录会保留。`))return;try{window.flushReadingPosition?.();await window.flushDrawingDraft?.();onState(await run('story.remove',{id}));render();info.close();notify('已移出书架，可从「已移除书籍」恢复');}catch(e){notify(e.message);}}
 $('removeBook').onclick=()=>infoBook&&remove(infoBook.id,infoBook.title);document.addEventListener('hanama:remove-book',e=>remove(e.detail.id,e.detail.title));
 $('checkBookDuplicates').onclick=async()=>{try{await selectInfoBook();const data=await run('dedup.scan',{storyId:infoBook.id}),ids=await window.reviewBookDuplicates(data);if(ids===null)return;const result=await run('dedup.apply',{storyId:infoBook.id,token:data.token,ids});onState(result.state);render();notify(`已隐藏 ${result.count} 组重复内容，原文保留`);}catch(e){notify(e.message);}};
 $('undoBookDuplicates').onclick=async()=>{if(!window.confirm('恢复本书所有已隐藏的重复内容？手动规则和 AI 优化保持不变。'))return;try{await selectInfoBook();onState(await run('dedup.undo',{storyId:infoBook.id}));render();notify('已撤销本书全部去重');}catch(e){notify(e.message);}};
 const removed=document.createElement('dialog');removed.id='removedBooksDialog';removed.className='large-dialog';removed.innerHTML='<div class="dialog-heading"><h2>已移除书籍</h2><button class="btn" id="closeRemovedBooks">关闭</button></div><p>可恢复到书架，或永久删除书籍记录。永久删除无法撤销；磁盘源文件和独立图库中的图片保留。</p><div id="removedBooksList"></div>';document.body.append(removed);
 async function showRemoved(){try{onState(await run('state'));const list=$('removedBooksList');list.replaceChildren();for(const b of getState().removedBooks||[]){const row=document.createElement('div');row.className='book-file-row';row.dataset.bookId=b.id;const title=document.createElement('strong');title.textContent=b.title;const button=document.createElement('button');button.className='btn restore-book';button.textContent='恢复到书架';button.onclick=async()=>{try{onState(await run('story.restore',{id:b.id}));render();showRemoved();}catch(e){notify(e.message);}};const remove=document.createElement('button');remove.className='btn delete-book-forever';remove.textContent='永久删除';remove.onclick=async()=>{if(!window.confirm(`永久删除「${b.title}」？\n这本书的正文存档、独立规则、插图排版和任务进度将被删除，无法恢复。\n磁盘源文件和独立图库图片保留。`))return;row.querySelectorAll('button').forEach(n=>n.disabled=true);try{onState(await run('story.delete',{id:b.id,confirm:true}));localStorage.removeItem('hanama.reading.'+b.id);render();await showRemoved();notify('书籍记录已永久删除，无法恢复');}catch(e){notify(e.message);row.querySelectorAll('button').forEach(n=>n.disabled=false);}};const actions=document.createElement('div');actions.className='removed-book-actions';actions.append(button,remove);row.append(title,actions);list.append(row);}if(!list.children.length)list.textContent='暂无已移除书籍';if(!removed.open)removed.showModal();}catch(e){notify(e.message);}}
 $('closeRemovedBooks').onclick=()=>removed.close();const recover=document.createElement('button');recover.className='nav';recover.id='removedBooksNav';recover.innerHTML='<span>↶</span>已移除书籍';$('importSide').after(recover);recover.onclick=showRemoved;
 const button=document.createElement('button');button.id='currentBookFiles';button.textContent='文件信息';button.onclick=()=>showInfo(getState().story.id);document.querySelector('.read-controls').append(button);
 return {choose};
}};
