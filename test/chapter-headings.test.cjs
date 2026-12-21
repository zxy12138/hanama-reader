const {test}=require('node:test');
const assert=require('node:assert/strict');
const headings=require('../desktop/chapter-headings.cjs');
const {chapters}=require('../story-layout.js');
const {analyzeMessages}=require('../reader-model.js');

const rule={enabled:true,start:'<hide>',end:'</hide>',includeBounds:true};
const addr=(messageId,offset)=>({messageId,offset});
const before=(anchorId,title)=>({anchorId,title});
const single=text=>({id:'only',messages:[{id:'a',text}]});

test('重复正文按位置区分，搜索和分页使用相同位置，旧书中的屏蔽内容不泄露',()=>{
 const story={id:'book',useGlobalRules:true,messages:[
  {id:'a',text:'<hide>秘密</hide>🌸同一句。\r\n同一句。'},
  {id:'b',text:'不公开\n末行',manualExcluded:[{from:0,to:3}]}
 ]};
 const page=headings.read(story,{query:'同一句',limit:1},[],[rule]);
 const next=headings.read(story,{query:'同一句',limit:1,cursor:page.nextCursor},[],[rule]);
 assert.equal(page.total,2);assert.equal(next.nextCursor,null);
 assert.deepEqual([...page.anchors,...next.anchors],[
  {anchorId:'p1',preview:'🌸同一句。'},{anchorId:'p2',preview:'同一句。'}
 ]);
 for(const query of ['秘密','不公开'])assert.equal(headings.read(story,{query},[],[rule]).total,0);
 assert.equal(headings.read(story,{query:'末行'},[],[rule]).anchors[0].anchorId,'p3');
 const args={revision:page.revision,headings:[before('p2','第2章 相逢'),before('p1','开场')]};
 const result=headings.prepare(story,args,[],[rule]);
 assert.equal(result.inserted,2);assert.equal(result.skipped,0);
 const saved={...story,...result.prepared.patch};
 assert.equal(saved.messages[0].text,'<hide>秘密</hide># 开场\n🌸同一句。\n第2章 相逢\n同一句。');
 assert.equal(saved.messages[1],story.messages[1]);
 assert.equal(analyzeMessages(saved.messages,[rule]).messages[0].text,'# 开场\n🌸同一句。\n第2章 相逢\n同一句。');
 assert.deepEqual(chapters(saved,[rule]).map(h=>h.title),['开场','第2章 相逢']);
 assert.throws(()=>headings.prepare(saved,args,[],[rule]),/已变化/);
 const fresh=headings.read(saved,{query:'同一句'},[],[rule]);
 const retry=headings.prepare(saved,{revision:fresh.revision,headings:fresh.anchors.map((a,i)=>before(a.anchorId,args.headings[1-i].title))},[],[rule]);
 assert.equal(retry.skipped,2);assert.equal(retry.prepared.patch,undefined);
});

test('插入行保留原文档和实时源绑定，精确更新书签两端、绘图和人工排除区间',()=>{
 const story={...single('甲\n乙🌸\n隐丙'),cleanFile:{path:'synthetic.txt'},liveChat:true};
 story.messages[0].manualExcluded=[{from:6,to:7,groupId:'old'}];
 story.images=[{id:'img',afterId:'a',offset:2}];
 story.drawingDraft={afterId:'a',offset:5};story.plan=[{afterId:'a',offset:7}];
 story.bookmarks=[
  {start:addr('a',0),end:addr('a',2)},
  {start:addr('a',2),end:addr('a',5)}
 ];
 const revision=headings.read(story).revision;
 const {prepared}=headings.prepare(story,{revision,headings:[before('p2','Chapter 2')]});
 const saved={...story,...prepared.patch},added='Chapter 2\n'.length;
 assert.equal(saved.cleanFile,story.cleanFile);assert.equal(saved.liveChat,true);
 assert.equal(story.messages[0].text,'甲\n乙🌸\n隐丙');
 assert.deepEqual(saved.messages[0].manualExcluded,[{from:6+added,to:7+added,groupId:'old'}]);
 assert.equal(saved.bookmarks[0].end.offset,2);assert.equal(saved.bookmarks[1].start.offset,2+added);
 assert.equal(saved.bookmarks[1].end.offset,5+added);assert.equal(saved.bookmarks[1].excerpt,'乙🌸');
 assert.equal(saved.images[0].offset,2+added);assert.equal(saved.drawingDraft.offset,5+added);
 assert.equal(saved.plan[0].offset,7+added);
});

