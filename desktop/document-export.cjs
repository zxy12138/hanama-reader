const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {read,projectStory}=require('./document-edit.cjs');
const {exportHtml}=require('./core.cjs');

function suggestedName(title,extension){
 const base=String(title||'文稿').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,140);
 return base+' - 副本.'+extension;
}

async function outputPath(filePath,sources){
 const dir=await fs.realpath(path.dirname(filePath));
 const name=path.basename(filePath);
 if(process.platform==='win32'&&(/[:<>|"?*]/.test(name)||/[ .]$/.test(name)||/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])([ .]|$)/i.test(name)))throw Error('请选择有效的新文件名');
 const target=path.join(dir,name);
 for(const source of sources){
  if(!source.path||path.relative(path.basename(source.path),name)!=='')continue;
  const original=path.resolve(source.path);
  if(path.relative(original,filePath)===''||path.relative(original,target)==='')throw Error('这是导入的源文件，请使用新文件名');
  // Windows may return a long path for a picker value recorded with an 8.3 parent.
  // Resolve the directory, which still exists when the original file was moved.
  const originalDir=await fs.realpath(path.dirname(original)).catch(()=>null);
  if(originalDir&&path.relative(dir,originalDir)==='')throw Error('这是导入的源文件，请使用新文件名');
 }
 return target;
}

async function writeNewFile(filePath,contents,sources=[]){
 const target=await outputPath(filePath,sources);
 let handle;
 try{handle=await fs.open(target,'wx');}
 catch(e){if(e.code==='EEXIST')throw Error('该文件已存在，请使用新文件名');throw e;}
 let stat;
 try{await handle.writeFile(contents,'utf8');await handle.sync();stat=await handle.stat({bigint:true});}
 catch(e){await handle.close();await fs.unlink(target).catch(()=>{});throw e;}
 await handle.close();
 return {path:target,stat};
}

// The existing HTML export dialog permits replacing a previously exported copy.
async function writeHtmlExport(filePath,contents,sources=[]){
 const target=await outputPath(filePath,sources);
 let previous;
 try{previous=await fs.stat(target,{bigint:true});}
 catch(e){if(e.code==='ENOENT')return writeNewFile(target,contents,sources);throw e;}
 for(const source of sources){
  if(!source.path)continue;
  let sourceStat;
  try{sourceStat=await fs.stat(source.path,{bigint:true});}
  catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')continue;throw e;}
  if(previous.ino===sourceStat.ino&&previous.dev===sourceStat.dev)throw Error('这是导入的源文件，请使用新文件名');
 }
 const temp=path.join(path.dirname(target),'.export-'+randomUUID()+'.tmp');
 await writeNewFile(temp,contents);
 try{await fs.rename(temp,target);}
 finally{await fs.unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
}

function documentHtml(story,gallery){
 const pictures=new Map(gallery.map(p=>[p.id,p]));
 const images=(story.images||[]).filter(p=>!p.pending&&!p.deletedAt).map(p=>{
  const asset=pictures.get(p.id);
  const dataUrl=p.dataUrl||asset?.dataUrl;
  if(p.missing||asset?.missing||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl||''))throw Error('有一张正文配图无法读取，请恢复该图或选择 TXT 格式');
  return {...p,dataUrl};
 });
 const messages=story.messages.map(({id,name,text})=>({id,name,text}));
 return exportHtml({title:story.title,messages,images},[]);
}

async function saveAs({getContext,gallery,revision,choose}){
 const choice=await choose({
  title:'另存为新文件',defaultPath:suggestedName(getContext().target.title,'txt'),
  filters:[{name:'正文文本（UTF-8）',extensions:['txt']},{name:'图文排版（内嵌正文插图）',extensions:['html']}]
 });
 if(choice.canceled)return {canceled:true};
 const {target:book,localRules,globalRules}=getContext(),draft=read(book,localRules,globalRules);
 if(draft.revision!==revision)throw Error('文稿在保存窗口打开期间有修改，请重新另存为');
 let filePath=choice.filePath;
 if(!path.extname(filePath))filePath+='.txt';
 const extension=path.extname(filePath).toLowerCase();
 if(!['.txt','.html'].includes(extension))throw Error('请选择 TXT 或 HTML 文件');
 const contents=extension==='.txt'?draft.text:documentHtml(projectStory(book,localRules,globalRules),gallery);
 await writeNewFile(filePath,contents,book.sources);
 return {canceled:false,filePath};
}
async function saveDraftAs({title,text,sources,choose}){
 if(typeof text!=='string'||typeof title!=='string')throw Error('草稿内容无效');
 const choice=await choose({title:'另存草稿',defaultPath:suggestedName(title+' 草稿','txt'),filters:[{name:'草稿文本（UTF-8）',extensions:['txt']}]});
 if(choice.canceled)return {canceled:true};
 const filePath=path.extname(choice.filePath)?choice.filePath:choice.filePath+'.txt';
 if(path.extname(filePath).toLowerCase()!=='.txt')throw Error('草稿副本请选择 TXT 文件');
 await writeNewFile(filePath,text,sources);
 return {canceled:false,filePath};
}
module.exports={saveAs,saveDraftAs,writeNewFile,writeHtmlExport,suggestedName};
