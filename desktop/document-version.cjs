const fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const bookKeys=['messages','bookmarks','sources','bookJobs','plan','drawingDraft','manualHideHistory','textEditUndo','liveChat','useGlobalRules'];
function versionPath(store,id){
 const name=createHash('sha256').update(id).digest('hex')+'.json';
 return path.join(store.dir,'document-versions',name);
}
async function write(store,book,localRules){
 const fields=Object.fromEntries(bookKeys.map(k=>[k,book[k]]));
 // The gallery owns the bytes. The original edition only owns placements.
 const images=(book.images||[]).map(({id,afterId,offset,pending})=>({id,afterId,offset,pending}));
 await store.atomic(versionPath(store,book.id),JSON.stringify({version:1,storyId:book.id,fields,images,localRules}));
}
async function restore(store,book){
 let version;
 try{version=JSON.parse(await fs.readFile(versionPath(store,book.id),'utf8'));}
 catch{throw Error('无法读取本书的整理前版本，当前文稿已保留');}
 if(version.version!==1||version.storyId!==book.id||!Array.isArray(version.fields?.messages)||!version.fields.messages.length||!Array.isArray(version.images)||!Array.isArray(version.localRules))throw Error('整理前版本不完整，当前文稿已保留');
 const available=new Map(store.gallery.filter(i=>!i.deletedAt).map(i=>[i.id,i]));
 const current=new Map((book.images||[]).map(i=>[i.id,i]));
 const images=version.images.flatMap(placement=>{
  const image=available.get(placement.id);return image?[{...image,...current.get(placement.id),...placement}]:[];
 });
 const patch=Object.fromEntries(bookKeys.map(k=>[k,version.fields[k]]));
 if(patch.sources){
  const present=new Set((book.sources||[]).map(s=>s.path));
  patch.sources=patch.sources.filter(s=>present.has(s.path));
 }
 Object.assign(patch,{images,cleanFile:undefined,manuscript:undefined,contentRevision:(book.contentRevision||0)+1});
 return {patch,localRules:version.localRules};
}
async function forget(store,id){await fs.rm(versionPath(store,id),{force:true});}
module.exports={write,restore,forget};