test('未定位、冲突、过期以及可能改变屏蔽规则的整批写入均不生效',()=>{
 const s=single('引子\n正文\n[END]'),r={...rule,start:'[START]',end:'[END]'};
 const page=headings.read(s,{},[r]);
 function execute(rows,story=s){return headings.prepare(story,{revision:page.revision,headings:rows},[r]);}
 assert.throws(()=>execute([before('p1','序幕'),before('p9','终章')]),/不存在/);
 assert.throws(()=>execute([before('p1','序幕'),before('p1','终章')]),/不同标题/);
 assert.throws(()=>execute([before('p2','[START]')]),/屏蔽范围/);
 assert.throws(()=>execute([before('p2','两\n章')]),/一行/);
 assert.throws(()=>execute([before('p1','序幕')],{...s,id:'other'}),/已变化/);
 assert.throws(()=>execute([before('p1','序幕')],{...s,messages:[{...s.messages[0],manualExcluded:[{from:0,to:1}]}]}),/已变化/);
 assert.equal(s.messages[0].text,'引子\n正文\n[END]');
 const dedup=execute([before('p1','序幕'),before('p1','序幕')]);
 assert.equal(dedup.inserted,1);assert.equal(dedup.skipped,1);
});

test('跨消息目录标题幂等，单消息千处插入仍按精确位置保留插图',()=>{
 const multi={id:'chat',messages:[{id:'a',text:'# 旧章'},{id:'b',text:'第一句'}]};
 const original=headings.read(multi);
 assert.equal(headings.prepare(multi,{revision:original.revision,headings:[before('p2','旧章')]}).inserted,0);
 const lines=Array.from({length:1050},(_,i)=>'段落'+i),story=single(lines.join('\n'));
 story.images=[{id:'im',afterId:'a',offset:story.messages[0].text.indexOf('段落1047')+2}];
 const page=headings.read(story);
 const rows=lines.map((_,i)=>before('p'+(i+1),'第'+(i+1)+'章'));
 const {prepared,inserted}=headings.prepare(story,{revision:page.revision,headings:rows});
 assert.equal(inserted,lines.length);
 const message=prepared.patch.messages[0];
 assert.equal(message.text,lines.map((line,i)=>rows[i].title+'\n'+line).join('\n'));
 assert.equal(prepared.patch.images[0].offset,message.text.indexOf('段落1047')+2);
});

test('批量查找使用同一修订号，逐项报告未找到、唯一和重复，不公开隐藏句子',()=>{
 const lines=['<hide>保密章首</hide>第一章 潮声','','启航','港口重逢','港口重逢','第二章 春雪',('雪'.repeat(360)+'烟火'),'港口重逢','港口重逢'];
 const story=single(lines.join('\n'));
 const batch=headings.read(story,{queries:['保密章首',' 烟火 ','港口重逢','烟火']},[rule]);
 assert.equal(batch.totalParagraphs,8);
 assert.deepEqual(batch.matches.map(r=>[r.query,r.total,r.anchors.length]),[['保密章首',0,0],['烟火',1,1],['港口重逢',4,3]]);
 assert.match(batch.matches[1].anchors[0].preview,/烟火/);
 assert.equal(batch.matches[1].anchors[0].anchorId,'p6');
 const more=headings.read(story,{query:'港口重逢',cursor:3},[rule]);
 assert.equal(more.anchors[0].anchorId,'p8');
 assert.equal(more.revision,batch.revision);
 assert.equal(headings.prepare(story,{revision:batch.revision,headings:[before('p6','烟火') ]},[rule]).inserted,1);
 const page=headings.read(story,{headingsOnly:true,limit:1},[rule]);
 assert.equal(page.total,2);assert.equal(page.anchors[0].anchorId,'p1');
 const last=headings.read(story,{headingsOnly:true,limit:1,cursor:page.nextCursor},[rule]);
 assert.equal(last.anchors[0].anchorId,'p5');assert.equal(last.nextCursor,null);
});

test('段号只计算可见自然段，跨消息返回指定次序和缺失位置',()=>{
 const story={id:'book',messages:[{id:'a',text:'\n 开始\r\n<hide>不公开</hide>\n'}, {id:'b',text:'后来\n\n最后'}]};
 const result=headings.read(story,{paragraphs:[3,1,99,3]},[rule]);
 assert.deepEqual(result.anchors.map(a=>a.anchorId),['p3','p1']);
 assert.deepEqual(result.missingParagraphs,[99]);
 assert.equal(result.total,2);assert.equal(result.totalParagraphs,3);
 for(const invalid of [{queries:[]},{queries:['']},{queries:['x'.repeat(161)]},{queries:Array(25).fill('x')},{paragraphs:[0]},{paragraphs:[1.5]},{paragraphs:Array(41).fill(1)},{paragraphs:[1],queries:['后来']},{queries:['后来'],cursor:1}]){
  assert.throws(()=>headings.read(story,invalid,[rule]));
 }
});
