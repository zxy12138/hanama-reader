const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {inspect}=require('./chapter-headings.cjs');
const documents=require('./document-edit.cjs');
const {analyzeMessages}=require('../reader-model.js');
const {htmlRanges,markBreaks}=require('./assistant-markup.cjs');

const scanModes=['formatting','html','markdown','invisible'];
const definitions=[
  ['inspect_text_symbols','在本机一次统计全书可见正文中的 HTML 标签和注释、排版标记和不可见字符，返回计数和修订号。无需查找章节、读文件或运行脚本。',{
    mode:{type:'string',enum:scanModes,description:'默认 formatting 检查全部，html 仅检查网页标记。'}
  },[]],
  ['clean_text_symbols','一次清理本书全部可见正文。先用 inspect_text_symbols 取得 storyId 和 revision。泛指多余符号用 formatting，网页标签或注释用 html，明确指定标点符号用 literal。保留原始导入文件，支持撤销。',{
    storyId:{type:'string'},revision:{type:'string'},
    mode:{type:'string',enum:[...scanModes,'literal'],description:'formatting 清理 HTML、成对的 Markdown 和不可见杂字符。html 只清理 HTML 标签、注释和样式脚本，保留正文和段落。markdown 或 invisible 仅清理其中一类。'},
    symbols:{type:'array',items:{type:'string',minLength:1,maxLength:32},minItems:1,maxItems:64,description:'literal 模式使用。按字面匹配每一项，如 ["**","※"]，保留单个星号。'}
  },['storyId','revision','mode']]
];

