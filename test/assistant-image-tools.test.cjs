const test=require('node:test');
const assert=require('node:assert/strict');
const tools=require('../desktop/assistant-image-tools.cjs');
const chapters=require('../desktop/chapter-headings.cjs');
const layout=require('../story-layout.js');

function fixture(){
 const story={id:'harbor',messages:[
  {id:'m1',text:'[隐藏]风[私语]停了🌙。[批注]\r\n\r\n船靠岸。'},
  {id:'m2',text:'第二天。'}
 ],images:[]};
 const image=(id,extra={})=>({id,sourceStoryId:story.id,asset:'mock.png',caption:'海港 '+id,...extra});
 const gallery=[image('old',{afterId:'m1',offset:2}),image('pending',{afterId:'m2'}),image('new'),
  image('foreign',{sourceStoryId:'other'}),image('lost',{missing:true}),image('trash',{deletedAt:1}),image('cover',{kind:'cover'})];
 story.images.push({...gallery[0],pending:false},{...gallery[1],pending:true});
 const rules=[{enabled:true,start:'[',end:']',includeBounds:true}];
 const prepare=(placements,extra={})=>tools.prepare(story,{storyId:story.id,placements,...extra},gallery,rules);
 return {story,gallery,rules,prepare};
}
test('图库助手按本书分页，忽略封面、缺失和已删图片，只返回精简资料',()=>{
 const {story,gallery}=fixture();
 const first=tools.read(story,{limit:2},gallery);
 assert.equal(first.total,3);assert.equal(first.nextCursor,2);
 assert.deepEqual(first.images.map(i=>[i.imageId,i.inserted]),[['new',false],['pending',false]]);
 const last=tools.read(story,{cursor:first.nextCursor,limit:2},gallery);
 assert.equal(last.nextCursor,null);assert.equal(last.images[0].inserted,true);
 assert.equal(tools.read(story,{query:'海港 new'},gallery).total,1);
 assert.doesNotMatch(JSON.stringify(first),/mock\.png|dataUrl|隐藏/);
});
test('将同一批图库图按可见段末插入，正确投影屏蔽的内容，保留其他图并可幂等重试',()=>{
 const {story,gallery,rules,prepare}=fixture();
 const {revision,anchors}=chapters.read(story,{},rules);
 assert.equal(anchors[0].preview,'风停了🌙。');
 assert.deepEqual([...chapters.resolveParagraphEnds(story,['p3','p2'],revision,rules)],[
  ['p2',{messageId:'m1',offset:story.messages[0].text.replaceAll('\r\n','\n').length}],['p3',{messageId:'m2',offset:4}]
 ]);
 const placements=[{imageId:'new',anchorId:'p1'},{imageId:'pending',anchorId:'p1'},{imageId:'old',anchorId:'p2'}];
 const saved=prepare(placements,{revision});
 assert.equal(saved.result.inserted,2);assert.equal(saved.result.alreadyInserted,1);
 assert.deepEqual(saved.result.placements.map(p=>p.inserted),[true,true,false]);
 assert.equal(saved.result.placements[0].offset,story.messages[0].text.indexOf('[批注]'));
 assert.deepEqual(saved.patch.images.map(i=>i.id),['old','new','pending']);
 assert.equal(saved.patch.images[0].offset,2);
 assert.equal(story.images[1].pending,true);assert.equal(gallery[2].offset,undefined);
 Object.assign(story,saved.patch);
 assert.equal(layout.insertedImages(story).size,3);
 assert.deepEqual(prepare(placements,{revision}).patch,{});
});
test('支持精确消息位置和图片旧位置，单条错误、位置失效和跨书时整批不改动',()=>{
 const {story,gallery,rules,prepare}=fixture();
 const version=chapters.read(story,{},rules).revision;
 assert.deepEqual(prepare([{imageId:'pending'}]).result.placements[0],{imageId:'pending',afterId:'m2',offset:4,inserted:true});
 assert.equal(prepare([{imageId:'new',afterId:'m2',offset:1}]).result.placements[0].offset,1);
 for(const entry of [{imageId:'new'},{imageId:'new',afterId:'none'},{imageId:'new',afterId:'m2',offset:100},
  {imageId:'new',anchorId:'p5'},{imageId:'new',anchorId:'p1',offset:0},
  {imageId:'foreign',afterId:'m1'},{imageId:'lost',afterId:'m1'},{imageId:'trash',afterId:'m1'},
  {imageId:'cover',afterId:'m1'},{imageId:'new',messageId:'m1'},{imageId:'pending',afterId:'m1'}]){
  assert.throws(()=>prepare([{imageId:'pending'},entry],{revision:version}));
 }
 assert.throws(()=>tools.prepare(story,{storyId:'other',placements:[{imageId:'new',afterId:'m1'}]},gallery),/书籍/);
 story.messages[0].manualExcluded=[{from:0,to:10}];
 assert.throws(()=>prepare([{imageId:'new',anchorId:'p2'}],{revision:version}),/已变化/);
 assert.equal(story.images.length,2);assert.equal(story.images[1].pending,true);
});
