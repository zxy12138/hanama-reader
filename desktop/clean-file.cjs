const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {writeNewFile}=require('./document-export.cjs');
const {read}=require('./document-edit.cjs');
const {effectiveRules}=require('./book-files.cjs');

const digest=text=>createHash('sha256').update(text).digest('hex');
const identity=stat=>[stat.dev,stat.ino,stat.birthtimeNs].join(':');
const stamp=stat=>[stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
const changed='净稿 TXT 已被其他程序修改或替换，请重新选择保存位置';

function binding(file,text,stat,revision){
 return {path:file,identity:identity(stat),stamp:stamp(stat),hash:digest(text),revision,issue:''};
}
async function create(file,text,sources,revision){
 if(!path.extname(file))file+='.txt';
 if(path.extname(file).toLowerCase()!=='.txt')throw Error('净稿主文件请选择 TXT 格式');
 const result=await writeNewFile(file,text,sources);
 return binding(result.path,text,result.stat,revision);
}
async function verify(file){
 const stat=await fs.lstat(file.path,{bigint:true});
 if(!stat.isFile()||stat.nlink!==1n||identity(stat)!==file.identity)throw Error(changed);
 return stat;
}
function version(book,local,global){
 return (book.contentRevision||0)+':'+digest(JSON.stringify(effectiveRules(book,local,global).filter(r=>r.enabled)));
}
async function synchronize(book,sources,local=[],global=[]){
 const file=book.cleanFile;
 if(!file||file.issue)return false;
 try{
  if(sources.some(s=>s.path&&path.relative(path.resolve(s.path),file.path)===''))throw Error('净稿 TXT 已被用作导入来源，请重新选择保存位置');
  const revision=version(book,local,global),stat=await verify(file);
  if(file.revision===revision&&file.stamp===stamp(stat))return false;
  // A changed stamp may be a touch. Compare content before deciding to suspend.
  if(stat.size!==BigInt(file.stamp.split(':')[0])||digest(await fs.readFile(file.path))!==file.hash)throw Error(changed);
  const text=read(book,local,global).text;
  if(digest(text)===file.hash){book.cleanFile={...file,revision,stamp:stamp(stat)};return true;}
  const temp=path.join(path.dirname(file.path),'.hanama-'+randomUUID()+'.tmp');
  const result=await writeNewFile(temp,text);
  try{
   const last=await verify(file);
   if(stamp(stat)!==stamp(last))throw Error(changed);
   await fs.rename(result.path,file.path);
   // Renaming on some filesystems changes ctime. Use the final pathname's stamp.
   const written=await fs.lstat(file.path,{bigint:true});
   if(identity(written)!==identity(result.stat))throw Error(changed);
   book.cleanFile=binding(file.path,text,written,revision);
  }finally{await fs.unlink(result.path).catch(e=>{if(e.code!=='ENOENT')throw e;});}
 }catch(e){
  const issue=e.code==='ENOENT'?'净稿 TXT 已移动或删除，请重新选择保存位置':(e.message||'净稿 TXT 同步失败');
  book.cleanFile={...file,issue};
 }
 return true;
}

module.exports={create,synchronize,version};
