const {createHash}=require('node:crypto');
const {normalize,analyzeMessages}=require('../reader-model.js');
const {effectiveRules}=require('./book-files.cjs');

// Each imported speaker/message owns a run of text. Only the newline between
// two runs is structural. New lines typed inside one run remain paragraphs.
function snapshot(story){
 const digest=createHash('sha256'),rows=[];let pos=0;
 for(const m of story.messages){
  const text=normalize(m.text);
  digest.update(JSON.stringify([m.id,text.length])).update(text,'utf16le');
  rows.push({m,text,start:pos,end:pos+text.length});
  pos+=text.length+1;
 }
 return {rows,text:rows.map(row=>row.text).join('\n'),revision:digest.digest('hex')};
}
function readRaw(story){
 const {text,revision}=snapshot(story);
 return {title:story.title,text,revision};
}

function commonEdges(before,after){
 let left=0,right=0,limit=Math.min(before.length,after.length);
 while(left<limit&&before.charCodeAt(left)===after.charCodeAt(left))left++;
 while(right<limit-left&&before.charCodeAt(before.length-1-right)===after.charCodeAt(after.length-1-right))right++;
 return {left,right};
}

// Replay exact textarea edits onto spans of the old text. Retained spans tell
// us where an illustration or a message boundary belongs after a multi-edit.
function retainedSpans(before,after,changes){
 let pieces=[{old:0,text:before}],length=before.length;
 function split(at){
  let pos=0;
  for(let i=0;i<pieces.length;i++){
   if(at===pos)return i;
   const p=pieces[i],end=pos+p.text.length;
   if(at<end){
    const n=at-pos;
    pieces.splice(i,1,{old:p.old,text:p.text.slice(0,n)},{old:p.old===null?null:p.old+n,text:p.text.slice(n)});
    return i+1;
   }
   pos=end;
  }
  return pieces.length;
 }
 let replay=Array.isArray(changes)&&changes.length>0&&changes.length<=1024;
 if(replay){
  for(const c of changes){
   if(!c||!Number.isSafeInteger(c.from)||!Number.isSafeInteger(c.to)||c.from<0||c.from>c.to||c.to>length||typeof c.text!=='string'){replay=false;break;}
   const start=split(c.from),end=split(c.to);
   const insert=c.text?[{old:null,text:c.text}]:[];
   pieces.splice(start,end-start,...insert);length+=c.text.length-(c.to-c.from);
  }
  if(replay&&(length!==after.length||pieces.map(p=>p.text).join('')!==after))replay=false;
 }
 if(!replay){
  const {left,right}=commonEdges(before,after);
  const middle=after.slice(left,after.length-right),oldMiddle=before.slice(left,before.length-right);
  pieces=[{old:0,text:before.slice(0,left)}];
  // Undo and IME may only supply the final value. When several lines were
  // revised in place, preserve intervening speaker boundaries and text.
  if(oldMiddle.includes('\n')&&middle.includes('\n')){
   const oldLines=oldMiddle.split('\n',20001),lines=middle.split('\n',20001);
   if(oldLines.length===lines.length&&lines.length<=20000){
    let at=left;
    for(let i=0;i<lines.length;i++){
     const a=oldLines[i],b=lines[i],edge=commonEdges(a,b);
     pieces.push({old:at,text:a.slice(0,edge.left)},{old:null,text:b.slice(edge.left,b.length-edge.right)},
                 {old:at+a.length-edge.right,text:a.slice(a.length-edge.right)});
     at+=a.length;
     if(i+1<lines.length)pieces.push({old:at++,text:'\n'});
    }
   }else pieces.push({old:null,text:middle});
  }else pieces.push({old:null,text:middle});
  pieces.push({old:before.length-right,text:before.slice(before.length-right)});
 }
 let pos=0;const kept=[];
 for(const p of pieces){
  if(p.old!==null&&p.text.length){
   const prev=kept.at(-1),delta=pos-p.old;
   if(prev&&prev.to===p.old&&prev.delta===delta)prev.to+=p.text.length;
   else kept.push({from:p.old,to:p.old+p.text.length,delta});
  }
  pos+=p.text.length;
 }
 return kept;
}

