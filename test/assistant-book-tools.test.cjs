const test=require('node:test');
const assert=require('node:assert/strict');
const tools=require('../desktop/assistant-book-tools.cjs');

function context(){
  const story={id:'book',title:'雨夜',messages:[
    {id:'a',text:'第一章 渡口\n[私稿]细雨。\n船靠岸了。'},
    {id:'b',text:'第二章 灯火\n人群散去。\n船靠岸了。'}
  ],images:[
    {id:'orphan',afterId:'missing'},{id:'draft',afterId:'a',pending:true},{id:'cover',afterId:'a',kind:'cover'},
    {id:'last',afterId:'b',caption:'木船',dataUrl:'data:image/png;base64,private'},{id:'first',afterId:'a',offset:0}
  ]};
  return {story,shelfSummaries:()=>[{id:'book',title:'雨夜',messageCount:2,cover:'secret'},{id:'other',title:'其他',messageCount:1}],
    effectiveRules:()=>[{start:'[',end:']',includeBounds:true,enabled:true}]};
}

test('助手分页查看书架、正式目录和真实插图，只返回操作需要的资料',()=>{
  const ctx=context();
  const shelf=tools.read('list_books',{limit:1},ctx);
  assert.equal(shelf.storyId,'book');
  assert.equal(shelf.nextCursor,1);
  assert.equal(shelf.total,2);
  assert.deepEqual(shelf.books,[{storyId:'book',title:'雨夜',messageCount:2}]);
  assert.deepEqual(tools.read('inspect_book',{},ctx),{storyId:'book',title:'雨夜',messageCount:2,bookmarkCount:0,imageCount:2});
  const chapters=tools.read('inspect_book',{section:'chapters'},ctx).items;
  assert.deepEqual(chapters.map(c=>[c.title,c.fallback]),[['第一章 渡口',false],['第二章 灯火',false]]);
  const images=tools.read('inspect_book',{section:'images'},ctx).items;
  assert.deepEqual(images.map(i=>i.imageId),['first','last']);
  assert.ok(!JSON.stringify(images).includes('private'));
  assert.throws(()=>tools.read('list_books',{limit:0},ctx),/分页/);
});

test('书签由唯一的可见原文定位，可复用、列出及按本书 ID 移除',()=>{
  const ctx=context(),storyId=ctx.story.id;
  const prepare=(name,args)=>tools.prepare(name,{storyId,...args},ctx);
  assert.throws(()=>prepare('add_bookmark',{text:'船靠岸了。'}),/多处/);
  assert.throws(()=>prepare('add_bookmark',{text:'私稿'}),/找不到/);
  assert.throws(()=>prepare('add_bookmark',{text:'细雨。',storyId:'other'}),/书籍/);
  const add=prepare('add_bookmark',{text:'细雨。'});
  assert.equal(ctx.story.bookmarks,undefined);
  Object.assign(ctx.story,add.patch);
  const marks=tools.read('inspect_book',{section:'bookmarks'},ctx).items;
  assert.equal(marks.length,1);
  assert.equal(marks[0].start.offset,ctx.story.messages[0].text.indexOf('细雨。'));
  assert.equal(marks[0].bookmarkId,add.result.bookmarkId);
  const same=prepare('add_bookmark',{text:'细雨。'});
  assert.equal(same.result.bookmarkId,add.result.bookmarkId);
  assert.equal(same.result.changed,false);
  assert.deepEqual(same.patch,{});
  const specific=prepare('add_bookmark',{messageId:'b',text:'船靠岸了。'});
  Object.assign(ctx.story,specific.patch);
  assert.throws(()=>prepare('remove_bookmark',{bookmarkId:'unknown'}),/找不到/);
  Object.assign(ctx.story,prepare('remove_bookmark',{bookmarkId:add.result.bookmarkId}).patch);
  assert.equal(ctx.story.bookmarks.length,1);
  assert.equal(ctx.story.bookmarks[0].id,specific.result.bookmarkId);
});

test('助手改名核对原名与目标书，重复操作返回未修改且保留底图与来源',()=>{
  const ctx=context(),id=ctx.story.id;
  ctx.story.cover={title:'旧排版'};ctx.story.sources=[{name:'导入.txt'}];
  const rename=(title,expectedTitle,storyId=id)=>tools.prepare('rename_book',{storyId,title,expectedTitle},ctx);
  assert.throws(()=>rename('渡口','别的旧名'),/已变化/);
  assert.throws(()=>rename('渡口','雨夜','other'),/书籍/);
  assert.throws(()=>rename('a'.repeat(201),'雨夜'),/1–200/);
  const change=rename(' 渡口 ','雨夜');
  assert.equal(ctx.story.title,'雨夜');
  assert.deepEqual(change.result,{storyId:id,title:'渡口',changed:true});
  Object.assign(ctx.story,change.patch);
  assert.equal(rename('渡口','雨夜').result.changed,false);
  assert.equal(ctx.story.cover.title,'旧排版');
  assert.equal(ctx.story.sources[0].name,'导入.txt');
});
