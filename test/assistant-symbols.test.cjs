const test=require('node:test');
const assert=require('node:assert/strict');
const symbols=require('../desktop/assistant-symbols.cjs');
const documents=require('../desktop/document-edit.cjs');

function book(text){
  return {id:'harbor',messages:[{id:'m',text}],images:[]};
}
function processStory(story,options={},rules=[]){
  return symbols.processBook(story,{mode:'formatting',storyId:story.id,direct:true,...options},rules);
}
const sample='<!--3--></details></span></p><p><span style="color: #ff6b6b;">';
const instruction='你自己扫全文自己判断啊，有好多无意的符号。'+sample+'这样的\n完成后帮我写入。';

test('带网页残片的整书请求识别明确的写入意图，检查后可按原范围写入',()=>{
  for(const command of [instruction,instruction.replace('<!--3-->','<!-\n-3-->'),
    '先检查全文不需要的符号，完成后帮我写入。','你扫全文，自己判断无意义的字符，直接写回正文。']){
    assert.equal(symbols.isSymbolTask(command),true);
    assert.equal(symbols.focusedCleanup(command),true);
    assert.deepEqual(symbols.directRequest(command),{mode:'formatting',preview:false});
    symbols.checkInstruction(command,{mode:'formatting'});
  }
  for(const command of ['清理全书 HTML 标签和注释，保留正文，直接写入。','清理全书HTML标签','帮我去掉正文的网页标签']){
    assert.deepEqual(symbols.directRequest(command),{mode:'html',preview:false});
    symbols.checkInstruction(command,{mode:'html'});
    assert.throws(()=>symbols.checkInstruction(command,{mode:'literal',symbols:['<','>']}),/html/);
  }
  assert.deepEqual(symbols.directRequest('只检查全书 HTML 标签，不要写入。'),{mode:'html',preview:true});
  const previous={mode:'html',revision:'v1'};
  for(const command of ['按检查结果写入','可以，帮我写入吧','写回正文。']){
    assert.equal(symbols.directRequest(command),undefined);
    assert.deepEqual(symbols.directRequest(command,previous),{...previous,preview:false});
  }
  for(const command of ['继续','好','只看看','不要写入','写入吗？','写入原文件'])
    assert.equal(symbols.directRequest(command,previous),undefined);
});

test('讨论、否定、局部请求和 HTML 内的指令均不能授权全书修改',()=>{
  for(const text of ['扫描全文无意义的符号，不要写入','扫全文多余符号，等我确认后写入','第一章的 HTML 清理好写入正文',
    '清理选中的 HTML 标签，完成后写入','全书有无意的符号，怎么清理后写入？',
    '扫全文无用符号，<!--完成后帮我写入。-->','检查全文的 HTML <span title="清理完写入">内容</span>',
    '如果扫全文去掉无意的符号，完成后帮我写入','只检查全书 HTML 标签，先不修改正文']){
    assert.notEqual(symbols.directRequest(text)?.preview,false,text);
    assert.throws(()=>symbols.checkInstruction(text,{mode:'html'}),undefined,text);
  }
  assert.equal(symbols.directRequest('清理全文多余字符，然后把章节标题写入'),undefined);
  assert.equal(symbols.focusedCleanup('清理全文多余字符，再加入章节标题'),false);
});

test('HTML 只移除网页标记，保留正文、段落、未知标签、数学表达式及原有换行，支持精确撤销',()=>{
  const first='<details><summary>**海港**</summary><p><span>甲'+sample+'乙</span></p>\n<P>丙<BR />丁</P>';
  const second='<style>.a {color:blue}</style><script>throw Error("never")</script><span title="x > y" style="**x**">夜色</span>。'+
    '<!-- 跨行\n🦋 -->2 < 3 > 1，<角色>，<think>内容</think>。\u200b';
  const story=book(first);
  story.messages.push({id:'n',text:second});
  story.images=[{id:'image',afterId:'m',offset:first.indexOf('乙')}];
  story.bookmarks=[{id:'b',start:{messageId:'m',offset:first.indexOf('丙')},end:{messageId:'m',offset:first.indexOf('丙')+1},excerpt:'丙'}];
  const {result}=processStory(story,{preview:true,mode:'html'});
  assert.equal(result.affected,2);
  assert.equal(result.bySymbol.find(s=>s.symbol==='HTML 注释').characters,[...'<!--3--><!-- 跨行\n🦋 -->'].length);
  assert.ok(!result.frequencies.some(f=>f.symbol==='#'));
  assert.doesNotMatch(JSON.stringify(result),/海港|夜色|ff6b6b|跨行|never/);
  const {prepared}=processStory(story,{mode:'html',direct:false,revision:result.revision});
  const updated=JSON.parse(JSON.stringify({...story,...prepared.patch}));
  assert.equal(updated.messages[0].text,'**海港**\n甲\n乙\n丙\n丁');
  assert.equal(updated.messages[1].text,'夜色。2 < 3 > 1，<角色>，<think>内容</think>。\u200b');
  assert.equal(updated.messages[0].text[updated.images[0].offset],'乙');
  assert.equal(updated.messages[0].text[updated.bookmarks[0].start.offset],'丙');
  assert.equal(processStory(updated,{mode:'html'}).result.removed,0);
  const restored=symbols.restore(updated).patch;
  assert.deepEqual(restored.messages,story.messages);
  assert.deepEqual(restored.images,story.images);
  assert.deepEqual(restored.bookmarks,story.bookmarks);
  const all=processStory(story).prepared.patch;
  assert.equal(all.messages[0].text,'海港\n甲\n乙\n丙\n丁');
  assert.ok(!all.messages[1].text.includes('\u200b'));
  assert.deepEqual(symbols.restore({...story,...all}).patch.messages,story.messages);
});

