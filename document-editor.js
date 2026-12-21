window.DocumentEditorUI = {
  create({run,getState,render,notify}) {
    const reader=document.getElementById('reader');
    const panelName=new URLSearchParams(location.search).get('panel');
    if(panelName && panelName!=='reader')return;
    const openButton=document.createElement('button');
    openButton.id='editDocument';openButton.textContent='编辑正文';
    openButton.className='edit-document-button';openButton.title='直接修改本地书稿';
    reader.querySelector('.view-switch').prepend(openButton);
    const readerBind=document.createElement('button');
    readerBind.id='readerBindClean';readerBind.className='btn';readerBind.type='button';
    readerBind.textContent='另存净稿并继续编辑';
    (reader.querySelector('.story-heading p')||reader.querySelector('.view-switch')).after(readerBind);
    const panel=document.createElement('section');
    panel.id='documentEditor';panel.hidden=true;
    panel.innerHTML=`<header class="document-bar">
      <button class="btn" id="closeDocumentEditor" type="button">← 返回阅读</button>
      <span class="document-status" role="status" data-status></span>
      <button class="btn" type="button" data-save title="Ctrl+S">保存</button>
      <button class="btn" type="button" id="documentSaveAs" title="导出独立的 TXT 或图文 HTML 文件">导出副本…</button>
    </header>
    <section class="document-binding" aria-label="主稿文件">
      <div id="documentBindingStatus" role="status"></div>
      <button class="btn" type="button" id="editorBindClean">另存净稿并继续编辑</button>
    </section>
    <div class="document-find" hidden><label>查找 <input type="search" aria-label="查找书稿文字"></label><button class="btn" data-next>下一个</button><button class="btn" data-end-find>关闭查找</button></div>
    <div class="document-paper"><h2 data-title></h2><textarea id="documentBody" aria-label="编辑书稿正文" spellcheck="false" autocomplete="off"></textarea></div>
    <footer><span data-length></span><button class="btn" type="button" id="restoreDocumentVersion" hidden>恢复转换前版本…</button><div class="document-recovery" hidden><button class="btn" data-save-draft>另存草稿…</button><button class="btn" data-reload>重新载入已保存版本</button></div></footer>`;
    document.getElementById('readingView').append(panel);
    const $=selector=>panel.querySelector(selector);
    const field=$('#documentBody'),status=$('[data-status]'),reload=$('[data-reload]'),recovery=$('.document-recovery');
    let session=null,opening=false,leaving=false,fileOperation=false,requestedBook=null,timer=null,composition=false,before=null;
    const dirty=s=>s.version!==s.saved;
    function showStatus(message,error=false){
      status.textContent=message;status.classList.toggle('error',error);
      recovery.hidden=!error||!session||!dirty(session);
    }
    function count(){ $('[data-length]').textContent=field.textLength.toLocaleString()+' 字符'; }
    function fileStatus(s,doc){
      if(doc){
        for(const key of ['isManuscript','canRestore','cleanFile']){
          if(Object.hasOwn(doc,key))s[key]=doc[key];
        }
      }
      const file=s.cleanFile,notice=$('#documentBindingStatus');
      notice.textContent=file?.issue?'书架主稿已保留，文件同步失败：'+file.issue+' · '+file.path
        :file?.path?'主稿自动同步至 '+file.path
        :s.isManuscript?'主稿已保存在书架。可另存为 TXT 并同步后续修改。'
        :'当前显示净稿。首次保存修改或另存净稿时，会将它设为主稿，并保留转换前版本。';
      notice.classList.toggle('error',!!file?.issue);
      $('#editorBindClean').textContent=file?.path?'更换同步文件…':'另存净稿并继续编辑';
      $('#restoreDocumentVersion').hidden=!s.canRestore;
    }
    function queueSave(){
      clearTimeout(timer);
      if(!composition)timer=setTimeout(()=>flush().catch(()=>{}),850);
    }
    function recordChange(s,event){
      const b=before;before=null;
      if(!s.changes||!b||composition||!['insertText','insertLineBreak','insertFromPaste','deleteByCut','deleteContentBackward','deleteContentForward'].includes(event.inputType)){
        s.changes=null;return;
      }
      let {from,to}=b;
      const delta=field.textLength-b.length;
      if(delta<0 && from===to){
        if(event.inputType==='deleteContentBackward')from+=delta;
        else if(event.inputType==='deleteContentForward')to-=delta;
      }
      const end=to+delta;
      if(from<0||end<from||field.selectionStart!==end||field.selectionEnd!==end){s.changes=null;return;}
      s.changes.push({from,to,text:end===from?'':event.inputType==='insertText'&&event.data?.length===end-from?event.data:field.value.slice(from,end)});
    }
    field.addEventListener('beforeinput',()=>{before={from:field.selectionStart,to:field.selectionEnd,length:field.textLength};});
    field.addEventListener('input',event=>{
      if(!session)return;
      recordChange(session,event);session.version++;showStatus('待保存');count();queueSave();
    });
    field.addEventListener('compositionstart',()=>{composition=true;clearTimeout(timer);});
    field.addEventListener('compositionend',()=>{composition=false;queueSave();sync();});
    // The assistant can be in another window. Only inspect or flush the book
    // it will edit, including uncommitted IME input and an in-flight save.
    window.hasDocumentDraft=id=>!!session&&session.id===id&&
      (dirty(session)||!!session.writing||composition||fileOperation||leaving);
    async function flush(storyId){
      const s=session;
      if(!s||(storyId!==undefined&&storyId!==s.id))return;
      if(storyId!==undefined&&(fileOperation||leaving))throw Error('书稿正在保存或切换，请稍后发送消息');
      if(composition&&(dirty(s)||storyId!==undefined))throw Error('请先完成输入法选字，再保存书稿');
      clearTimeout(timer);
      if(s.writing){
        await s.writing;
        if(session===s)return flush(storyId);
        return;
      }
      if(!dirty(s))return;
      const version=s.version,changes=s.changes;
      const payload={storyId:s.id,revision:s.revision,text:field.value};
      if(changes)payload.changes=changes;
      s.changes=[];showStatus('正在保存…');
      s.writing=(async()=>{
        try{
          const result=await run('document.save',payload);
          s.revision=result.revision;s.saved=version;
          if(session===s){fileStatus(s,result);showStatus(dirty(s)?'待保存':'已保存到本机');}
        }catch(error){
          s.changes=null;
          if(session===s)showStatus(error.message||'保存失败，请重试',true);
          throw error;
        }finally{s.writing=null;}
      })();
      await s.writing;
      if(session===s&&dirty(s))return flush(storyId);
      if(session===s)sync();
    }
    window.flushDocumentEditor=flush;
    function hide(){
      const previous=session;
      clearTimeout(timer);session=null;composition=false;before=null;
      reader.classList.remove('editing-document');panel.hidden=true;field.value='';
      if(previous?.id===getState()?.story.id)reader.scrollTop=previous.readingTop;
      $('.document-find').hidden=true;render();document.dispatchEvent(new Event('hanama:workspace-visible'));
    }
    async function leave(){
      if(!session||leaving)return;
      leaving=true;field.readOnly=true;
      try{await flush();hide();openButton.focus({preventScroll:true});}
      catch(error){notify(error.message);}
      finally{leaving=false;field.readOnly=false;}
    }
    const changeKey=book=>JSON.stringify([book?.contentRevision||0,book?.messages.length||0,getState()?.rules]);
    function load(s,doc){
      s.revision=doc.revision;s.version=0;s.saved=0;s.changes=[];field.value=doc.text;
      fileStatus(s,doc);
      $('[data-title]').textContent=doc.title;count();showStatus(s.isManuscript?'已保存到本机':'净稿预览');
    }
    async function open(id=getState()?.story.id,initialDoc=null){
      if(!id)return;
      requestedBook=id;if(opening)return;
      if(session?.id===id){field.focus();return;}
      opening=true;
      try{
        if(session){field.readOnly=true;await flush();hide();}
        const seen=changeKey(getState()?.story);
        const doc=initialDoc||await run('document.read',{storyId:id});
        if(getState()?.story.id!==id||requestedBook!==id)return;
        session={id,seen,writing:null,readingTop:reader.scrollTop};load(session,doc);
        window.flushReadingPosition?.();
        document.getElementById('selectionMenu').hidden=true;
        reader.classList.add('editing-document');panel.hidden=false;
        reader.scrollTop=0;field.focus({preventScroll:true});sync();
      }catch(error){notify(error.message);}
      finally{field.readOnly=false;opening=false;if(requestedBook!==id&&requestedBook===getState()?.story.id)open(requestedBook);}
    }
    openButton.onclick=()=>open();
    async function actOnFile(restore=false){
      if(fileOperation||opening||leaving)return;
      const s=session,id=s?.id||getState()?.story.id;if(!id)return;
      if(restore&&!window.confirm('恢复转换前的正文、图片位置和整理设置？转换后的正文修改将被替换，同步 TXT 会保留在原位置并停止同步。需要保留当前主稿时，请先导出副本。'))return;
      fileOperation=true;field.readOnly=true;
      const controls=[readerBind,openButton,$('#editorBindClean'),$('#restoreDocumentVersion'),$('#closeDocumentEditor'),$('#documentSaveAs'),$('[data-save]')];
      for(const control of controls)control.disabled=true;
      try{
        if(s)await flush();
        if(s!==session||getState()?.story.id!==id)return;
        const rev=s?.revision??(await run('document.read',{storyId:id})).revision;
        const result=restore?await run('document.restore',{storyId:id,revision:rev,confirm:true}):
          await run('document.bindClean',{storyId:id,revision:rev});
        if(result.canceled)return;
        if(session===s&&getState()?.story.id===id){
          if(s){
            // Keeping the same text preserves the caret and native undo stack after binding.
            if(!restore&&field.value===result.text){s.revision=result.revision;fileStatus(s,result);}
            else load(s,result);
            showStatus(restore?'已恢复。回到阅读页可查看「完整原文」。':'已保存到本机');
          }else await open(id,result);
        }
        if(!restore)notify('净稿已保存到 '+result.filePath);
      }catch(error){notify(error.message);}
      finally{
        fileOperation=false;field.readOnly=false;for(const control of controls)control.disabled=false;
        sync();
      }
    }
    readerBind.onclick=()=>getState()?.story.cleanFile?.path?open():actOnFile();
    $('#editorBindClean').onclick=()=>actOnFile();
    $('#restoreDocumentVersion').onclick=()=>actOnFile(true);
    $('#closeDocumentEditor').onclick=leave;
    $('[data-save]').onclick=()=>flush().catch(error=>notify(error.message));
    $('#documentSaveAs').onclick=async event=>{
      const button=event.currentTarget,s=session;if(!s)return;
      button.disabled=true;field.readOnly=true;
      try{
        await flush();if(s!==session)return;
        const result=await run('document.saveAs',{storyId:s.id,revision:s.revision});
        if(!result.canceled)notify('已另存为 '+result.filePath);
      }catch(error){notify(error.message);}
      finally{button.disabled=false;field.readOnly=false;}
    };
    $('[data-save-draft]').onclick=async event=>{
      const button=event.currentTarget,s=session;if(!s)return;
      button.disabled=true;
      try{
        const result=await run('document.saveDraftAs',{storyId:s.id,title:$('[data-title]').textContent,text:field.value});
        if(!result.canceled)notify('草稿已另存为 '+result.filePath);
      }catch(error){notify(error.message);}
      finally{button.disabled=false;}
    };
    reload.onclick=async()=>{
      const s=session;if(!s||!window.confirm('放弃此窗口尚未保存的修改，并重新读取本机已保存的书稿？'))return;
      clearTimeout(timer);field.readOnly=true;
      try{
        if(s.writing)await s.writing.catch(()=>{});
        if(getState()?.story.id!==s.id){hide();return;}
        const seen=changeKey(getState()?.story),doc=await run('document.read',{storyId:s.id});
        if(session===s){s.seen=seen;load(s,doc);sync();}
      }catch(error){notify(error.message);}
      finally{field.readOnly=false;}
    };
    async function refreshClean(s,seen){
      s.refreshing=true;
      const revision=s.revision,version=s.version;
      try{
        const doc=await run('document.read',{storyId:s.id});
        if(session!==s||getState()?.story.id!==s.id||dirty(s)||s.writing||composition||
            version!==s.version||revision!==s.revision||changeKey(getState().story)!==seen)return;
        s.seen=seen;
        fileStatus(s,doc);
        if(doc.revision===revision)return;
        const start=field.selectionStart,end=field.selectionEnd,direction=field.selectionDirection,
              top=field.scrollTop,left=field.scrollLeft;
        s.revision=doc.revision;field.value=doc.text;
        field.setSelectionRange(start,end,direction);
        field.scrollTop=top;field.scrollLeft=left;count();showStatus('已载入最新正文');
      }catch(error){if(session===s&&!dirty(s))showStatus(error.message);}
      finally{
        s.refreshing=false;
        if(session===s&&changeKey(getState()?.story)!==seen)sync();
      }
    }
    function sync(){
      const book=getState()?.story;openButton.disabled=readerBind.disabled=fileOperation||!book?.messages.length;
      const file=book?.cleanFile;
      readerBind.textContent=file?.issue?'净稿同步已暂停 · 查看':file?.path?'继续编辑净稿':'另存净稿并继续编辑';
      readerBind.title=file?.issue||file?.path||'保存为新的 TXT 文件，后续修改自动同步';
      readerBind.classList.toggle('sync-error',!!file?.issue);
      if(!session||!book)return;
      if(session.id===book.id){
        $('[data-title]').textContent=book.title;
        if(Object.hasOwn(book,'cleanFile'))fileStatus(session,book);
        const seen=changeKey(book);
        if(session.seen!==seen&&!dirty(session)&&!composition&&!fileOperation&&!session.writing&&!session.refreshing)refreshClean(session,seen);
        return;
      }
      if(!dirty(session)&&!session.writing){hide();return;}
      showStatus('阅读中的书已切换，当前草稿属于「'+$('[data-title]').textContent+'」',true);
    }
    const search=$('.document-find'),query=search.querySelector('input');
    function find(back){
      const text=field.value,needle=query.value;if(!needle)return;
      let pos;
      if(back){
        pos=field.selectionStart>0?text.lastIndexOf(needle,field.selectionStart-1):-1;
        if(pos<0)pos=text.lastIndexOf(needle);
      }else{
        pos=text.indexOf(needle,field.selectionEnd);if(pos<0)pos=text.indexOf(needle);
      }
      if(pos<0){notify('书稿中没有找到这段文字');return;}
      field.focus();field.setSelectionRange(pos,pos+needle.length);
    }
    $('[data-next]').onclick=()=>find(false);
    $('[data-end-find]').onclick=()=>{search.hidden=true;field.focus();};
    panel.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      const key=event.key.toLowerCase(),mod=event.ctrlKey||event.metaKey;
      if(mod&&key==='s'){event.preventDefault();event.stopPropagation();(event.shiftKey?$('#documentSaveAs'):$('[data-save]')).click();}
      else if(mod&&key==='f'){event.preventDefault();event.stopPropagation();search.hidden=false;query.focus();query.select();}
      else if(key==='enter'&&(event.target===query||event.target===field&&!search.hidden&&mod)){event.preventDefault();find(event.shiftKey);}
      else if(key==='escape'&&!search.hidden){event.preventDefault();event.stopPropagation();$('[data-end-find]').click();}
    });
    return {open,sync,isEditing:id=>session?.id===id};
  }
};
