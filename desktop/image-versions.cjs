const layout=require('../story-layout.js');
const assets=require('./image-assets.cjs');

// Follow actual redraw links. Neither a text offset nor an identical asset makes two images versions.
function indexImages(story,gallery){
 const records=new Map((story.images||[]).map(p=>[p.id,p]));
 for(const p of gallery)records.set(p.id,p);
 return records;
}
function rootOf(id,records,storyId,cache){
 const path=[],seen=new Set();
 while(!cache.has(id)){
  if(seen.has(id)){id=[...seen].sort()[0];break;}
  seen.add(id);path.push(id);
  const image=records.get(id);
  if(!image||(storyId&&image.sourceStoryId&&image.sourceStoryId!==storyId))break;
  if(image.redrawRootId){id=image.redrawRootId;break;}
  if(!image.redrawOf)break;
  id=image.redrawOf;
 }
 const root=cache.get(id)||id;
 for(const member of path)cache.set(member,root);
 return root;
}
function rootForRedraw(story,gallery,parentId){
 return rootOf(parentId,indexImages(story,gallery),story.id,new Map());
}
function preserveLinksBeforePurge(gallery,image){
 // Backfill only direct children of the removed file. Older descendants can still follow them.
 const children=gallery.filter(p=>p.redrawOf===image.id&&!p.redrawRootId);
 if(!children.length)return;
 const records=new Map(gallery.map(p=>[p.id,p]));
 for(const child of children)child.redrawRootId=rootOf(image.id,records,child.sourceStoryId,new Map());
}
function available(image){return image&&image.kind!=='cover'&&!image.deletedAt&&!image.missing&&(image.dataUrl||image.asset);}
function versions(story,gallery,imageId){
 const records=indexImages(story,gallery),selected=records.get(imageId);
 if(!available(selected))throw Error('这张图片已删除或文件缺失，请重新选择');
 const placed=layout.insertedImages(story);
 function readFamily(bookId){
  const cache=new Map(),root=rootOf(imageId,records,bookId,cache);
  const family=Array.from(records.values()).filter(p=>available(p)&&rootOf(p.id,records,bookId,cache)===root);
  return {root,family};
 }
 let {root,family}=readFamily(story.id);
 // A foreign gallery picture with no local use opens the source book's history for browsing.
 const sourceOnly=selected.sourceStoryId&&selected.sourceStoryId!==story.id&&family.length===1&&!placed.has(imageId);
 if(sourceOnly)({root,family}=readFamily(selected.sourceStoryId));
 // Older snapshots can lack timestamps; the gallery preserves insertion order in that case.
 const creationOrder=new Map(gallery.map((p,i)=>[p.id,i]));
 family.sort((a,b)=>Number(b.id===root)-Number(a.id===root)
  ||(a.createdAt||0)-(b.createdAt||0)||(creationOrder.get(a.id)??0)-(creationOrder.get(b.id)??0));
 const active=family.filter(p=>placed.has(p.id));
 const currentImageId=sourceOnly?null:placed.has(imageId)?imageId:active.length===1?active[0].id:null;
 return {storyId:story.id,imageId,currentImageId,redrawCount:family.filter(p=>p.id!==root).length,
  versions:family.map(p=>({id:p.id,dataUrl:assets.url(p),caption:p.caption||'',createdAt:p.createdAt??null,
   isOriginal:p.id===root,placedElsewhere:placed.has(p.id)&&p.id!==currentImageId}))};
}
function replaceAt(story,current,replacement){
 // The array order breaks ties between images at the same text offset. Reuse this exact slot.
 const slot=story.images.indexOf(current);
 const oldSlot=story.images.findIndex(p=>p.id===replacement.id);
 if(slot<0||current.pending||oldSlot>=0&&!story.images[oldSlot].pending)throw Error('正文图片位置已变化，请重新打开版本记录');
 replacement.afterId=current.afterId;replacement.pending=false;
 if(current.offset===undefined)delete replacement.offset;
 else replacement.offset=current.offset;
 const previousVersion=story.images[oldSlot],retired={...current,pending:true};
 story.images[slot]=replacement;
 if(oldSlot>=0)story.images[oldSlot]=retired;
 else story.images.push(retired);
 // Restore just these placements on a write error, keeping any other newly appended images.
 return ()=>{
  const now=story.images.indexOf(replacement),old=story.images.indexOf(retired);
  if(now<0||old<0)return;
  story.images[now]=current;
  if(previousVersion)story.images[old]=previousVersion;
  else story.images.splice(old,1);
 };
}
function useVersion(story,gallery,currentImageId,versionId){
 const current=layout.insertedImages(story).get(currentImageId);
 if(!current)throw Error('此处正文图片已变化，请重新打开版本记录');
 const history=versions(story,gallery,currentImageId);
 const version=history.versions.find(p=>p.id===versionId);
 if(!version)throw Error('所选版本不属于此图，或已删除、文件缺失');
 if(version.placedElsewhere)throw Error('此版本已经插在本书其他位置，不能移动那里的图片');
 if(currentImageId===versionId)return ()=>{};
 const saved=gallery.find(p=>p.id===versionId);
 const placement=story.images.find(p=>p.id===versionId);
 return replaceAt(story,current,{...saved,...placement});
}
module.exports={versions,useVersion,replaceAt,rootForRedraw,preserveLinksBeforePurge};
