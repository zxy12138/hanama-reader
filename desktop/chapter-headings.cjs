const {createHash}=require('node:crypto');
const documentEdit=require('./document-edit.cjs');
const {effectiveRules}=require('./book-files.cjs');
const {analyzeMessages}=require('../reader-model.js');
const {visibleLines,isChapterHeading}=require('../story-layout.js');

function inspect(story,local,global){
 const raw=documentEdit.snapshot(story);
 const rules=effectiveRules(story,local,global).filter(rule=>rule.enabled);
 const digest=createHash('sha256').update(JSON.stringify([story.id,raw.revision,rules]));
 for(const m of story.messages){
  if(m.manualExcluded?.length||m.aiExcluded?.length||m.dedupExcluded?.length||m.restoredRanges?.length){
   digest.update(JSON.stringify([m.id,m.manualExcluded,m.aiExcluded,m.dedupExcluded,m.restoredRanges]));
  }
 }
 const analysis=analyzeMessages(story.messages,rules).messages;
 return {raw,rules,analysis,revision:digest.digest('hex')};
}

function* anchors(view){
 let n=0;
 for(const [messageIndex,message] of view.analysis.entries()){
  for(const line of visibleLines(message)){
   yield {...line,anchorId:'p'+(++n),messageIndex};
  }
 }
}

// The chapter reader numbers visible natural paragraphs. Resolve their ends
// against the same revision, projecting across hidden spans back into the book.
function resolveParagraphEnds(story,ids,revision,local=[],global=[]){
 const view=inspect(story,local,global);
 if(view.revision!==revision)throw Error('正文或屏蔽范围已变化，请重新读取段落位置');
 const wanted=new Set(ids),positions=new Map(),count=wanted.size;
 if(!count)return positions;
 let messageIndex=-1,segment=0,raw=0,visible=0;
 for(const line of anchors(view)){
  if(!wanted.delete(line.anchorId))continue;
  if(line.messageIndex!==messageIndex){
   messageIndex=line.messageIndex;segment=0;raw=0;visible=0;
  }
  const end=line.visibleOffset+line.text.length,parts=view.analysis[messageIndex].segments;
  for(;segment<parts.length;segment++){
   const part=parts[segment];
   if(!part.hidden&&end<=visible+part.text.length){
    positions.set(line.anchorId,{messageId:story.messages[messageIndex].id,offset:raw+end-visible});
    break;
   }
   raw+=part.text.length;
   if(!part.hidden)visible+=part.text.length;
  }
  if(!wanted.size)break;
 }
 if(positions.size!==count)throw Error('正文段落位置不存在，请重新读取段落位置');
 return positions;
}

function excerpt(line,match=0,length=180){
 const start=Math.max(0,match-32);
 return {anchorId:line.anchorId,preview:(start?'…':'')+line.text.slice(start,start+length)+(line.text.length>start+length?'…':'')};
}

function batchSearch(view,queries){
 const matches=queries.map(query=>({query,total:0,anchors:[]}));
 let totalParagraphs=0;
 for(const line of anchors(view)){
  totalParagraphs++;
  for(const result of matches){
   const at=line.text.indexOf(result.query);
   if(at<0)continue;
   result.total++;
   if(result.anchors.length<3)result.anchors.push(excerpt(line,at,100));
  }
 }
 return {matches,totalParagraphs};
}

function numberedParagraphs(view,paragraphs){
 const found=new Map(paragraphs.map(number=>[number,null]));
 let totalParagraphs=0;
 for(const line of anchors(view)){
  totalParagraphs++;
  if(found.has(totalParagraphs))found.set(totalParagraphs,excerpt(line,0,120));
 }
 const page=[],missingParagraphs=[];
 for(const [number,anchor] of found){
  if(anchor)page.push(anchor);
  else missingParagraphs.push(number);
 }
 return {anchors:page,missingParagraphs,total:page.length,totalParagraphs};
}

