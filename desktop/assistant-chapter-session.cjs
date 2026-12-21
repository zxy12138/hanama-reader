const readTool='read_chapter_anchors', writeTool='insert_chapter_headings';
const maxIdleRounds=3;
const previewBudget=16000;

function snippet(value,n=45){
  const text=String(value??'').replace(/\s+/g,' ').trim();
  return text.length>n?text.slice(0,n)+'…':text;
}

// Only replies from chapter lookups are abbreviated. The tool-call IDs and
// the assistant / tool message order must stay intact for compatible APIs.
function compactPreview(entries,firstNew){
  let remaining=previewBudget;
  for(let i=entries.length-1;i>=0;i--){
    const {message,summary}=entries[i];
    // Parallel lookups from this response must all be seen before abbreviation.
    if(i<firstNew&&message.content.length>remaining){
      message.content=summary;
    }
    remaining-=message.content.length;
  }
}

function create(resumePage,roundLimit=require('./settings-loader.cjs').defaultAssistantRounds){
  let idleRounds=0,active=false,chapterRound=false,progress=false;
  let inserted=0,skipped=0,lastRead,lastIssue='',cleanFileIssue='',lastWriteLater=false,currentRevision,firstNew=0;
  let browse=Number.isSafeInteger(resumePage?.nextCursor)&&resumePage.nextCursor>=0?resumePage:null;
  const seen=new Set(), previews=[];

  async function lookup(args,read){
    const plain=args&&!args.query&&!args.queries&&!args.paragraphs&&!args.headingsOnly;
    if(!plain){browse=null;return read(args);}
    const resume=browse&&args.cursor===undefined;
    let cursor=resume?(browse.nextCursor??browse.total):(args.cursor===undefined?0:args.cursor);
    let page=await read({...args,cursor});
    let guidance;
    if(browse&&(resume||cursor===browse.nextCursor)&&(page.revision!==browse.revision||page.storyId!==browse.storyId)){
      cursor=0;
      page=await read({...args,cursor});
      guidance='正文已变化，已从最新正文的首页重新定位。';
    }
    browse={storyId:page.storyId,revision:page.revision,total:page.total,nextCursor:page.nextCursor};
    return {...page,cursorUsed:cursor,...(guidance?{navigation:guidance}:{})};
  }

  function record(name,args,result,message){
    if(name!==readTool&&name!==writeTool)return;
    active=true;chapterRound=true;
    if(result.error){lastIssue=snippet(result.error,150);return;}
    lastIssue='';
    if(name===writeTool){
      inserted+=result.inserted;skipped+=result.skipped;
      if(result.inserted){progress=true;lastWriteLater=true;browse=null;}
      if(result.cleanFileIssue)cleanFileIssue=snippet(result.cleanFileIssue,100);
      return;
    }
    if(result.revision!==currentRevision){seen.clear();currentRevision=result.revision;}
    const anchors=result.anchors??result.matches?.flatMap(m=>m.anchors)??[];
    const foundNew=anchors.some(a=>!seen.has(a.anchorId));
    for(const anchor of anchors)seen.add(anchor.anchorId);
    if(foundNew)progress=true;
    const locator=args.queries?'批量查找 '+args.queries.map(x=>'「'+snippet(x,22)+'」').join('、')
      :args.paragraphs?'指定段号 '+args.paragraphs.join('、')
      :(args.headingsOnly?'章节目录':'正文')+(args.query?'中查找「'+snippet(args.query,60)+'」':'分页');
    const last=anchors.at(-1);
    lastRead={locator,total:result.total,nextCursor:result.nextCursor,count:anchors.length,
      first:anchors[0]?.anchorId,last:last?.anchorId,example:snippet(last?.preview,45)};
    lastWriteLater=false;
    const next=result.nextCursor!=null?'下一页 cursor='+result.nextCursor+'。':'本次查找没有下一页。';
    if(!foundNew){
      const hint=anchors.length?'这些位置本轮已读。':result.total>0?'已经浏览完这次查找的全部结果。':'本次查找没有匹配段落。';
      message.content=JSON.stringify({...result,guidance:hint+next+'已知道位置就写入；需要多个已知片段时用 queries 一次查找，已知段号可用 paragraphs。'});
    }
    const summary={storyId:result.storyId,revision:result.revision,lookup:locator,total:result.total,nextCursor:result.nextCursor,
      returned:anchors.length,firstAnchor:anchors[0]?.anchorId,lastAnchor:last?.anchorId,
      note:'先前的段落预览已收起；如需确认，按正文片段或段号重新定位。'};
    if(result.matches)summary.matches=result.matches.map(m=>({query:snippet(m.query,24),total:m.total,anchorIds:m.anchors.map(a=>a.anchorId)}));
    if(args.paragraphs)summary.anchorIds=anchors.map(a=>a.anchorId);
    previews.push({message,summary:JSON.stringify(summary)});
  }
  function endRound(round){
    idleRounds=chapterRound&&!progress?idleRounds+1:0;
    chapterRound=false;progress=false;
    compactPreview(previews,firstNew);
    firstNew=previews.length;
    if(idleRounds>=maxIdleRounds)return 'stall';
    if(round>=roundLimit&&active)return 'limit';
  }
  function describe(reason){
    const lines=[reason==='stall'?'章节处理已暂停。连续几次查找或写入都没有新进展。':'已保存章节进度，本条消息已用完 '+roundLimit+' 次模型调用。可在「模型与设置」调整上限。',
      '本次实际新增 '+inserted+' 个章节标题，跳过 '+skipped+' 项重复标题。'];
    if(lastRead){
      const p=lastRead;
      lines.push('最近一次'+p.locator+'返回 '+p.count+' 个位置。'
        +(p.count?'范围 '+p.first+' 至 '+p.last+'，末段片段「'+p.example+'」。':''));
      if(lastWriteLater)lines.push('上一次查找后已写入标题，续办时请按片段或最新正文重新定位。');
      else if(p.nextCursor!=null)lines.push('同一查找的下一页从 cursor='+p.nextCursor+' 继续；若正文有改动，请先重新定位。');
      else lines.push('这次查找已到末尾；续办时可按已知段号或正文片段定位剩余章名。');
    }
    if(lastIssue)lines.push('最近一次工具提示：'+lastIssue);
    if(cleanFileIssue)lines.push('净稿 TXT 同步提示：'+cleanFileIssue);
    return lines.join('\n');
  }
  return {lookup,record,endRound,describe,get roundLimit(){return roundLimit;},
    get resumePage(){
      if(browse?.nextCursor==null)return;
      return {storyId:browse.storyId,revision:browse.revision,nextCursor:browse.nextCursor};
    }};
}
module.exports={create};