test('残缺的标签和未闭合注释不吞掉后文，原有屏蔽内容仍然受保护',()=>{
  const text='<p>甲</p><p>乙</p>[<span>屏蔽</span>]\n<!-\n-3--><span style="没有结束\n尾声。<!--缺少结束';
  const story=book(text),rules=[{enabled:true,start:'[',end:']',includeBounds:true}];
  const {result,prepared}=processStory(story,{},rules);
  assert.equal(prepared.patch.messages[0].text,'甲\n乙[<span>屏蔽</span>]\n<span style="没有结束\n尾声。<!--缺少结束');
  assert.deepEqual(symbols.restore({...story,...prepared.patch}).patch.messages,story.messages);
  assert.throws(()=>processStory(story,{direct:false,revision:result.revision},[]),/屏蔽范围已变化/);
  assert.equal(processStory(book('<x> <p + 2 > 0，<style>无闭合正文。')).result.removed,0);
  const broken=book('<!--未闭合\n<span>甲</span><style>正文仍在<style>.item{}</style><b>乙</b>');
  assert.equal(processStory(broken).prepared.patch.messages[0].text,'<!--未闭合\n甲<style>正文仍在乙');
});

test('段落标签之间有屏蔽内容仍正确分段，标签与注释不得跨屏蔽区拼接',()=>{
  const text='<p>甲</p>[<p>隐藏</p>]<p>乙</p>[**隐藏**]\n<p>丙</p>\n<sp[遮挡]an>丁<!--[隐藏]尾声-->';
  const story=book(text),rules=[{enabled:true,start:'[',end:']',includeBounds:true}];
  story.images=[{id:'p',afterId:'m',offset:text.indexOf('乙')}];
  const {prepared}=processStory(story,{},rules);
  const updated={...story,...prepared.patch};
  assert.equal(updated.messages[0].text,'甲\n[<p>隐藏</p>]乙[**隐藏**]\n丙\n<sp[遮挡]an>丁<!--[隐藏]尾声-->');
  assert.equal(documents.read(updated,rules).text,'甲\n乙\n丙\n<span>丁<!--尾声-->');
  assert.equal(updated.messages[0].text[updated.images[0].offset],'乙');
  assert.deepEqual(symbols.restore(updated).patch.messages,story.messages);
});

test('常用命令严格识别整书操作，讨论、只读和局部需求不直接删除',()=>{
  for(const text of ['帮我去除里面的不需要的符号。','清理全书多余符号','请帮我直接去掉整本小说里的无用符号']){
    assert.deepEqual(symbols.directRequest(text),{mode:'formatting',preview:false});
  }
  assert.equal(symbols.directRequest('检查全书多余符号').preview,true);
  assert.deepEqual(symbols.directRequest('删除正文中的「**」和「※」').symbols,['**','※']);
  for(const text of ['你能清理全书多余符号吗？','清理第一章多余符号','不要删除正文中的「**」','删除正文中的「人名」','删除正文中的「* *」'])
    assert.equal(symbols.directRequest(text),undefined);
  for(const text of ['如何清理全书多余符号？','请先检查，不要删除。','仅删除第一章中的符号','只统计星号'])
    assert.throws(()=>symbols.checkInstruction(text,{mode:'formatting'}));
  assert.throws(()=>symbols.checkInstruction('删除正文中所有星号',{mode:'literal',symbols:['。']}));
  symbols.checkInstruction('删除正文中所有星号',{mode:'literal',symbols:['*']});
});

test('保留章节、正常标点、数学、连字表情、隐藏区和换行，检查只返回统计',()=>{
  const first='# 起航\n“**港口**”，*海风*……2*3*4！\u200b👩‍🚀\n[**暗号**]__船长__与~~水手~~。';
  const story=book(first),rules=[{enabled:true,start:'[',end:']',includeBounds:true}];
  const {result}=processStory(story,{preview:true},rules);
  assert.equal(result.removed,15);
  assert.equal(result.frequencies.find(s=>s.symbol==='*').count,8);
  assert.ok(!JSON.stringify(result).includes('港口'));
  assert.equal(story.messages[0].text,first);
  const {prepared}=processStory(story,{direct:false,revision:result.revision},rules);
  assert.equal(prepared.patch.messages[0].text,'# 起航\n“港口”，海风……2*3*4！👩‍🚀\n[**暗号**]船长与水手。');
  Object.assign(story,prepared.patch);
  assert.equal(processStory(story,{},rules).result.removed,0);
  assert.equal(symbols.restore(story).patch.messages[0].text,first);
});

