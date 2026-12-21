(()=>{const $=id=>document.getElementById(id),invoke=(a,v)=>window.hanama.invoke(a,v);document.addEventListener('DOMContentLoaded',()=>{
 const box=document.createElement('section');box.className='rule-card';box.innerHTML='<b>图片存储</b><p id="imageStoragePath"></p><button class="btn" id="chooseImageStorage">选择图片保存文件夹</button><p class="note">现有图片会复制到新目录；旧目录副本暂保留。图片在图库回收站可永久删除。</p>';$('settingsStatus').before(box);$('chooseImageStorage').onclick=async()=>{try{const s=await invoke('images.directory');$('imageStoragePath').textContent=s.imageDirectory;}catch(e){$('imageStoragePath').textContent=e.message;}};window.hanama.onState(s=>$('imageStoragePath').textContent=s.imageDirectory||'');invoke('state').then(s=>$('imageStoragePath').textContent=s.imageDirectory||'');
 const dialog=document.createElement('dialog');dialog.className='large-dialog';dialog.id='textEditDialog';dialog.innerHTML='<h2>修改正文</h2><p>保存才替换原文，留空可删除选中文字。正文改变后，旧自动化任务需要重新建立。</p><textarea id="editTextDraft" class="text-field" rows="9" maxlength="30000"></textarea><label class="field-label">给 AI 的修改要求<input id="editTextInstruction" class="text-field" maxlength="2000" placeholder="例如：删去重复句子，保留原意"></label><button class="btn" id="editTextAI">让 AI 修改</button><button class="btn" id="editTextClear">清空选中文字</button><p id="editTextStatus"></p><div class="dialog-actions"><button class="btn" id="editTextCancel">取消</button><button class="btn primary" id="editTextSave">保存替换</button></div>';document.body.append(dialog);let selected,resolve,working=false;
 window.editSelectedText=async choice=>{const raw=await invoke('text.selection',choice);selected={...choice,text:raw.original};$('editTextDraft').value=raw.original;$('editTextStatus').textContent='';dialog.showModal();return new Promise(r=>resolve=r);};dialog.onclose=()=>{resolve?.(null);resolve=null;};$('editTextCancel').onclick=()=>dialog.close();$('editTextClear').onclick=()=>$('editTextDraft').value='';
 $('editTextAI').onclick=async()=>{if(working)return;working=true;$('editTextAI').disabled=true;const target=selected,before=$('editTextDraft').value;try{const r=await invoke('text.rewrite',{...target,instruction:$('editTextInstruction').value});if(dialog.open&&target===selected&&$('editTextDraft').value===before){$('editTextDraft').value=r.replacement;$('editTextStatus').textContent='修改稿已填入，请核对后保存。';}}catch(e){$('editTextStatus').textContent=e.message;}finally{working=false;$('editTextAI').disabled=false;}};
 $('editTextSave').onclick=async()=>{try{const s=await invoke('text.edit',{...selected,original:selected.text,replacement:$('editTextDraft').value});const done=resolve;resolve=null;dialog.close();done?.(s);}catch(e){$('editTextStatus').textContent=e.message;}};
 function renameBook({id,title}){
  const d=document.createElement('dialog');
  d.innerHTML='<form><h2>修改书名</h2><label class="field-label">书架显示名称<input class="text-field" maxlength="200" required autofocus></label><p>已单独设置的封面标题会保留。</p><p role="status"></p><div class="dialog-actions"><button class="btn" type="button">取消</button><button class="btn primary">保存书名</button></div></form>';
  const input=d.querySelector('input'),save=d.querySelector('.primary');
  input.value=title;d.querySelector('[type=button]').onclick=()=>d.close();
  d.querySelector('form').onsubmit=async event=>{
   event.preventDefault();if(save.disabled)return;save.disabled=true;
   try{await invoke('story.rename',{storyId:id,title:input.value});d.close();}
   catch(e){d.querySelector('[role=status]').textContent=e.message;save.disabled=false;}
  };
  d.onclose=()=>d.remove();document.body.append(d);d.showModal();input.select();
 }
 document.addEventListener('hanama:rename-book',event=>renameBook(event.detail));
 const rename=document.createElement('button');rename.textContent='修改书名';rename.className='btn';
 rename.onclick=async()=>{const {story}=await invoke('state');renameBook(story);};
 const undo=document.createElement('button');undo.className='btn';undo.textContent='撤销正文修改';undo.onclick=async()=>{const s=await invoke('state');invoke('text.undo',{storyId:s.story.id}).catch(e=>alert(e.message));};document.querySelector('.read-controls').append(rename,undo);
});})();
