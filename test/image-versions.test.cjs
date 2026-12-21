const {test}=require('node:test');
const assert=require('node:assert/strict');
const history=require('../desktop/image-versions.cjs');
const {insertedImages}=require('../story-layout.js');
const image=(id,fields={})=>({id,dataUrl:'data:image/png;base64,YQ==',sourceStoryId:'book',...fields});
function story(images){return {id:'book',messages:[{id:'m',text:'甲乙丙。'},{id:'m2',text:'另一段。'}],images};}
const keys=book=>[...insertedImages(book).keys()];

test('按重绘关系读取旧图、同一张衍生出的分支和仅保存到图库的版本，排除恰好同锚点的陌生图',()=>{
 const original=image('original'),v1=image('v1',{redrawOf:'original'}),v2=image('v2',{redrawOf:'v1'});
 const gallery=[original,v1,v2,image('branch',{redrawOf:'original'}),image('other',{afterId:'m',offset:2})];
 const book=story([{...original,pending:true}, {...v1,pending:true},{...v2,afterId:'m',offset:2},gallery.at(-1)]);
 const result=history.versions(book,gallery,'branch');
 assert.equal(result.currentImageId,'v2');assert.equal(result.redrawCount,3);
 assert.deepEqual(result.versions.map(v=>[v.id,v.isOriginal]),[['original',true],['v1',false],['v2',false],['branch',false]]);
 assert.ok(result.versions.every(v=>v.dataUrl.startsWith('hanama-image://asset/')));
});
test('将历史版本换到当前图位，保留移动后的字符偏移、同偏移的顺序及任务收据；重复操作拒绝',()=>{
 const a=image('a',{bookJobKey:'job:0',seed:1}),b=image('b',{redrawOf:'a',batchRedrawKey:'batch:0',seed:2}),other=image('other');
 const book=story([{...a,afterId:'m',offset:1,pending:true},{...b,afterId:'m2',offset:2},{...other,afterId:'m2',offset:2}]);
 const gallery=[a,b,other],before=structuredClone(book);
 const undo=history.useVersion(book,gallery,'b','a');
 assert.deepEqual(keys(book),['a','other']);
 assert.deepEqual([book.images[1].afterId,book.images[1].offset,book.images[1].seed],['m2',2,1]);
 assert.equal(book.images.filter(p=>p.bookJobKey==='job:0').length,1);assert.equal(book.images[0].batchRedrawKey,'batch:0');
 assert.throws(()=>history.useVersion(book,gallery,'b','a'),/已变化/);
 undo();assert.deepEqual(book,before);assert.equal(a.pending,undefined);
});
test('同族的其他正文位置受保护，跨书生成的另一个分支不能覆盖本书',()=>{
 const a=image('a',{sourceStoryId:'foreign'}),b=image('b',{redrawOf:'a'}),c=image('c',{redrawOf:'a'}),x=image('x',{redrawOf:'a',sourceStoryId:'foreign'});
 const gallery=[a,b,c,x],book=story([{...a,afterId:'m',offset:1},{...b,afterId:'m',offset:1}]);
 const selected=history.versions(book,gallery,'a');
 assert.equal(selected.currentImageId,'a');assert.equal(selected.versions.find(p=>p.id==='b').placedElsewhere,true);
 assert.equal(history.versions(book,gallery,'c').currentImageId,null);
 assert.throws(()=>history.useVersion(book,gallery,'a','b'),/其他位置/);
 assert.throws(()=>history.useVersion(book,gallery,'a','x'),/不属于/);
 const sourceOnly=history.versions(book,gallery,'x');
 assert.deepEqual(sourceOnly.versions.map(p=>p.id),['a','x']);assert.equal(sourceOnly.currentImageId,null);
 assert.deepEqual(keys(book),['a','b']);
});
test('已删除和缺失的中间图仅用于连通关系。彻底删除旧中间节点后仍能切换原图和其他版本',()=>{
 const a=image('a'),b=image('b',{redrawOf:'a',deletedAt:1}),c=image('c',{redrawOf:'b'}),d=image('d',{redrawOf:'c',missing:true});
 const gallery=[a,b,c,d],book=story([{...c,afterId:'m'}]);
 assert.deepEqual(history.versions(book,gallery,'c').versions.map(v=>v.id),['a','c']);
 history.preserveLinksBeforePurge(gallery,b);
 assert.equal(c.redrawRootId,'a');gallery.splice(gallery.indexOf(b),1);
 assert.equal(history.rootForRedraw(book,gallery,'c'),'a');
 history.useVersion(book,gallery,'c','a');
 assert.deepEqual(keys(book),['a']);assert.equal(Object.hasOwn(book.images[0],'offset'),false);
});
