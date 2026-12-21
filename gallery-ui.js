window.GalleryUI=(()=>{
 let services;
 function openPreview(src,caption,context){
  const dialog=document.createElement('dialog');
  dialog.className='gallery-lightbox';
  dialog.setAttribute('aria-label','插图预览');
  dialog.innerHTML=`
   <header class="lightbox-header">
    <strong></strong>
    <button type="button" class="btn" data-preview-close>关闭</button>
    <button type="button" class="btn" data-preview-size>原始尺寸</button>
   </header>
   <div class="lightbox-stage">
    <button type="button" class="lightbox-arrow" data-version-prev title="上一版（←）" aria-label="上一版" hidden>‹</button>
    <button type="button" class="lightbox-arrow" data-version-next title="下一版（→）" aria-label="下一版" hidden>›</button>
   </div>
   <footer class="lightbox-history" hidden>
    <div aria-live="polite" aria-atomic="true"><strong data-version-count></strong><small data-version-status></small></div>
    <button type="button" class="btn primary" data-version-use hidden>用此版替换正文</button>
   </footer>
   <p class="lightbox-feedback" role="status" hidden></p>`;
  const $=selector=>dialog.querySelector(selector);
  const close=$('[data-preview-close]'),size=$('[data-preview-size]'),title=$('header strong');
  const prev=$('[data-version-prev]'),next=$('[data-version-next]'),use=$('[data-version-use]');
  const feedback=$('.lightbox-feedback');
  close.onclick=()=>dialog.close();
  const viewport=document.createElement('div');
  viewport.className='lightbox-viewport';
  const image=document.createElement('img');
  image.src=src;image.alt=caption||'插图';image.draggable=false;
  title.textContent=image.alt;
  viewport.append(image);
  $('.lightbox-stage').prepend(viewport);
  size.onclick=()=>{
   const original=viewport.classList.toggle('original-size');
   size.textContent=original?'适应窗口':'原始尺寸';
   viewport.scrollTo(0,0);
  };
  let history,index=0,saving=false,loading=false;
  function report(text){feedback.textContent=text;feedback.hidden=!text;}
  function showVersion(position){
   if(!history||position<0||position>=history.versions.length)return;
   const versions=history.versions,version=versions[position];
   index=position;
   dialog.dataset.selectedId=version.id;dialog.dataset.currentId=history.currentImageId||'';
   dialog.dataset.revisionCount=String(versions.length);
   if(image.getAttribute('src')!==version.dataUrl)image.src=version.dataUrl;
   title.textContent=image.alt=version.caption||'插图';
   viewport.scrollTo(0,0);
   prev.hidden=next.hidden=versions.length<2;
   prev.disabled=saving||loading||position===0;next.disabled=saving||loading||position===versions.length-1;
   $('[data-version-count]').textContent=`第 ${position+1} / ${versions.length} 张 · 可查看的重绘 ${history.redrawCount} 张`;
   const currentIndex=versions.findIndex(v=>v.id===history.currentImageId);
   const placement=version.id===history.currentImageId?'正文正在使用此版':version.placedElsewhere?'此版已插在正文其他位置':currentIndex>=0?'正文使用第 '+(currentIndex+1)+' 张':'';
   $('[data-version-status]').textContent=[version.isOriginal?'原图':'重绘版',placement].filter(Boolean).join(' · ');
   $('footer').hidden=false;
   use.hidden=!history.currentImageId||versions.length<2;
   use.disabled=saving||loading||version.id===history.currentImageId||version.placedElsewhere===true;
   use.textContent=saving?'正在替换…':'用此版替换正文';
  }
  async function loadHistory(anchorId,selectedId){
   loading=true;if(history)showVersion(index);
   try{
    const result=await services.run('image.versions',{storyId:context.storyId,imageId:anchorId});
    if(!dialog.open)return;
    if(services.getState()?.story.id!==context.storyId){dialog.close();return;}
    history=result;
    const selected=result.versions.findIndex(v=>v.id===selectedId);
    if(result.versions.length)showVersion(selected<0?0:selected);
    else{dialog.dataset.currentId='';$('footer').hidden=prev.hidden=next.hidden=true;report('这张图已移除，可查看的版本为空。');}
   }catch(error){
    if(!dialog.open)return;
    history=null;dialog.dataset.currentId='';
    $('footer').hidden=prev.hidden=next.hidden=true;
    report('无法读取重绘记录。'+error.message);
   }finally{loading=false;if(dialog.open&&history)showVersion(index);}
  }
  const browse=step=>{if(!saving&&!loading&&history){report('');showVersion(index+step);}};
  prev.onclick=()=>browse(-1);next.onclick=()=>browse(1);
  dialog.addEventListener('keydown',event=>{
   if(!history||history.versions.length<2||event.altKey||event.metaKey||event.ctrlKey||!['ArrowLeft','ArrowRight'].includes(event.key))return;
   event.preventDefault();event.stopPropagation();browse(event.key==='ArrowLeft'?-1:1);
  });
  use.onclick=async()=>{
   if(!history||saving||loading||use.disabled)return;
   const version=history.versions[index],currentImageId=history.currentImageId;
   saving=true;report('');showVersion(index);
   try{
    const state=await services.run('image.useVersion',{storyId:context.storyId,currentImageId,versionId:version.id});
    if(services.getState()?.story.id!==context.storyId||state.story.id!==context.storyId){if(dialog.open)dialog.close();return;}
    services.onState(state);services.render();
    if(dialog.open){await loadHistory(version.id,version.id);if(history&&dialog.open)report('已替换正文配图。');}
   }catch(error){
    if(dialog.open){
     await loadHistory(currentImageId,version.id);
     // A different window may have replaced this slot during comparison.
     // Keep the surviving pictures browsable without retargeting a second click.
     if(history&&history.currentImageId!==currentImageId)history.currentImageId=null;
     if(dialog.open)report(error.message);
    }
   }finally{saving=false;if(dialog.open&&history)showVersion(index);}
  };
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.onclick=event=>{if(event.target===dialog)dialog.close();};
  document.body.append(dialog);dialog.showModal();
  if(context?.imageId&&context.storyId&&services)loadHistory(context.imageId,context.imageId);
 }
 return {openPreview,
 create({run,getState,onState,render,notify}){
 services={run,getState,onState,render};
 const root=document.createElement('div');root.id='galleryContent';root.innerHTML='<div class="gallery-toolbar"><input id="gallerySearch" class="text-field" placeholder="搜索图片标题、提示词…" aria-label="搜索图库"><select id="galleryFilter" class="text-field"><option value="all">全部图片</option><option value="current">当前故事</option><option value="pending">未插入当前故事</option><option value="trash">回收站</option></select></div><p id="gallerySummary" class="studio-note"></p><div id="galleryGrid" class="gallery-grid"></div><p class="studio-note">拖动缩略图到正文文字间即可插入。移除正文保留原图；删除进入回收站，可恢复。</p>';
 let signature='';const $=id=>root.querySelector('#'+id);async function action(name,args){try{onState(await run(name,args));render();}catch(e){notify(e.message);}}
 let clearing=false;const clearImages=document.createElement('button');clearImages.id='clearStoryImages';clearImages.className='btn';clearImages.textContent='清除本书全部配图';clearImages.title='一键移除当前书正文里的所有插图，图库原图保留，不受搜索和筛选影响';clearImages.disabled=true;
 root.querySelector('.gallery-toolbar').append(clearImages);
 clearImages.onclick=async()=>{
  const s=getState();if(clearing||!s?.story.id)return;clearing=true;clearImages.disabled=true;
  try{const result=await run('image.removeAll',{storyId:s.story.id});onState(result.state);render();notify(`已清除本书正文中的 ${result.removedCount} 张配图，原图保留在图库，可再次拖入正文。`);}
  catch(e){notify(e.message);}finally{clearing=false;update();}
 };
 const batch=GalleryBatchUI.create({root,run,getState,onState,render,notify});
 const layoutKey='hanama.gallery.layout.v1';
 $('gallerySummary').before(Object.assign(document.createElement('div'),{className:'gallery-layout',innerHTML:'<label>排列方式<select id="galleryColumns" class="text-field"><option value="0">按大小自动排列</option>'+Array.from({length:10},(_,i)=>`<option value="${i+1}">每行 ${i+1} 张</option>`).join('')+'</select></label><label>缩略图大小 <output id="gallerySizeLabel"></output><input id="gallerySize" type="range" min="100" max="400" step="10" value="180"></label>'}));
 function applyLayout(value){const columns=Math.min(10,Math.max(0,Math.round(Number(value?.columns)||0))),size=Math.min(400,Math.max(100,Math.round((Number(value?.size)||180)/10)*10));$('galleryColumns').value=String(columns);$('gallerySize').value=size;$('gallerySizeLabel').textContent=size+' px'+(columns?' · 调整图片高度':'');root.style.setProperty('--gallery-size',size+'px');root.style.setProperty('--gallery-columns',columns?`repeat(${columns}, minmax(0, 1fr))`:`repeat(auto-fill, minmax(min(100%, ${size}px), 1fr))`);}
 function readLayout(){try{return JSON.parse(localStorage.getItem(layoutKey));}catch{return {};}}
 function saveLayout(){const v={columns:Number($('galleryColumns').value),size:Number($('gallerySize').value)};applyLayout(v);try{localStorage.setItem(layoutKey,JSON.stringify(v));}catch{notify('图库显示设置暂时无法保存');}}
 applyLayout(readLayout());$('galleryColumns').onchange=saveLayout;$('gallerySize').oninput=saveLayout;window.addEventListener('storage',e=>{if(e.key===layoutKey)applyLayout(readLayout());});
 function update(){const s=getState();if(!s)return;const pictures=s.gallery||s.story.images||[],filter=$('galleryFilter').value,query=$('gallerySearch').value.trim().toLowerCase();const placed=StoryLayout.insertedImages(s.story);
 clearImages.disabled=clearing||placed.size===0;clearImages.textContent=clearing?'正在清除…':`清除本书全部配图${placed.size?'（'+placed.size+'）':''}`;
 const titles=new Map((s.books||[]).map(b=>[b.id,b.title]));titles.set(s.story.id,s.story.title);
 const attached=new Set(s.story.images.map(i=>i.id));
 const items=pictures.filter(i=>(filter==='trash'?!!i.deletedAt:!i.deletedAt)&&(filter!=='current'||i.sourceStoryId===s.story.id||attached.has(i.id))&&(filter!=='pending'||!placed.has(i.id))&&(!query||[i.caption,i.prompt,titles.get(i.sourceStoryId)??i.sourceTitle].join(' ').toLowerCase().includes(query))).reverse();
 batch.update(s,pictures,items);
 const key=JSON.stringify([s.story.id,items.map(i=>[i.id,i.caption,i.deletedAt,i.missing,i.kind,batch.selectable(i)]),[...placed.keys()],filter,query]);if(key===signature)return;signature=key;
 $('gallerySummary').textContent=`${items.length} 张图片 · ${placed.size} 张已插入当前故事`;$('galleryGrid').replaceChildren();
 for(const p of items){const card=document.createElement('article');card.className='gallery-card';card.dataset.galleryId=p.id;const img=document.createElement('img');img.src=p.dataUrl||'';img.alt=p.caption||'故事插图';img.loading='lazy';img.draggable=!p.deletedAt&&!p.missing;img.dataset.previewImage=p.id;if(!p.deletedAt&&!p.missing){img.tabIndex=0;img.setAttribute('role','button');img.title='点击编辑提示词 / 重绘';const edit=()=>document.dispatchEvent(new CustomEvent('hanama:edit-image',{detail:{imageId:p.id}}));img.onclick=edit;img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();edit();}};}const body=document.createElement('div');body.className='gallery-card-body';const title=document.createElement('b');title.textContent=p.caption||'故事插图';const note=document.createElement('small');note.textContent=p.missing?'原图文件缺失':p.deletedAt?'已移入回收站':placed.has(p.id)?'已插入当前故事 · 拖动可移动':'拖到文字间插入';const buttons=document.createElement('div');buttons.className='gallery-actions';const button=(text,fn)=>{const b=document.createElement('button');b.className='btn';b.textContent=text;b.onclick=fn;buttons.append(b);};
 if(p.deletedAt){button('恢复到图库',()=>action('image.restore',{imageId:p.id}));button('永久删除',()=>{if(confirm('永久删除此图片并释放对应文件占用？无法恢复；其他图片共用的文件会保留。'))action('image.purge',{imageId:p.id});});}else{
 if(!p.missing)button('放大',()=>openPreview(p.dataUrl,p.caption,p.kind==='cover'?null:{storyId:s.story.id,imageId:p.id}));
 button('定位正文',async()=>{try{await run('image.locate',{imageId:p.id});}catch(e){notify(e.message);}});buttons.lastElementChild.dataset.locateImage=p.id;buttons.lastElementChild.title='跳到图片在正文中的位置；优先定位当前书，未插入的图片会提示';
 button('点选插入',()=>document.dispatchEvent(new CustomEvent('hanama:pick-image-position',{detail:{storyId:s.story.id,imageId:p.id}})));
 if(!p.missing){button('重绘',()=>document.dispatchEvent(new CustomEvent('hanama:quick-redraw',{detail:{imageId:p.id}})));buttons.lastElementChild.dataset.quickRedraw=p.id;buttons.lastElementChild.title='沿用这张图的人设、衣服与画风，随机种子重绘；会调用 NovelAI，可能扣费。';}
 if(!p.missing)button('调整提示词',()=>document.dispatchEvent(new CustomEvent('hanama:edit-image',{detail:{imageId:p.id}})));
 if(!p.missing)button('设为角色定稿',()=>document.dispatchEvent(new CustomEvent('hanama:reference-image',{detail:{imageId:p.id}})));
 if(placed.has(p.id))button('移除正文',()=>action('image.remove',{storyId:s.story.id,imageId:p.id}));
 button('删除',()=>{if(window.confirm('将这张图片移入回收站？所有故事中的插入都会移除，原图可从回收站恢复。'))action('image.delete',{imageId:p.id});});
 }
 body.append(title,note,buttons);card.append(img,body);batch.decorate(card,p);$('galleryGrid').append(card);}
 if(!items.length){const empty=document.createElement('div');empty.className='gallery-empty';empty.textContent=filter==='trash'?'回收站为空':'还没有匹配的图片。生成后会自动出现在这里。';$('galleryGrid').append(empty);}
 }
 $('galleryFilter').onchange=update;$('gallerySearch').oninput=update;return {root,update,updateBatch(){const s=getState();if(s)batch.syncJob(s);}};
}};})();
