const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');

// All source paths, books, settings, and model replies belong to this fixture.
if(!process.versions.electron){
  const parent=path.resolve(__dirname,'../.reader-test');
  fs.mkdirSync(parent,{recursive:true});
  const profile=fs.mkdtempSync(path.join(parent,'assistant-chapters-'));
  const runtime=require('../scripts/shared-electron.cjs').resolveRuntime();
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;
  for(const phase of ['edit','reopen']){
    const result=spawnSync(runtime,[__filename,phase,profile,'--disable-gpu','--disable-renderer-accessibility'],{
      stdio:'inherit',env,timeout:45000,windowsHide:true
    });
    if(result.error)throw result.error;
    assert.equal(result.status,0,'assistant chapters: '+phase);
  }
  return;
}

const {app,net,dialog}=require('electron');
const phase=process.argv[2],profile=process.argv[3];
app.setPath('userData',profile);
const id='harbor',largeId='long',source=path.join(profile,'missing-original.txt'),bound=path.join(profile,'manuscript.txt');
const lines=['港口升起了薄雾。','小船离开栈桥。','灯塔亮起了灯。'];
const names=['第一章 港口','第二章 夜航','第三章 灯塔'];
const initial=lines.join('\n');
const symbolId='symbol-story',symbolFile=path.join(profile,'symbols.txt');
const marked='**海港**。\u200b\n※灯塔※亮起了。';
const clean='海港。\n※灯塔※亮起了。';
const symbolSource=path.join(profile,'original.txt');
const sample='<!--3--></details></span></p><p><span style="color: #ff6b6b;">';
const cleanupRequest='你自己扫全文自己判断啊，有好多无意的符号。'+sample+'这样的\n完成后帮我写入。';
const inserted=names[0]+'\n'+lines[0]+'\n'+lines[1]+'\n'+names[2]+'\n'+lines[2];
const finalText=lines.map((line,i)=>names[i]+'\n'+line).join('\n');
const raw='[私下记录]'+initial;
if(phase==='edit'){
  const book={
    id,title:'灯塔',messages:[{id:'m',name:'正文',text:raw}],
    sources:[{path:source,name:'missing-original.txt',contentId:'missing',size:40,modifiedAt:1}],
    images:[{id:'pic',afterId:'m',offset:raw.indexOf('亮起')}],
    bookmarks:[{id:'mark',start:{messageId:'m',offset:raw.indexOf('栈桥')},end:{messageId:'m',offset:raw.indexOf('栈桥')+2},excerpt:'栈桥'}]
  };
  const longText=Array.from({length:1500},(_,i)=>'段落'+i+'。'+'海面晴朗。'.repeat(8)).join('\n');
  const longBook={id:largeId,title:'远航',messages:[{id:'long-text',name:'正文',text:longText}],images:[]};
  fs.writeFileSync(symbolSource,marked);
  const symbolBook={id:symbolId,title:'排版检查',messages:[{id:'demo',name:'正文',text:marked}],images:[],
    sources:[{path:symbolSource,name:'original.txt',contentId:'demo',size:Buffer.byteLength(marked),modifiedAt:1}]};
  fs.writeFileSync(path.join(profile,'story.json'),JSON.stringify({story:book,rules:[{start:'[',end:']',enabled:true,includeBounds:true}],
    archives:{[largeId]:{story:longBook,rules:[]},[symbolId]:{story:symbolBook,rules:[]}}}));
}
let savePath=bound,confirmations=0;
dialog.showSaveDialog=async()=>({canceled:false,filePath:savePath});
dialog.showMessageBox=async()=>{confirmations++;return {response:0};};
let steps=[];
const read='read_chapter_anchors',insert='insert_chapter_headings';
const call=(name,args)=>({content:'',tool_calls:[{id:'step-'+steps.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
net.fetch=async(url,options)=>{
  assert.equal(String(url),'https://chapter.example.invalid/v1/chat/completions');
  const body=JSON.parse(options.body),tools=body.tools.map(t=>t.function.name);
  if(tools.includes(read))assert.ok(tools.includes(insert),'chapter reading must allow chapter insertion');
  else assert.deepEqual(tools,['inspect_text_symbols','clean_text_symbols'],'a focused cleanup should not need chapter lookups');
  assert.ok(steps.length,'unexpected assistant request');
  const last=body.messages.at(-1);
  const reply=await steps.shift()(last.role==='tool'?JSON.parse(last.content):last.content,body);
  return Response.json({choices:[{message:{role:'assistant',...reply},finish_reason:reply.tool_calls?'tool_calls':'stop'}]});
};
const finished={content:'已检查本书。'};

app.once('browser-window-created',(_event,win)=>{
  win.hide();win.webContents.setBackgroundThrottling(false);
  const js=s=>win.webContents.executeJavaScript(s);
  const invoke=(name,args={})=>js('hanama.invoke('+JSON.stringify(name)+','+JSON.stringify(args)+')');
  const document=()=>invoke('document.read',{storyId:id});
  async function waitFor(predicate,label){
    for(let i=0;i<150;i++){
      if(await predicate())return;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.fail(label);
  }
  const viaChat=async(storyId,actions,text='请按本次要求处理章节。')=>{
    steps=actions;
    const result=await invoke('chat',{storyId,text,includeState:false});
    assert.equal(steps.length,0,'the model must receive every tool result');
    return result;
  };
  async function verifyMarkup(readBook,history){
    const html='<p>**灯塔**'+sample+'港口。<br/>汽笛。</span></p>';
    const expected='灯塔\n港口。\n汽笛。',htmlOnly='**灯塔**\n港口。\n汽笛。';
    const save=async text=>invoke('document.save',{storyId:symbolId,text,revision:(await readBook()).revision});
    const undo=()=>invoke('text.undo',{storyId:symbolId});
    const action='document.querySelector("#chatLog .symbol-action:not(:disabled)")';
    const clickAction=async label=>{
      await waitFor(()=>js(action+'?.textContent==='+JSON.stringify(label)),label);
      const count=(await history()).turns.length;
      await js(action+'.click()');
      await waitFor(async()=>{
        const {turns}=await history();
        return turns.length>count&&turns.at(-1).assistant;
      },label+' completed');
    };
    await save(html);
    await clickAction('重新检查全书符号');
    assert.equal((await readBook()).text,html);
    await clickAction('按检查结果写入');
    assert.equal((await readBook()).text,expected);
    await undo();
    const local=await viaChat(symbolId,[],cleanupRequest);
    assert.deepEqual(local.trace,[{tool:'clean_text_symbols',success:true}]);
    assert.match(local.text,/HTML 注释/);
    assert.equal((await readBook()).text,expected);
    assert.equal(fs.readFileSync(symbolFile,'utf8'),expected);
    await undo();
    assert.equal((await readBook()).text,html);
    const view=await viaChat(symbolId,[],'检查一下这本书的 HTML 标签吧，先不要写入。');
    assert.deepEqual(view.trace,[{tool:'inspect_text_symbols',success:true}]);
    assert.equal((await readBook()).text,html);
    await viaChat(symbolId,[],'可以，帮我写入吧。');
    assert.equal((await readBook()).text,htmlOnly);
    assert.equal(fs.readFileSync(symbolFile,'utf8'),htmlOnly);
    await undo();
    await viaChat(symbolId,[],'检查全书 HTML 标签');
    await save(html+'新的一段');
    await assert.rejects(viaChat(symbolId,[],'按检查结果写入'),/正文或屏蔽范围已变化/);
    assert.equal((await readBook()).text,html+'新的一段');
    await assert.rejects(viaChat(symbolId,[],'按检查结果写入'),/检查已失效/);
    const viaModel=await viaChat(symbolId,[
      (_,body)=>{
        assert.deepEqual(body.tools.map(t=>t.function.name),['inspect_text_symbols','clean_text_symbols']);
        return call(read,{cursor:0});
      },
      result=>{assert.match(result.error,/无需查找章节/);return call('inspect_text_symbols',{mode:'html'});},
      result=>{
        assert.doesNotMatch(JSON.stringify(result),/灯塔|港口|汽笛|新的一段/);
        return call('clean_text_symbols',{mode:'html',storyId:symbolId,revision:result.revision});
      }
    ],'把整本的 HTML 标签清理掉，保留正文原来的星号。');
    assert.match(viaModel.text,/HTML 标签/);
    assert.equal((await readBook()).text,htmlOnly+'\n新的一段');
    assert.equal(fs.readFileSync(symbolSource,'utf8'),marked);
    assert.equal(confirmations,0);
    await save(marked);
    console.log('PASS: markup write, previous failure recovery, preview button, follow-up, stale revision, model tools and undo.');
  }
  async function verifySymbols(){
    if(phase==='edit'){
      const store=require('../desktop/assistant-history.cjs').create(path.join(profile,'assistant-history'),()=>{});
      const old=await store.begin(symbolId,cleanupRequest);
      await old.tool('inspect_text_symbols',true);
      for(let i=0;i<10;i++)await old.tool('read_chapter_anchors',true);
      await old.tool('clean_text_symbols',false);
      await old.finish('符号清理未写入。请先汇报检查结果，用户明确要求清理时再写入正文。','previous');
    }
    await invoke('story.switch',{id:symbolId});
    const readBook=()=>invoke('document.read',{storyId:symbolId});
    if(phase==='reopen'){
      assert.equal((await invoke('state')).config.assistantRoundLimit,11);
      assert.equal((await readBook()).text,clean.replaceAll('※',''));
      await invoke('text.undo',{storyId:symbolId});
      assert.equal((await readBook()).text,clean);
      assert.equal(fs.readFileSync(symbolFile,'utf8'),clean);
      assert.equal(fs.readFileSync(symbolSource,'utf8'),marked);
      console.log('PASS: saved model-call limit and symbol undo with TXT sync after restarting.');
      return;
    }
    savePath=symbolFile;
    await invoke('document.bindClean',{storyId:symbolId,revision:(await readBook()).revision});
    const history=()=>invoke('chat.history',{storyId:symbolId});
    await waitFor(()=>js('!document.getElementById("sendChat").disabled'),'assistant ready to check symbols');
    await verifyMarkup(readBook,history);
    await js(`(() => {
      document.querySelector('.assistant-shortcuts').open=true;
      const quick=[...document.querySelectorAll('.quick')].find(b=>b.textContent==='检查全书多余符号');
      quick.click();
      document.getElementById('sendChat').click();
    })()`);
    await waitFor(async()=>(await history()).turns.at(-1)?.assistant?.includes('5 个字符'),'local preview from the shortcut');
    const preview=(await history()).turns.at(-1);
    assert.deepEqual(preview.trace,[{tool:'inspect_text_symbols',success:true}]);
    assert.equal((await readBook()).text,marked);
    const first=await viaChat(symbolId,[],'帮我去除里面的不需要的符号。');
    assert.deepEqual(first.trace,[{tool:'clean_text_symbols',success:true}]);
    assert.match(first.text,/5 个字符/);
    assert.equal((await readBook()).text,clean);
    assert.equal(fs.readFileSync(symbolFile,'utf8'),clean);
    const blocked=await viaChat(symbolId,Array.from({length:2},()=>()=>call('run_command',{command:'echo unexpected',reason:'模拟模型重复请求外部命令'})),
      '帮我删掉小说里面多余的符号，先检查一下。');
    assert.match(blocked.text,/符号清理未写入/);
    assert.equal(confirmations,0);
    const specific=await viaChat(symbolId,[
      (_,body)=>{
        const tools=body.tools.map(t=>t.function.name);
        assert.ok(tools.includes('inspect_text_symbols')&&tools.includes('clean_text_symbols'));
        assert.ok(!tools.includes('run_command'));
        return call('run_command',{command:'echo unexpected',reason:'模拟模型误选外部命令'});
      },
      result=>{assert.ok(result.error);return call('inspect_text_symbols',{});},
      result=>{
        assert.equal(result.frequencies.find(x=>x.symbol==='※').count,2);
        assert.ok(!JSON.stringify(result).includes('灯塔'));
        return call('clean_text_symbols',{storyId:symbolId,revision:result.revision,mode:'literal',symbols:['※']});
      }
    ],'帮我把这本书里的 ※ 符号都删掉，并保留正常标点。');
    assert.match(specific.text,/2 个字符/);
    assert.equal(confirmations,0);
    assert.equal((await readBook()).text,clean.replaceAll('※',''));
    assert.equal(fs.readFileSync(symbolFile,'utf8'),clean.replaceAll('※',''));
    assert.equal(fs.readFileSync(symbolSource,'utf8'),marked);
    await invoke('text.undo',{storyId:symbolId});
    assert.equal((await readBook()).text,clean);
    await viaChat(symbolId,[],'删除全文中的「※」');
    assert.equal((await readBook()).text,clean.replaceAll('※',''));
    console.log('PASS: local preview and cleanup, model selected symbols, blocked command, original file preserved and clean TXT synced.');
  }
  async function verifyLongChapterTask(){
    const longDocument=async()=>(await invoke('document.read',{storyId:largeId})).text;
    const targets=['段落0。','段落1499。'];
    await viaChat(largeId,[
      (_text,body)=>{
        const schema=body.tools.find(t=>t.function.name===read).function.parameters.properties;
        for(const name of ['queries','paragraphs','headingsOnly'])assert.ok(schema[name],'missing anchor search option '+name);
        return call(read,{queries:targets});
      },
      page=>{
        assert.deepEqual(page.matches.map(m=>[m.query,m.total]),targets.map(q=>[q,1]));
        assert.deepEqual(page.matches.map(m=>m.anchors[0].anchorId),['p1','p1500']);
        return call(read,{paragraphs:[9,1501]});
      },
      page=>{
        assert.deepEqual(page.anchors.map(a=>a.anchorId),['p9']);
        assert.deepEqual(page.missingParagraphs,[1501]);
        return finished;
      }
    ]);

    // The ninth successful page read used to exhaust the ordinary eight-call budget.
    const pages=Array.from({length:9},(_,i)=>page=>{
      assert.ok(page.anchors[0].preview.startsWith('段落'+i+'。'));
      if(i<8)return call(read,{cursor:page.nextCursor,limit:1});
      return call(insert,{storyId:largeId,revision:page.revision,headings:[{anchorId:page.anchors[0].anchorId,title:'第九章 远航'}]});
    });
    await viaChat(largeId,[()=>call(read,{limit:1}),...pages,result=>{
      assert.equal(result.inserted,1);
      return finished;
    }]);
    assert.ok((await longDocument()).includes('第九章 远航\n段落8。'));

    // A server that keeps asking for the same page must cause a recoverable pause.
    let repeatedCalls=0;
    steps=Array.from({length:10},()=>()=>{
      repeatedCalls++;
      return call(read,{cursor:0,limit:2});
    });
    const paused=await invoke('chat',{storyId:largeId,text:'接着查找下一章的位置。',includeState:false});
    assert.ok(repeatedCalls<8,'repeating one page must stop early');
    assert.equal(paused.chapterPaused,true);
    const history=await invoke('chat.history',{storyId:largeId});
    const checkpoint=history.turns.at(-1);
    assert.equal(checkpoint.chapterPaused,true);
    assert.equal(checkpoint.error,undefined);
    assert.ok(checkpoint.assistant);
    await viaChat(largeId,[
      (text,body)=>{
        assert.equal(text,'继续');
        assert.ok(body.messages.some(m=>m.role==='assistant'&&m.content===checkpoint.assistant),'the next turn must receive the saved checkpoint');
        return call(read,{query:'段落1499。'});
      },
      page=>call(insert,{storyId:largeId,revision:page.revision,headings:[{anchorId:page.anchors[0].anchorId,title:'第十章 抵达'}]}),
      result=>{assert.equal(result.inserted,1);return finished;}
    ],'继续');
    assert.ok((await longDocument()).includes('第十章 抵达\n段落1499。'));

    // Even when the model omits the cursor, a long sequential scan should
    // go forward. Its saved cursor must reopen the exact next page in a new turn.
    let nextPage=0;
    steps=Array.from({length:32},(_,i)=>page=>{
      if(i){
        assert.equal(page.anchors[0].anchorId,'p'+i);
        assert.equal(page.nextCursor,i);
      }
      nextPage=i+1;
      return call(read,{limit:1});
    });
    const limited=await invoke('chat',{storyId:largeId,text:'继续按顺序核对这本书的每一段。',includeState:false});
    assert.equal(nextPage,32);
    assert.equal(limited.chapterPaused,true);
    const saved=(await invoke('chat.history',{storyId:largeId})).turns.at(-1);
    assert.equal(saved.chapterPaused,true);
    const nextCursor=Number(/cursor\s*=\s*(\d+)/.exec(saved.assistant)?.[1]);
    assert.equal(nextCursor,nextPage);
    steps=[
      (_text,body)=>{
        assert.ok(body.messages.some(m=>m.role==='assistant'&&m.content===saved.assistant));
        return call(read,{limit:1});
      },
      page=>{
        assert.equal(page.anchors[0].anchorId,'p'+(nextCursor+1));
        return call(insert,{storyId:largeId,revision:page.revision,headings:[{anchorId:page.anchors[0].anchorId,title:'中段补记'}]});
      },
      result=>{assert.equal(result.inserted,1);return finished;}
    ];
    await js('document.querySelector("#assistantNav").click()');
    const button='document.querySelector("#chatLog .chapter-resume")';
    await waitFor(()=>js('!!'+button+' && !'+button+'.disabled'),'the chapter resume button must be actionable');
    await js(button+'.click()');
    await waitFor(async()=>{
      const row=(await invoke('chat.history',{storyId:largeId})).turns.at(-1);
      if(row.error)assert.fail(row.error);
      return !steps.length&&row.assistant===finished.content;
    },'clicking resume should complete the pending chapter task');
    // The inserted chapter at p9 shifted the original thirty-second
    // paragraph by one. Reading the resumed anchor targets that original text.
    assert.ok((await longDocument()).includes('# 中段补记\n段落31。'));

    // Each message uses the configured budget, including ordinary book tools.
    await invoke('settings.save',{assistantRoundLimit:11});
    let regularCalls=0;
    steps=Array.from({length:11},()=>()=>{
      regularCalls++;
      return call('inspect_book',{section:'chapters',cursor:regularCalls,limit:1});
    });
    const stopped=await invoke('chat',{storyId:largeId,text:'请查看当前这本书。',includeState:false});
    assert.match(stopped.text,/11 次模型调用/);
    assert.equal(regularCalls,11);
    assert.ok(!(await invoke('chat.history',{storyId:largeId})).turns.at(-1).chapterPaused);
    console.log('PASS: batch lookup, nine progressing reads and a chapter write, resumable repeated pages, and a configurable conversation limit.');
  }
  async function verifyBook(expected){
    assert.equal((await document()).text,expected);
    const {story}=await invoke('state');
    const at=p=>story.messages.find(m=>m.id===p.messageId).text.slice(p.offset);
    const picture=story.images.find(i=>i.id==='pic');
    assert.ok(at({messageId:picture.afterId,offset:picture.offset}).startsWith('亮起'));
    assert.ok(at(story.bookmarks[0].start).startsWith('栈桥'));
    assert.ok(!fs.existsSync(source),'the missing source must never be recreated');
  }
  win.webContents.once('did-finish-load',async()=>{
    try{
      if(phase==='reopen'){
        await verifyBook(finalText);
        assert.equal(fs.readFileSync(bound,'utf8'),finalText);
        await verifySymbols();
        console.log('PASS: assistant chapter edits, book-specific anchors and bound TXT survived a desktop restart.');
        app.exit(0);return;
      }
      await invoke('settings.save',{baseUrl:'https://chapter.example.invalid/v1',model:'test'});
      assert.equal((await document()).text,initial);
      let page,first,last,originalRevision;
      await viaChat(id,[
        ()=>call(read,{limit:1}),
        result=>{
          page=result;first=result.anchors[0];originalRevision=result.revision;
          assert.equal(result.storyId,id);
          assert.equal(first.preview,lines[0]);
          assert.ok(Number.isInteger(result.nextCursor));
          assert.ok(!JSON.stringify(result).includes('私下记录'));
          return call(read,{cursor:result.nextCursor,limit:2});
        },
        result=>{
          last=result.anchors.find(a=>a.preview===lines[2]);
          assert.ok(last);
          return call(insert,{storyId:id,revision:page.revision,headings:[
            {anchorId:first.anchorId,title:names[0]},{anchorId:last.anchorId,title:names[2]}
          ]});
        },
        result=>{assert.equal(result.inserted,2);return finished;}
      ]);
      await verifyBook(inserted);
      await viaChat(id,[
        ()=>call(insert,{storyId:id,revision:originalRevision,headings:[{anchorId:first.anchorId,title:'第九章 旧位置'}]}),
        result=>{assert.ok(result.error,'must refuse outdated positions');return finished;}
      ]);
      await verifyBook(inserted);
      await viaChat(id,[
        ()=>call(read,{query:lines[0]}),
        result=>{
          const anchor=result.anchors.find(a=>a.preview===lines[0]);
          return call(insert,{storyId:id,revision:result.revision,headings:[{anchorId:anchor.anchorId,title:names[0]}]});
        },
        result=>{assert.equal(result.inserted,0);assert.equal(result.skipped,1);return finished;}
      ]);
      await verifyBook(inserted);
      await invoke('document.bindClean',{storyId:id,revision:(await document()).revision});
      assert.equal(fs.readFileSync(bound,'utf8'),inserted);
      await viaChat(id,[
        ()=>call(read,{query:lines[1]}),
        result=>call(insert,{storyId:id,revision:result.revision,headings:[{anchorId:result.anchors[0].anchorId,title:names[1]}]}),
        result=>{assert.equal(result.inserted,1);return finished;}
      ]);
      await verifyBook(finalText);
      assert.equal(fs.readFileSync(bound,'utf8'),finalText);
      await invoke('story.switch',{id:largeId});
      await viaChat(largeId,[
        ()=>call(read,{limit:2}),
        result=>{
          assert.equal(result.anchors.length,2);
          assert.ok(JSON.stringify(result).length<2000,'a page of locations must not send the entire manuscript');
          return call(read,{query:'段落1499。',limit:1});
        },
        result=>{
          assert.ok(result.anchors[0].preview.startsWith('段落1499。'));
          return call(insert,{storyId:id,revision:result.revision,headings:[{anchorId:result.anchors[0].anchorId,title:'第九章 跨书'}]});
        },
        result=>{assert.ok(result.error,'the assistant can only edit the current book');return finished;}
      ]);
      await verifyLongChapterTask();
      await verifySymbols();
      await invoke('story.switch',{id});
      await verifyBook(finalText);
      // The user starts composing in the editor after the model reads the book.
      await js('document.querySelector("#editDocument").click()');
      for(let i=0;i<100&&await js('document.querySelector("#documentEditor").hidden');i++){
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      assert.equal(await js('document.querySelector("#documentBody").value'),finalText);
      await viaChat(id,[
        ()=>call(read,{query:lines[0]}),
        async result=>{
          await js(`(() => {
            const field=document.querySelector('#documentBody');
            field.dispatchEvent(new CompositionEvent('compositionstart'));
            field.value+='正在选字';
            field.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
          })()`);
          assert.equal(await js('window.hasDocumentDraft("harbor")'),true);
          return call(insert,{storyId:id,revision:result.revision,headings:[{anchorId:result.anchors[0].anchorId,title:'第九章 草稿冲突'}]});
        },
        result=>{assert.ok(result.error,'assistant writes must not displace uncommitted editor input');return finished;}
      ]);
      assert.equal(await js('document.querySelector("#documentBody").value'),finalText+'正在选字');
      await verifyBook(finalText);
      console.log('PASS: assistant reads clean paragraphs, inserts headings into a missing-source book, rejects stale and cross-book edits, skips duplicates and syncs bound TXT.');
      app.exit(0);
    }catch(error){console.error(error);app.exit(1);}
  });
});
setTimeout(()=>{console.error('Timed out waiting for assistant chapter test '+phase);app.exit(1);},40000).unref();
require('../desktop/main.cjs');