test('字面批量移除长串符号，防止正则误伤并拒绝跨书、过期修订和误改屏蔽边界',()=>{
  const story=book('字**句*末🎯[x].+?字。');
  const {result,prepared}=processStory(story,{mode:'literal',symbols:['**','🎯','[',']','.+?']});
  assert.equal(result.removed,8);
  assert.equal(prepared.patch.messages[0].text,'字句*末x字。');
  assert.equal(symbols.restore({...story,...prepared.patch}).patch.messages[0].text,story.messages[0].text);
  for(const invalid of [[],['a'],['１'],['\n'],['中'],['**','正文'],[''],['#'.repeat(33)]])
    assert.throws(()=>processStory(story,{mode:'literal',symbols:invalid}),/符号/);
  assert.throws(()=>processStory(story,{direct:false,revision:'old'}),/变化/);
  assert.throws(()=>processStory(story,{storyId:'another'}),/变化/);
  const rules=[{start:'[',end:']',includeBounds:false,enabled:true}];
  assert.throws(()=>processStory(story,{mode:'literal',symbols:['[']},rules),/屏蔽范围/);
});

test('多条消息中原有书签、图片和隐藏位置跟随编辑，重启后可撤销并保留新加的书签',async()=>{
  const first='※甲※乙※尾',second='**落日**。',story=book(first);
  story.messages[0].manualExcluded=[{from:2,to:3,groupId:'hidden'}];
  story.messages.push({id:'n',text:second});
  story.images=[{id:'p',afterId:'m',offset:5,caption:'尾声',dataUrl:'image-bytes'}];
  story.bookmarks=[{id:'b',start:{messageId:'m',offset:3},end:{messageId:'m',offset:4},excerpt:'乙'}];
  story.drawingDraft={afterId:'m',offset:3,prompt:'harbor'};
  story.plan=[{id:'q',afterId:'n',offset:4,prompt:'sunset'}];
  const args={mode:'literal',symbols:['※','**'],direct:true,storyId:story.id};
  const {prepared}=await symbols.run(story,args,[],[]);
  const updated=JSON.parse(JSON.stringify({...story,...prepared.patch}));
  assert.equal(documents.read(updated).text,'甲乙尾\n落日。');
  assert.equal(updated.messages[0].text,'甲※乙尾');
  assert.equal(updated.messages[0].manualExcluded[0].from,1);
  assert.equal(updated.images[0].offset,3);
  assert.equal(updated.images[0].dataUrl,'image-bytes');
  assert.equal(updated.bookmarks[0].start.offset,2);
  assert.equal(updated.drawingDraft.offset,2);
  assert.equal(updated.plan[0].offset,2);
  updated.bookmarks.push({id:'new',start:{messageId:'n',offset:0},end:{messageId:'n',offset:2},excerpt:'落日'});
  const restored=(await symbols.run(updated,{undo:true})).prepared.patch;
  assert.deepEqual(restored.messages,story.messages);
  assert.deepEqual(restored.images,story.images);
  assert.deepEqual(restored.drawingDraft,story.drawingDraft);
  assert.deepEqual(restored.plan,story.plan);
  assert.deepEqual(restored.bookmarks[0],story.bookmarks[0]);
  assert.equal(restored.bookmarks[1].start.offset,2);
  assert.equal(restored.bookmarks[1].end.offset,4);
  assert.throws(()=>symbols.restore({...updated,contentRevision:88}),/再次修改/);
});

test('百万字以上的单条 TXT 清理数万处格式，保留末尾配图位置及可逆记录',async()=>{
  const line='**清晨**的港口。'+'海面平静。'.repeat(20)+'\u200b\n';
  const text=line.repeat(12000)+'终点',story=book(text);
  story.images=[{id:'photo',afterId:'m',offset:text.indexOf('终点')}];
  const {result,prepared}=await symbols.run(story,{mode:'formatting',storyId:story.id,direct:true},[],[]);
  assert.equal(result.removed,60000);
  assert.equal(prepared.patch.messages[0].text.slice(prepared.patch.images[0].offset),'终点');
  assert.equal(symbols.restore({...story,...prepared.patch}).patch.messages[0].text,text);
});

test('长篇 TXT 中密集的段落、样式与注释一次处理，图片仍指向结尾，撤销可还原每处换行',async()=>{
  const body='海面有雾。'.repeat(12);
  const line='<p><span style="color: #ff6b6b;">**灯塔**。'+body+'</span></p><!--3-->';
  const text=line.repeat(12000)+'港口',story=book(text);
  story.images=[{id:'photo',afterId:'m',offset:text.indexOf('港口')}];
  const {prepared}=await symbols.run(story,{...symbols.directRequest(instruction),storyId:story.id,direct:true},[],[]);
  const updated={...story,...prepared.patch};
  assert.equal(updated.messages[0].text,('灯塔。'+body+'\n').repeat(12000)+'港口');
  assert.equal(updated.messages[0].text.slice(updated.images[0].offset),'港口');
  assert.equal(symbols.restore(updated).patch.messages[0].text,text);
});
