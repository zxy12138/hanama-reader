const {createHash,randomUUID}=require('node:crypto');
const model=require('../reader-model.js');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Exact text only. Never use fuzzy similarity or an LLM to decide deletions.
function fingerprint(story){
 const digest=createHash('sha256');
 for(const m of story.messages)digest.update(JSON.stringify([m.id,m.name,m.text,m.dedupExcluded])).update('\n');
 return digest.digest('hex');
}
function scan(story){
 const lines=[],texts=story.messages.map(m=>model.normalize(m.text)),excluded=new Set();
 story.messages.forEach((m,messageIndex)=>{const text=texts[messageIndex];for(const match of text.matchAll(/[^\n]+(?:\n|$)/g)){
  if(!match[0].trim())continue;const from=match.index,to=from+match[0].length;
  if((m.dedupExcluded||[]).some(s=>s.from<to&&s.to>from))continue;
  lines.push({messageIndex,from,to,text:match[0].replace(/\n$/,''),key:hash([m.name,match[0].replace(/\n$/,'')])});
 }});
 const seen=new Map(),candidates=[];let truncated=false;
 const spans=(start,length)=>{const out=[];for(const line of lines.slice(start,start+length)){const last=out.at(-1);if(last&&last.messageIndex===line.messageIndex&&last.to===line.from)last.to=line.to;else out.push({messageIndex:line.messageIndex,from:line.from,to:line.to});}return out;};
 for(let i=0;i<lines.length;){let best=null;
  for(const earlier of (seen.get(lines[i].key)||[])){
   let length=0,chars=0;
   while(i+length<lines.length&&earlier+length<i&&!excluded.has(earlier+length)&&lines[earlier+length].key===lines[i+length].key){
    // Do not bridge over gaps (blank lines are okay, skipped/hidden nonblank text is not).
    if(length){const adjacent=(a,b)=>a.messageIndex===b.messageIndex? /^\s*$/.test(texts[a.messageIndex].slice(a.to,b.from)):b.messageIndex===a.messageIndex+1&&/^\s*$/.test(texts[a.messageIndex].slice(a.to))&&/^\s*$/.test(texts[b.messageIndex].slice(0,b.from));if(!adjacent(lines[i+length-1],lines[i+length])||!adjacent(lines[earlier+length-1],lines[earlier+length]))break;}
    chars+=lines[i+length].text.length;length++;
   }
   if((chars>=200||length>=2&&chars>=120)&&(!best||chars>best.chars))best={earlier,length,chars};
  }
  if(best){const keep=spans(best.earlier,best.length),remove=spans(i,best.length);candidates.push({id:String(candidates.length),keep,remove,chars:best.chars,paragraphs:best.length});for(let k=0;k<best.length;k++)excluded.add(i+k);i+=best.length;if(candidates.length>=200){truncated=i<lines.length;break;}}
  else {const list=seen.get(lines[i].key)||[];if(list.length<24)list.push(i);seen.set(lines[i].key,list);i++;}
 }
 return {token:randomUUID(),fingerprint:fingerprint(story),candidates,truncated};
}
function describe(story,review){
 const texts=story.messages.map(m=>model.normalize(m.text));
 return {token:review.token,truncated:review.truncated,candidates:review.candidates.map(c=>({
  id:c.id,chars:c.chars,paragraphs:c.paragraphs,keepText:excerpt(texts,c.keep),removeText:excerpt(texts,c.remove),
  keepLocation:location(story,c.keep[0]),removeLocation:location(story,c.remove[0])
 }))};
}
function excerpt(texts,spans){
 const limit=600;let preview='';
 for(const span of spans){
  if(preview)preview+='\n';
  const room=limit-preview.length;
  if(room<=0)return preview.slice(0,limit)+'…';
  preview+=texts[span.messageIndex].slice(span.from,Math.min(span.to,span.from+room));
  if(span.to-span.from>room)return preview+'…';
 }
 return preview;
}
function location(story,span){const m=story.messages[span.messageIndex];return `第 ${span.messageIndex+1} 条 · ${m.name||'正文'} · 第 ${span.from+1} 字起`;}
function apply(story,review,ids){
 if(review.fingerprint!==fingerprint(story))throw Error('书籍已变化，请重新检查重复内容');
 if(!Array.isArray(ids)||ids.length!==new Set(ids).size||ids.some(id=>!review.candidates.some(c=>c.id===id)))throw Error('去重选择无效');
 const selected=review.candidates.filter(c=>ids.includes(c.id)),batchId=randomUUID();
 for(const c of selected)for(const span of c.remove){const m=story.messages[span.messageIndex];m.dedupExcluded||=[];m.dedupExcluded.push({from:span.from,to:span.to,batchId});}
 if(selected.length)story.contentRevision=(story.contentRevision||0)+1;
 return {count:selected.length,chars:selected.reduce((n,c)=>n+c.chars,0)};
}
function undo(story){for(const m of story.messages)delete m.dedupExcluded;story.contentRevision=(story.contentRevision||0)+1;}
function* scanPackets(messages){
 const limit=256*1024;let rows=[],size=0;
 for(const {id,name,text,dedupExcluded} of messages){
  if(rows.length&&(size+text.length>limit||rows.length>=512)){yield {rows};rows=[];size=0;}
  if(text.length>limit){
   for(let i=0;i<text.length;i+=limit)yield {chunk:text.slice(i,i+limit)};
   yield {endRow:{id,name,dedupExcluded}};
  }else{rows.push({id,name,text,dedupExcluded});size+=text.length;}
 }
 if(rows.length)yield {rows};
}
function scanAsync(story){
 const {fork}=require('node:child_process');
 return new Promise((resolve,reject)=>{
  const child=fork(require.resolve('./dedup-worker.cjs'),[],{
   env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},execArgv:['--max-old-space-size=384'],
   stdio:['ignore','ignore','ignore','ipc'],windowsHide:true,serialization:'advanced'
  });
  const packets=scanPackets(story.messages);
  function fail(error){reject(error);if(child.connected)child.kill();}
  child.on('error',fail);
  child.once('exit',(code,signal)=>reject(Error('查重进程提前退出（'+(signal||code)+'）。可重试，或保留全部内容直接导入。')));
  child.on('message',response=>{
   if(response.ready){
    const packet=packets.next();
    child.send(packet.done?{scan:true}:packet.value,error=>{if(error)fail(error);});
   }else if(response.result)resolve(response.result);
   else fail(Error(response.error||'查重未完成，可重新检查'));
  });
 });
}
module.exports={scan,scanAsync,describe,apply,undo,fingerprint};