function prepare(story,args,keptOverride,baseSnapshot){
 if(typeof args.text!=='string'||typeof args.revision!=='string')throw Error('编辑稿无效');
 const old=baseSnapshot||snapshot(story),next=normalize(args.text);
 if(old.revision!==args.revision)throw Error('书中正文已在其他窗口或同步时改变，请保留草稿并重新载入');
 if(old.text===next)return {revision:old.revision};
 if(!old.rows.length)throw Error('请先导入一本书');
 const kept=keptOverride||retainedSpans(old.text,next,args.changes);
 function firstSpan(at){
  let lo=0,hi=kept.length;
  while(lo<hi){const mid=Math.floor((lo+hi)/2);if(kept[mid].to<=at)lo=mid+1;else hi=mid;}
  return lo;
 }
 function mapPoint(at,preferPrevious){
  const i=firstSpan(at),span=kept[i];
  const prev=kept[i-1];
  if(preferPrevious&&prev?.to===at)return at+prev.delta;
  if(span&&span.from<=at)return at+span.delta;
  return prev?prev.to+prev.delta:0;
 }

 const messages=[],positions=new Map(),ranges=['aiExcluded','dedupExcluded','manualExcluded','restoredRanges'];
 let groupStart=0,startRow=0;
 for(let n=0;n<old.rows.length;n++){
  const row=old.rows[n],last=n===old.rows.length-1,separator=kept[firstSpan(row.end)];
  if(!last&&(!separator||separator.from>row.end))continue;
  const end=last?next.length:row.end+separator.delta;
  const text=next.slice(groupStart,end);
  if(startRow===n&&text===row.text){
   messages.push(row.m);positions.set(row.m.id,{row,message:row.m,start:groupStart});
   groupStart=end+1;startRow=n+1;continue;
  }
  const group=old.rows.slice(startRow,n+1);
  const owner=group.find(r=>{const s=kept[firstSpan(r.start)];return s&&Math.max(r.start,s.from)<Math.min(r.end,s.to);})||group[0];
  const message={...owner.m,text};
  for(const key of ranges){
   const projected=[];
   for(const r of group){
    for(const range of r.m[key]||[]){
     const a=r.start+range.from,b=r.start+range.to;
     for(let i=firstSpan(a);i<kept.length&&kept[i].from<b;i++){
      const s=kept[i],from=Math.max(a,s.from)+s.delta-groupStart,to=Math.min(b,s.to)+s.delta-groupStart;
      if(to>from)projected.push({...range,from,to});
     }
    }
   }
   if(projected.length)message[key]=projected;else delete message[key];
  }
  messages.push(message);
  for(const r of group)positions.set(r.m.id,{row:r,message,start:groupStart});
  groupStart=end+1;startRow=n+1;
 }
 function anchor(id,offset,preferPrevious){
  const p=positions.get(id);if(!p)return null;
  const at=p.row.start+(Number.isInteger(offset)?Math.max(0,Math.min(offset,p.row.text.length)):p.row.text.length);
  const n=Math.max(0,Math.min(p.message.text.length,mapPoint(at,preferPrevious)-p.start));
  return {messageId:p.message.id,offset:n};
 }
 function move(item){
  const a=anchor(item.afterId,item.offset);return a?{...item,afterId:a.messageId,offset:a.offset}:item;
 }
 const patch={messages,contentRevision:(story.contentRevision||0)+1,textEditUndo:undefined};
 if(story.images)patch.images=story.images.map(move);
 if(story.plan)patch.plan=story.plan.map(move);
 if(story.drawingDraft)patch.drawingDraft=move(story.drawingDraft);
 if(story.bookmarks){
  const byId=new Map(messages.map((m,i)=>[m.id,i]));
  patch.bookmarks=story.bookmarks.flatMap(b=>{
   const start=anchor(b.start?.messageId,b.start?.offset),end=anchor(b.end?.messageId,b.end?.offset,args.preserveExclusiveEnds);
   if(!start||!end||start.messageId===end.messageId&&start.offset>=end.offset)return [];
   let excerpt='';for(let i=byId.get(start.messageId);i<=byId.get(end.messageId)&&excerpt.length<180;i++){
    const m=messages[i],from=i===byId.get(start.messageId)?start.offset:0,to=i===byId.get(end.messageId)?end.offset:m.text.length;
    excerpt+=m.text.slice(from,Math.min(to,from+180-excerpt.length))+' ';
   }
   return [{...b,start,end,excerpt:excerpt.trim().slice(0,180)}];
  });
 }
 if(story.manualHideHistory)patch.manualHideHistory=story.manualHideHistory.map(h=>{
  if(!h.restoreOnUndo)return h;
  const restoreOnUndo=[];
  for(const r of h.restoreOnUndo){
   const p=positions.get(r.messageId);if(!p)continue;
   const a=p.row.start+r.from,b=p.row.start+r.to;
   for(let i=firstSpan(a);i<kept.length&&kept[i].from<b;i++){
    const s=kept[i];restoreOnUndo.push({messageId:p.message.id,from:Math.max(a,s.from)+s.delta-p.start,to:Math.min(b,s.to)+s.delta-p.start});
   }
  }
  return {...h,restoreOnUndo};
 });
 return {patch,revision:snapshot({messages}).revision};
}
// Use the same visibility calculation as the reader. Build the raw-to-visible
// offset map from actual segments: a repeated sentence can be retained in one
// place and hidden in another, so diffing the two strings loses information.
function projection(story,localRules=[],globalRules=[]){
 const source=snapshot(story);
 const rules=effectiveRules(story,localRules,globalRules).filter(r=>r.enabled);
 const masks=['manualExcluded','aiExcluded','dedupExcluded','restoredRanges'];
 const hasMasks=story.messages.some(m=>masks.some(k=>m[k]?.length));
 let projected=story,clean=source;
 if(hasMasks||rules.length||(!story.manuscript&&source.rows.some(row=>!row.text.trim()))){
  const {messages}=analyzeMessages(story.messages,rules);
  const kept=[],parts=[];let length=0,previous=null;
  function retain(from,to){
   if(from===to)return;
   kept.push({from,to,delta:length-from});length+=to-from;
  }
  for(const [i,m] of messages.entries()){
   if(!m.text.trim())continue;
   if(previous){retain(previous.end,previous.end+1);parts.push('\n');}
   const row=source.rows[i];let at=row.start;
   for(const seg of m.segments){if(!seg.hidden)retain(at,at+seg.text.length);at+=seg.text.length;}
   parts.push(m.text);previous=row;
  }
  const text=parts.join('');
  const {patch}=prepare(story,{text,revision:source.revision},kept,source);
  if(patch){projected={...story,...patch};clean=snapshot(projected);}
 }
 const digest=createHash('sha256').update(source.revision).update(clean.revision).update(JSON.stringify(rules));
 if(hasMasks)for(const m of story.messages){
  if(masks.some(k=>m[k]?.length))digest.update(JSON.stringify([m.id,...masks.map(k=>m[k])]));
 }
 const revision=(story.manuscript?'main:':'view:')+digest.digest('hex');
 return {projected,clean,revision};
}
function projectStory(story,local,global){return projection(story,local,global).projected;}
function read(story,local,global){
 const {clean,revision}=projection(story,local,global);
 return {title:story.title,text:clean.text,revision,isManuscript:!!story.manuscript,canRestore:!!story.manuscript,
  cleanFile:story.cleanFile?{path:story.cleanFile.path,issue:story.cleanFile.issue||''}:null};
}
function prepareManuscript(story,args,local=[],global=[]){
 const {projected,clean,revision}=projection(story,local,global);
 if(revision!==args.revision)throw Error('正文或屏蔽范围已在其他窗口改变，请保留草稿并重新载入');
 const edit=prepare(projected,{...args,revision:clean.revision},undefined,clean);
 const hasMasks=story.messages.some(m=>m.aiExcluded?.length||m.manualExcluded?.length||m.dedupExcluded?.length||m.restoredRanges?.length);
 if(story.manuscript&&!edit.patch&&projected===story&&!hasMasks&&!local.length&&!story.useGlobalRules)return {revision};
 const s={...projected,...edit.patch},messages=s.messages.map(m=>{
  if(!m.aiExcluded&&!m.manualExcluded&&!m.dedupExcluded&&!m.restoredRanges)return m;
  const {aiExcluded,manualExcluded,dedupExcluded,restoredRanges,...cleanMessage}=m;return cleanMessage;
 });
 const patch={messages,images:s.images,bookmarks:s.bookmarks,plan:s.plan,drawingDraft:s.drawingDraft,
  manuscript:true,liveChat:false,useGlobalRules:false,manualHideHistory:undefined,textEditUndo:undefined,
  contentRevision:(story.contentRevision||0)+1};
 if(!story.manuscript&&story.bookJobs){
  const jobs=require('./book-jobs.cjs'),next={...story,...patch};
  const entries=Object.entries(story.bookJobs).map(([kind,job])=>[kind,
   kind==='draw'?jobs.withCoverage(story,effectiveRules(story,local,global),job):job]);
  const compatible=entries.filter(([kind,job])=>{
   if(!job||!['clean','draw'].includes(kind))return false;
   if(job.fingerprint===jobs.fingerprint(next,[],kind))return true;
   // An editor can create the first manuscript and append a chapter in the
   // same save. Keep its drawing history when the old boundary still verifies.
   return kind==='draw'&&(job.status==='completed'?jobs.planExtension(next,[],job).verified:!!jobs.resumeBoundary(next,[],job));
  });
  patch.bookJobs=compatible.length?Object.fromEntries(compatible):undefined;
 }
 return {patch,localRules:[],revision:read({...story,...patch}).revision};
}
module.exports={read,readRaw,snapshot,projectStory,prepare,prepareManuscript};