const generalTarget=/(?:多余|无用|不需要|没用|不必要|无意(?:义)?|没(?:有)?意义|没必要|无关)的?(?:特殊)?(?:符号|字符)/;
const htmlTarget=/html|网页(?:代码|标记|标签|注释|格式|样式)/i;
const writeEnding=/(?:写入|写回|应用到|保存到)(?:到|进)?(?:(?:这本书|本书)的?)?(?:原文|正文|书中|书里|文中|文章|书稿)?(?:里|中|去)?(?:吧|一下)?$/;
const partialScope=/(?:第|前|后|最[前后])[一二三四五六七八九十百千万零两0-9]+个?(?:自然)?[章段节页]|选中|选区|这[一几]?[段章页]|当前[章节段页]|本章|局部|仅限/;
const mixedRequest=/导出|转成|改成|替换|改写|书签|插图|配图|工作目录|文件|标题|角色|书名|目录|章节|划分|报告|总结|统计结果/;
const customScope=/保留(?:所有|全部|原有|原来的)?(?:html|标签|注释|markdown|星号)|只删|只去|只清|仅清|只处理|仅处理|除了|「|“/i;
const external=/powershell|run_command|命令行|运行脚本|工作文件夹|外部文件/i;
const editWords=/清理|去掉|移除|删除|去除|删掉|清除|整理|擦除|剔除|清掉|删去|剥离|remove|clean|strip|delete/i;
const symbolWords=/符号|标点|星号|井号|下划线|反引号|分隔线|零宽|(?:特殊|多余|不可见)字符|排版标记|格式标记|markdown|punctuation|symbols?|[*#~※★☆_]|[「“"]\p{P}+[」”"]/iu;

// Tags pasted as examples are data, including any imperative words in style
// attributes or comments. Only use the surrounding request for authorization.
function instruction(text){
  let at=0,words='';
  if(text.includes('<'))for(const range of htmlRanges(text)){
    words+=text.slice(at,range.from)+'[HTML]';
    at=range.to;
  }
  return (words+text.slice(at)).replace(/\s+/g,'').replace(/[。！!]+$/u,'');
}
const noChanges=/(?:不要|(?<!分|区|个)别|不必|不需要|先不|禁止|不用|暂不|不准|不能|不许|不想|无需|没有让|不可以|不(?=写入|写回|清理|直接|删|修改))[^，。,！!]{0,12}(?:删|去掉|清理|清除|移除|修改|改动|写入|写回|保存|应用|动正文)/;
const reviewOnly=/(?:仅|只)(?:做|要|需|让你)?(?:预览|检查|扫描|看看|统计|分析|汇报|告诉)|等我|先问|确认后|preview|withoutdeleting|donot|don't/i;
const discussion=/如果|假如|假设|如何|怎么|会怎样|能否|能不能|为什么|什么情况|可不可以|是否|举例|教程|演示|[?？]|[吗么]$|howto/i;
function readOnly(command){
  const intent=command.replace(/「[\p{S}\p{P}]+」/gu,'').replace(/不需要的?(?:特殊)?(?:符号|字符)/g,'符号');
  if(noChanges.test(intent)||reviewOnly.test(intent)||discussion.test(intent))return true;
  return /先(?:做|要|需)?(?:预览|检查|看看|统计|分析)|预览一下/.test(command)&&!writeEnding.test(command);
}
function scanAndWrite(command){
  return writeEnding.test(command)&&(generalTarget.test(command)||htmlTarget.test(command))&&
    /扫|检查|处理|自己判断|自动判断/.test(command)&&!mixedRequest.test(command);
}

// Only unambiguous whole-book commands take the local shortcut. In particular,
// a question, a quoted example or a request about one passage must not edit a book.
function directRequest(text,previous){
  const command=instruction(text);
  if(previous&&scanModes.includes(previous.mode)&&typeof previous.revision==='string'&&
      /^(?:(?:好(?:的)?|可以|确认|行)[，,。]?)?(?:请|麻烦)?(?:你)?(?:按(?:刚才的?|上次的?)?(?:检查|预览)结果)?(?:直接|现在|完成后)?(?:帮我|给我)?(?:直接)?(?:写入|写回|应用)(?:到)?(?:正文|书中|原文)?(?:吧|一下)?$/.test(command)){
    return {mode:previous.mode,revision:previous.revision,preview:false};
  }
  if(partialScope.test(command)||external.test(command))return;
  const general=generalTarget.test(command),html=htmlTarget.test(command);
  const full=/全文|全书|整本|整篇|本书|正文/.test(command);
  if(full&&(general||html)&&!mixedRequest.test(command)&&!customScope.test(command)){
    const mode=general?'formatting':'html';
    if(writeEnding.test(command)&&!readOnly(command)&&(editWords.test(command)||scanAndWrite(command)))
      return {preview:false,mode};
    if(!editWords.test(command)&&!discussion.test(command)&&/检查|扫描|扫全文|扫全书|统计/.test(command))
      return {preview:true,mode};
  }
  const parsed=/^(?:请|麻烦)?(?:你)?(?:帮我|给我)?(?:直接|一键|只|先|仅)?(清理|清除|删除|去除|去掉|移除|检查|扫描|统计)(?:一下)?(?:整本(?:书|小说)|全书|全文|本书|正文|文章|小说|书稿)?(?:里面|里|中|内)?(?:的)?(.+)$/.exec(command);
  if(!parsed)return;
  const [,verb,subject]=parsed;
  const preview=/^(?:检查|统计|扫描)$/.test(verb);
  if(!preview&&readOnly(command))return;
  const target=preview?subject.replace(/[，,。]?(?:先)?(?:不要|不|别)(?:删除|修改|清理|写入)(?:正文)?$/,''):subject;
  if(target.match(generalTarget)?.[0]===target)return {preview,mode:'formatting'};
  if(/^(?:残留的?|多余的?)?(?:html|网页)(?:标签|代码|标记|格式)?(?:(?:和|、|及|以及)(?:html)?(?:注释|样式|标签))*$/i.test(target))return {preview,mode:'html'};
  if(/^(?:多余的?)?(?:零宽空格和)?不可见(?:字符|符号)$/.test(target))return {preview,mode:'invisible'};
  if(/^markdown(?:排版|格式)?(?:标记|符号)$/i.test(target))return {preview,mode:'markdown'};
  if(!preview&&!/「[^」]*\s/.test(text)&&/^「[\p{S}\p{P}]{1,32}」(?:(?:和|、|以及|，|,)「[\p{S}\p{P}]{1,32}」)*$/u.test(target)){
    const symbols=target.slice(1,-1).split(/」(?:和|、|以及|，|,)「/);
    return {preview,mode:'literal',symbols};
  }
}

function isSymbolTask(text){
  const command=instruction(text);
  return (symbolWords.test(text)||htmlTarget.test(command)||generalTarget.test(command))
    && (editWords.test(command)||scanAndWrite(command)||/检查|统计|多余|不要|不需要|扫描|扫全文/.test(command))
    && !external.test(text);
}
function focusedCleanup(text){
  const command=instruction(text);
  return !partialScope.test(command)&&!mixedRequest.test(command)&&
    (htmlTarget.test(command)||generalTarget.test(command)||/符号|标点|不可见字符/.test(command));
}

function checkInstruction(text,args){
  const command=instruction(text);
  const html=htmlTarget.test(command),general=generalTarget.test(command);
  if(readOnly(command)||(!editWords.test(command)&&!scanAndWrite(command))||
     (!symbolWords.test(text)&&!general&&!html&&args.mode!=='literal'))
    throw Error('请先汇报检查结果，用户明确要求清理时再写入正文。');
  if(partialScope.test(command))
    throw Error('符号清理工具用于全书。这次指定了局部范围，已保留正文。');
  if(html&&!general&&!/markdown|不可见|零宽/i.test(command)&&args.mode!=='html')
    throw Error('用户要求清理 HTML，请使用 html 模式，保留标签中的文字。');
  if(args.mode==='literal'){
    literalPattern(args.symbols);
    const aliases={'星号':'*','双星号':'**','井号':'#','下划线':'_','反引号':'\x60','波浪号':'~','竖线':'|','双引号':'"','单引号':"'",'斜杠':'/','反斜杠':'\\'};
    const named=Object.entries(aliases).filter(([word])=>text.includes(word)).map(([,symbol])=>symbol);
    if(args.symbols.some(s=>!command.includes(s)&&!named.includes(s)))
      throw Error('请只填写用户明确列出的符号。泛指多余符号时使用 formatting 模式。');
  }
}

function describe(result){
  const summary=result.bySymbol.map(({symbol,characters})=>symbol+' 共 '+characters+' 字符').join('、');
  if(result.preview){
    const frequent=result.frequencies.slice(0,12).map(({symbol,count})=>symbol+' × '+count).join('、');
    return ['全书可清理 '+result.removed+' 个字符。'+summary,frequent?'常见符号（含正常标点）  '+frequent:'',
      '本次仅检查，正文已保留。'+(result.removed?'回复“按检查结果写入”即可应用。':'')].filter(Boolean).join('\n');
  }
  if(!result.removed)return '已检查全书可见正文，没有找到符合条件的符号。';
  return ['已从全书可见正文清理 '+result.removed+' 个字符。'+summary,
    result.cleanFileIssue?'净稿 TXT 同步异常。'+result.cleanFileIssue:result.synced?'已同步净稿 TXT。':'',
    '需要恢复时，在阅读工具栏点「撤销正文修改」。'].filter(Boolean).join('\n');
}

const invisible=/[\u0000-\u0008\u000e-\u001f\u007f\u00ad\u200b\u2060\ufeff]+/gu;
// Same-line pairs only. Leave heading markers, bare punctuation, products
// such as 2*3*4, code identifiers and escaped delimiters intact.
const paired=/(?<![\\*])(\*{1,3})(?![*\s])([^*\n]+?)(?<![\s\\])\1(?!\*)|(?<![\\_a-zA-Z0-9])(__)(?![_\s])([^_\n]+?)(?<![\s\\])\3(?![_a-zA-Z0-9])|(?<![\\~])(~~)(?![~\s])([^~\n]+?)(?<![\s\\])\5(?!~)|(?<![\\\x60])(\x60)(?![\x60\s])([^\x60\n]+?)(?<![\s\\])\7(?!\x60)/gu;

function literalPattern(symbols){
  if(!Array.isArray(symbols)||!symbols.length||symbols.length>64||
     symbols.some(s=>typeof s!=='string'||!s.length||s.length>32||!/^([\p{S}\p{P}])+$/u.test(s)))
    throw Error('请列出 1–64 种要删除的符号，每种最多 32 个字符，仅支持标点或符号。');
  const terms=[...new Set(symbols)].sort((a,b)=>b.length-a.length);
  return new RegExp(terms.map(s=>s.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')).join('|'),'gu');
}

function scan(view,mode,symbols,preview){
  if(!scanModes.includes(mode)&&mode!=='literal')throw Error('未知的符号清理方式');
  if(mode!=='literal'&&symbols!==undefined)throw Error('指定删除符号时请使用 literal 模式。');
  const literal=mode==='literal'?literalPattern(symbols):null;
  const counts=new Map(),frequencies=new Map(),kept=[],parts=[],expected=[],deleted=[],insertedBreaks=[];
  let cursor=0,delta=0,removed=0,affected=0;
  function keep(to){
    if(to>cursor){
      kept.push({from:cursor,to,delta});
      parts.push(view.raw.text.slice(cursor,to));
    }
    cursor=to;
  }
  for(const [i,message] of view.analysis.entries()){
    const {text}=message,ranges=[];
    // Match only within each visible segment. Keep both coordinate systems so
    // paragraph boundaries can span hidden runs without editing those runs.
    let base=view.raw.rows[i].start,at=0;
    function mark(from,length,label,block=false){
      const last=ranges.at(-1);
      if(!block&&last&&!last.block&&last.to===from&&last.base===base&&last.label===label)last.to+=length;
      else ranges.push({from,to:from+length,label,block,base});
    }
    // Scan only the gaps between tags. Asterisks or punctuation in attributes
    // must not be counted or removed a second time.
    function scanGap(from,to){
      if(to<=from)return;
      const gap=text.slice(from,to);
      if(preview)for(const match of gap.matchAll(/[\p{P}\p{S}]/gu)){
        const token=match[0];
        frequencies.set(token,(frequencies.get(token)||0)+1);
      }
      if(literal){
        for(const m of gap.matchAll(literal))mark(from+m.index,m[0].length,m[0]);
        return;
      }
      if(mode==='formatting'||mode==='invisible')
        for(const m of gap.matchAll(invisible))mark(from+m.index,m[0].length,'不可见字符');
      if(mode==='formatting'||mode==='markdown'){
        for(const m of gap.matchAll(paired)){
          const marker=m[1]||m[3]||m[5]||m[7],end=m.index+m[0].length;
          if(marker==='*'&&/\d/.test(gap[m.index-1]||'')&&/\d/.test(gap[end]||''))continue;
          mark(from+m.index,marker.length,marker);
          mark(from+end-marker.length,marker.length,marker);
        }
      }
    }
    let blocks=false;
    for(const part of message.segments){
      if(part.hidden){base+=part.text.length;continue;}
      let gapStart=at;
      if(mode==='formatting'||mode==='html'){
        for(const {from,to,label,block} of htmlRanges(part.text)){
          scanGap(gapStart,at+from);
          mark(at+from,to-from,label,block);
          if(block)blocks=true;
          gapStart=at+to;
        }
      }
      at+=part.text.length;
      scanGap(gapStart,at);
    }
    if(!ranges.length){
      if(!preview&&view.rules.length)expected.push(text);
      continue;
    }
    affected++;
    if(mode==='formatting')ranges.sort((a,b)=>a.from-b.from);
    if(blocks&&!preview)markBreaks(text,ranges);
    const visible=[];
    let pos=0;
    for(const {from,to,label,lineBreak,base} of ranges){
      const content=text.slice(from,to);
      let size=content.length;
      if(size>1&&/[\uD800-\uDBFF]/.test(content))for(const char of content)if(char.length>1)size--;
      counts.set(label,(counts.get(label)||0)+size);
      removed+=size;
      if(preview)continue;
      keep(base+from);
      const offset=base+from+delta;
      if(deleted.at(-2)===offset)deleted[deleted.length-1]+=content;
      else deleted.push(offset,content);
      cursor=base+to;
      delta-=to-from;
      if(view.rules.length)visible.push(text.slice(pos,from));
      if(lineBreak){
        parts.push('\n');
        insertedBreaks.push(offset);
        delta++;
        if(view.rules.length)visible.push('\n');
      }
      pos=to;
    }
    if(!preview&&view.rules.length){
      visible.push(text.slice(pos));
      expected.push(visible.join(''));
    }
  }
  if(!preview&&removed)keep(view.raw.text.length);
  const bySymbol=Array.from(counts,([symbol,characters])=>({symbol,characters}));
  const result={removed,affected,bySymbol,mode};
  if(preview){
    result.frequencies=[...frequencies].sort((a,b)=>b[1]-a[1]).slice(0,80).map(([symbol,count])=>({symbol,count}));
  }
  return {result,kept,parts,expected,deleted,insertedBreaks};
}

function processBook(story,args,local=[],global=[]){
  if(!story.messages?.length)throw Error('请先打开一本书。');
  const view=inspect(story,local,global);
  const preview=args.preview===true;
  if(!preview&&(args.storyId!==story.id||(!args.direct&&args.revision!==view.revision)))throw Error('本书正文或屏蔽范围已变化，请重新检查符号。');
  const {result,kept,parts,expected,deleted,insertedBreaks}=scan(view,args.mode,args.symbols,preview);
  Object.assign(result,{storyId:story.id,revision:view.revision,preview});
  if(preview||!result.removed)return {result};
  const prepared=documents.prepare(story,{text:parts.join(''),revision:view.raw.revision},kept,view.raw);
  const {patch}=prepared;
  if(view.rules.length){
    const actual=analyzeMessages(patch.messages,view.rules).messages;
    if(actual.some((m,i)=>m.text!==expected[i]))throw Error('这些符号涉及屏蔽规则的起止位置，清理会改变屏蔽范围。请缩小符号范围。');
  }
  const point=({id,afterId,offset},next)=>({id,afterId,offset,nextOffset:next.offset});
  const retainedBookmarks=new Set(patch.bookmarks?.map(b=>b.id));
  patch.textEditUndo={
    kind:'symbols',revision:patch.contentRevision,hash:prepared.revision,deleted,
    insertedBreaks:insertedBreaks.length?insertedBreaks:undefined,
    images:story.images?.map((p,i)=>point(p,patch.images[i])),
    plan:story.plan?.map((p,i)=>point(p,patch.plan[i])),
    drawingDraft:story.drawingDraft&&point(story.drawingDraft,patch.drawingDraft),
    bookmarks:story.bookmarks,removedBookmarks:story.bookmarks?.filter(b=>!retainedBookmarks.has(b.id)).map(b=>b.id),
    restored:story.messages.filter(m=>m.restoredRanges?.length).map(m=>[m.id,{
      restoredRanges:m.restoredRanges,aiExcluded:m.aiExcluded,manualExcluded:m.manualExcluded,dedupExcluded:m.dedupExcluded
    }]),
    history:story.manualHideHistory
  };
  return {result,prepared};
}

function restore(story){
  const undo=story.textEditUndo;
  if(undo?.kind!=='symbols'||undo.revision!==story.contentRevision)throw Error('正文已再次修改，无法直接撤销上次符号清理。');
  const raw=documents.snapshot(story);
  if(raw.revision!==undo.hash)throw Error('正文版本已改变，请检查最新内容。');
  // Skip only the newlines synthesized for block tags. All pre-existing line
  // breaks, including those between messages, are retained in both directions.
  const kept=[],parts=[];
  let from=0,delta=0;
  function retain(to){
    if(to>from){
      parts.push(raw.text.slice(from,to));
      kept.push({from,to,delta});
    }
    from=to;
  }
  let line=0;
  for(let i=0;i<undo.deleted.length;i+=2){
    retain(undo.deleted[i]);
    if(from===undo.insertedBreaks?.[line]){from++;delta--;line++;}
    const text=undo.deleted[i+1];
    parts.push(text);
    delta+=text.length;
  }
  retain(raw.text.length);
  const {patch}=documents.prepare(story,{text:parts.join(''),revision:raw.revision,preserveExclusiveEnds:true},kept,raw);
  const restored=new Map(undo.restored);
  patch.messages=patch.messages.map(m=>restored.has(m.id)?{...m,...restored.get(m.id)}:m);
  patch.manualHideHistory=undo.history;
  if(undo.bookmarks){
    const current=new Set(story.bookmarks?.map(b=>b.id));
    const removed=new Set(undo.removedBookmarks),original=new Set(undo.bookmarks.map(b=>b.id));
    patch.bookmarks=[...undo.bookmarks.filter(b=>current.has(b.id)||removed.has(b.id)),
      ...(patch.bookmarks||[]).filter(b=>!original.has(b.id))];
  }
  function originalPoint(before,current,mapped){
    if(!before||before.afterId!==current.afterId||before.nextOffset!==current.offset)return mapped;
    return {...mapped,offset:before.offset};
  }
  for(const key of ['images','plan']){
    if(!story[key])continue;
    const points=new Map(undo[key]?.map(p=>[p.id,p]));
    patch[key]=story[key].map((item,i)=>originalPoint(points.get(item.id),item,patch[key][i]));
  }
  if(story.drawingDraft)patch.drawingDraft=originalPoint(undo.drawingDraft,story.drawingDraft,patch.drawingDraft);
  return {patch};
}

// Keep regex scans and large batches of offset updates off Electron's main thread.
// Never copy gallery image bytes or model settings into the worker.
async function run(story,args,local,global,signal){
  signal?.throwIfAborted();
  const {id,messages,useGlobalRules,contentRevision,bookmarks,manualHideHistory}=story;
  const anchor=({id,afterId,offset})=>id===undefined?{afterId,offset}:{id,afterId,offset};
  const book={id,messages,useGlobalRules,contentRevision,bookmarks,manualHideHistory,
    textEditUndo:args.undo?story.textEditUndo:undefined,
    images:story.images?.map(anchor),plan:story.plan?.map(anchor),drawingDraft:story.drawingDraft&&anchor(story.drawingDraft)};
  const output=await new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{book,args,local,global}});
    const cancel=()=>{reject(signal.reason);worker.terminate();};
    signal?.addEventListener('abort',cancel,{once:true});
    worker.once('error',reject);
    worker.once('message',reply=>reply.error?reject(Error(reply.error)):resolve(reply));
    worker.once('exit',()=>{
      signal?.removeEventListener('abort',cancel);
      reject(Error('符号清理进程提前结束，正文未写入。'));
    });
  });
  const patch=output.prepared?.patch;
  if(patch){
    for(const key of ['images','plan']){
      if(patch[key])patch[key]=patch[key].map((point,i)=>({...story[key][i],...point}));
    }
    if(patch.drawingDraft)patch.drawingDraft={...story.drawingDraft,...patch.drawingDraft};
  }
  return output;
}
if(!isMainThread&&require.main===module){
  const {book,args,local,global}=workerData;
  try{parentPort.postMessage(args.undo?{prepared:restore(book)}:processBook(book,args,local,global));}
  catch(error){parentPort.postMessage({error:error.message});}
}

module.exports={definitions,directRequest,isSymbolTask,focusedCleanup,checkInstruction,describe,processBook,restore,run};