function read(story,args={},local=[],global=[]){
 const {cursor=0,limit=40,query='',queries,paragraphs,headingsOnly=false}=args;
 if(!Number.isSafeInteger(cursor)||cursor<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('分页位置无效，每页可读取 1–100 个段落');
 if(typeof query!=='string'||typeof headingsOnly!=='boolean')throw Error('章节查询参数无效');
 const batch=queries!==undefined,numbered=paragraphs!==undefined;
 if((batch||numbered)&&(batch&&numbered||cursor||query.trim()||headingsOnly))throw Error('请选择一种定位方式：批量片段、指定段号或分页查询');
 if(batch&&(!Array.isArray(queries)||!queries.length||queries.length>24||queries.some(q=>typeof q!=='string'||!q.trim()||q.length>160)))throw Error('一次可查 1–24 个正文片段，每个片段限 1–160 字');
 if(numbered&&(!Array.isArray(paragraphs)||!paragraphs.length||paragraphs.length>40||paragraphs.some(n=>!Number.isSafeInteger(n)||n<1)))throw Error('一次可查 1–40 个段落，段号从 1 开始');
 const view=inspect(story,local,global),book={storyId:story.id,revision:view.revision};
 if(batch)return {...book,...batchSearch(view,[...new Set(queries.map(q=>q.trim()))])};
 if(numbered)return {...book,...numberedParagraphs(view,paragraphs)};
 const needle=query.trim(),page=[];
 let total=0;
 for(const line of anchors(view)){
  if(headingsOnly&&!isChapterHeading(line.text))continue;
  const match=line.text.indexOf(needle);
  if(match<0)continue;
  if(total++<cursor||page.length>=limit)continue;
  page.push(excerpt(line,match));
 }
 return {...book,total,anchors:page,nextCursor:cursor+page.length<total?cursor+page.length:null};
}

function formatTitle(title){
 if(typeof title!=='string'||/[\x00-\x1f\x7f\u2028\u2029]/u.test(title))throw Error('章节标题必须是一行文字');
 const text=title.trim();
 if(!text||/^#+\s*$/.test(text))throw Error('章节标题不能为空');
 if(isChapterHeading(text))return text;
 if(/^#/.test(text)||!isChapterHeading('# '+text))throw Error('章节标题过长或格式无效，请缩短标题');
 return '# '+text;
}
const unmarked=title=>title.trim().replace(/^#{1,3}\s+/,'');

function prepare(story,args,local=[],global=[]){
 const view=inspect(story,local,global);
 if(args?.revision!==view.revision)throw Error('正文或屏蔽范围已变化，请重新读取章节位置后再插入');
 if(!Array.isArray(args.headings)||!args.headings.length)throw Error('请提供章节标题及对应的正文位置');
 const requested=new Map();
 for(const item of args.headings){
  if(!item||typeof item.anchorId!=='string'||!/^p[1-9]\d*$/.test(item.anchorId))throw Error('章节位置无效，请使用读取到的 anchorId');
  const heading=formatTitle(item.title),prior=requested.get(item.anchorId);
  if(prior&&prior!==heading)throw Error('同一个段落指定了不同标题，请确认章节位置');
  requested.set(item.anchorId,heading);
 }
 const insertions=[];
 let previous='';
 for(const line of anchors(view)){
  const heading=requested.get(line.anchorId);
  if(heading){
   requested.delete(line.anchorId);
   const alreadyPresent=[line.text,previous].some(text=>isChapterHeading(text)&&unmarked(text)===unmarked(heading));
   if(!alreadyPresent)insertions.push({at:view.raw.rows[line.messageIndex].start+line.offset,line,added:heading+'\n'});
  }
  previous=line.text;
 }
 if(requested.size)throw Error('章节位置不存在，请重新查找相应段落');
 const inserted=insertions.length,skipped=args.headings.length-inserted;
 if(!inserted)return {prepared:{},inserted,skipped};

 // Emit exact retained spans so even large batches do not fall back to approximate diffing.
 const kept=[],parts=[];
 let at=0,delta=0;
 function retain(to){
  if(at<to){
   kept.push({from:at,to,delta});
   parts.push(view.raw.text.slice(at,to));
  }
  at=to;
 }
 for(const edit of insertions){
  retain(edit.at);parts.push(edit.added);delta+=edit.added.length;
 }
 retain(view.raw.text.length);
 const prepared=documentEdit.prepare(story,{text:parts.join(''),revision:view.raw.revision,preserveExclusiveEnds:true},kept,view.raw);
 // A title containing a rule delimiter could change which parts of the *existing*
 // manuscript are visible. Verify against the intended visible edits before committing.
 if(view.rules.length){
  const actual=analyzeMessages(prepared.patch.messages,view.rules).messages;
  let i=0;
  for(const [m,original] of view.analysis.entries()){
   const parts=[];let start=0;
   while(i<insertions.length&&insertions[i].line.messageIndex===m){
    const {line,added}=insertions[i++];
    parts.push(original.text.slice(start,line.visibleOffset),added);
    start=line.visibleOffset;
   }
   parts.push(original.text.slice(start));
   if(actual[m].text!==parts.join(''))throw Error('插入标题会改变屏蔽范围，请调整标题或位置后重试');
  }
 }
 return {prepared,inserted,skipped};
}

module.exports={read,prepare,resolveParagraphEnds,inspect};
