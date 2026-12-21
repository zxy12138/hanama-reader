const fs=require('node:fs/promises'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const clone=v=>structuredClone(v),metadata=picture=>{const {dataUrl,...rest}=picture;return rest;};
function indexGallery(gallery){
 const byId=new Map();
 for(const image of gallery)if(!byId.has(image.id))byId.set(image.id,image);
 return byId;
}
class WorkspaceStore{
 constructor(file,imageDir){this.file=file;this.dir=path.dirname(file);this.imageDir=imageDir||path.join(this.dir,'images');this.gallery=[];this.batchRedraw=null;this.archives={};this.removedBooks={};this.globalRules=[];this.updatedAt=null;this.failed=false;this.tail=Promise.resolve();}
 async atomic(file,data){await fs.mkdir(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';const h=await fs.open(tmp,'wx');try{await h.writeFile(data);await h.sync();}finally{await h.close();}await fs.rename(tmp,file);}
 // Persist prompt/draw checkpoints without copying every book and image in the library.
 async saveBatch(){
  if(this.failed||this.batchError)throw Error(this.batchError||'存档读取失败，已停止写入');
  const data=JSON.stringify(this.batchRedraw);
  const write=(this.batchTail||Promise.resolve()).then(()=>this.atomic(this.file+'.batch-redraw.json',data));
  this.batchTail=write.catch(()=>{});await write;
 }
 async load(){
  let saved;try{saved=JSON.parse(await fs.readFile(this.file,'utf8'));}catch(e){if(e.code==='ENOENT')return null;try{saved=JSON.parse(await fs.readFile(this.file+'.bak','utf8'));this.recovered=true;}catch{this.failed=true;throw Error('故事存档无法读取，已保护原文件；请勿重新导入覆盖，需恢复备份');}}
  if(!Array.isArray(saved.story?.messages)||!Array.isArray(saved.rules)){this.failed=true;throw Error('故事存档格式无效，已保护原文件');}
  this.imageDir=saved.imageDirectory||this.imageDir;this.gallery=saved.gallery||[];this.batchRedraw=saved.batchRedraw||null;this.archives=saved.archives||{};this.removedBooks=saved.removedBooks||{};this.globalRules=saved.globalRules||[];this.updatedAt=saved.updatedAt||null;
  try{this.batchRedraw=JSON.parse(await fs.readFile(this.file+'.batch-redraw.json','utf8'));}
  catch(e){if(e.code!=='ENOENT'){this.batchRedraw=null;this.batchError='批量重绘进度文件无法读取，请检查存档后重试。';}}
  try{this.batchRedraw=require('./batch-redraw.cjs').readJob(this.batchRedraw);}
  catch(e){this.batchRedraw=null;this.batchError=e.message;}
  for(const item of this.gallery){if(item.asset&&/^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(item.asset)){try{item.dataUrl=`data:image/${path.extname(item.asset).slice(1)};base64,${(await fs.readFile(path.join(this.imageDir,item.asset)).catch(()=>fs.readFile(path.join(this.dir,'images',item.asset)))).toString('base64')}`;}catch{item.missing=true;}}}
  saved.story.id||=require('./core.cjs').storyId(saved.story.messages);this.collect(saved.story);saved.story=this.hydrate(saved.story);return saved;
 }
 collect(story,byId){
  if(!story.images?.length)return;
  byId??=indexGallery(this.gallery);
  for(const picture of story.images){
   picture.id||=randomUUID();
   const asset=byId.get(picture.id);
   if(asset){
    if(picture.dataUrl&&!asset.dataUrl)asset.dataUrl=picture.dataUrl;
   }else{
    const added={...picture,sourceStoryId:story.id,sourceTitle:story.title,createdAt:Date.now()};
    this.gallery.push(added);
    byId.set(added.id,added);
   }
  }
 }
 hydrate(story){
  const result=clone(story);
  result.images||=[];
  if(result.images.length){
   const byId=indexGallery(this.gallery);
   result.images=result.images.map(p=>({...byId.get(p.id),...p})).filter(p=>!p.deletedAt);
  }
  return result;
 }
 remember(story,rules,byId){if(!story.messages.length)return;this.collect(story,byId);this.archives[story.id]={story:clone({...story,images:(story.images||[]).map(metadata)}),rules:clone(rules)};}
 rememberBooks(contexts){
  const byId=contexts.some(ctx=>ctx.story.images?.length)?indexGallery(this.gallery):undefined;
  for(const ctx of contexts)this.remember(ctx.story,ctx.rules,byId);
 }
 removeBook(id,story,rules){this.remember(story,rules);const target=this.archives[id];if(!target)throw Error('书籍不存在');this.removedBooks[id]={...target,removedAt:Date.now()};delete this.archives[id];if(id!==story.id)return {story,rules};const next=Object.values(this.archives)[0];return next?{story:this.hydrate(next.story),rules:clone(next.rules)}:{story:{id:'empty-'+randomUUID(),title:'尚未导入故事',messages:[],images:[],useGlobalRules:true},rules:[]};}
 restoreBook(id){const target=this.removedBooks[id];if(!target)throw Error('书籍不在已移除列表');if(this.archives[id])throw Error('书架中已有这本书');this.archives[id]={story:clone(target.story),rules:clone(target.rules)};delete this.removedBooks[id];}
 async deleteRemovedBook(id,story,rules,assistantHistory){
  if(typeof id!=='string'||!Object.hasOwn(this.removedBooks,id))throw Error('只能永久删除已移除列表中的书籍');
  if(story.id===id||Object.hasOwn(this.archives,id))throw Error('这本书已恢复到书架，请先移出书架');
  const commit=async()=>{
   const target=this.removedBooks[id];delete this.removedBooks[id];
   try{await this.save(story,rules,{purgedBookIds:[id]});}catch(e){this.removedBooks[id]=target;throw e;}
  };
  if(assistantHistory)await assistantHistory.forgetWith(id,commit);else await commit();
  await require('./document-version.cjs').forget(this,id);
 }
 mergeSourceInfo(restored,incoming){
  if(restored===incoming||restored.manuscript||!incoming.sources?.length)return;
  const old=restored.sources||[];
  const added=incoming.sources.filter(source=>!old.some(prior=>prior.contentId===source.contentId));
  const updated=old.map(prior=>({...prior,...incoming.sources.find(source=>source.contentId===prior.contentId)}));
  restored.sources=[...added,...updated].map(clone);
 }
 switchTo(incoming,story,rules){this.remember(story,rules);const prior=this.archives[incoming.id]||this.removedBooks[incoming.id];if(prior){delete this.removedBooks[incoming.id];const restored=this.hydrate(prior.story);this.mergeSourceInfo(restored,incoming);return {story:restored,rules:clone(prior.rules)};}return {story:{...incoming,useGlobalRules:incoming.useGlobalRules??true},rules:[]};}
 async save(story,rules,{purgedBookIds=[]}={}){
  if(this.failed)throw Error('存档读取失败，已停止写入以保护原数据');
  if(story.messages.length)this.remember(story,rules);else this.collect(story);
  // The active book already has its own slot in the snapshot. Omit it
  // before cloning the archives, especially during repeated editor saves.
  const archives={...this.archives};delete archives[story.id];
  const snapshot={version:4,batchRedraw:clone(this.batchRedraw),imageDirectory:this.imageDir,story:clone({...story,images:(story.images||[]).map(metadata)}),rules:clone(rules),globalRules:clone(this.globalRules),gallery:clone(this.gallery.map(metadata)),archives:clone(archives),removedBooks:clone(this.removedBooks),updatedAt:Date.now()};
  const imageData=new Map(this.gallery.map(item=>[item.id,item.dataUrl]));
  const job=async()=>{
   for(const item of snapshot.gallery){if(imageData.get(item.id)){if(/^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(item.asset||'')){try{await fs.access(path.join(this.imageDir,item.asset));continue;}catch{}}const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(imageData.get(item.id));if(!match)throw Error('图片数据无效，尚未保存');const bytes=Buffer.from(match[2],'base64');item.asset=createHash('sha256').update(bytes).digest('hex')+'.'+match[1];const file=path.join(this.imageDir,item.asset);try{await fs.access(file);}catch{await this.atomic(file,bytes);}const live=this.gallery.find(i=>i.id===item.id);if(live)live.asset=item.asset;delete item.dataUrl;}}
   // The backup is metadata only; immutable image files are shared by both snapshots.
   // A permanent deletion must also leave no restorable book in automatic backup.
   if(purgedBookIds.length)await this.atomic(this.file+'.bak',JSON.stringify(snapshot));
   else try{const previous=await fs.readFile(this.file);JSON.parse(previous);await this.atomic(this.file+'.bak',previous);}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
   await this.atomic(this.file,JSON.stringify(snapshot));this.updatedAt=snapshot.updatedAt;
  };const task=this.tail.then(job);this.tail=task.catch(()=>{});await task;
 }
 async changeImageDirectory(directory,story,rules){
  await this.tail;const old=this.imageDir;this.imageDir=path.resolve(directory);
  try{await this.save(story,rules);}catch(e){this.imageDir=old;throw e;}
  // Existing copies remain until the user deletes them; never remove unrelated files.
 }
 async purgeImage(id,story,rules){
  await this.tail;const target=this.gallery.find(p=>p.id===id&&p.deletedAt);if(!target)throw Error('请先将图片放入回收站');
  require('./image-versions.cjs').preserveLinksBeforePurge(this.gallery,target);
  this.gallery=this.gallery.filter(p=>p.id!==id);story.images=story.images.filter(p=>p.id!==id);
  for(const a of [...Object.values(this.archives),...Object.values(this.removedBooks)])a.story.images=(a.story.images||[]).filter(p=>p.id!==id);
  await this.save(story,rules,{purgedBookIds:['image-purge']});
  if(/^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(target.asset||'')&&!this.gallery.some(p=>p.asset===target.asset))for(const dir of new Set([this.imageDir,path.join(this.dir,'images')]))await fs.unlink(path.join(dir,target.asset)).catch(e=>{if(e.code!=='ENOENT')throw e;});
 }
 removeEverywhere(id){for(const archive of Object.values(this.archives))archive.story.images=(archive.story.images||[]).filter(i=>i.id!==id);}
}
module.exports={WorkspaceStore};
