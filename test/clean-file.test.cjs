const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const clean=require('../desktop/clean-file.cjs');

async function setup(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-clean-txt-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const source=path.join(dir,'原稿.txt'),target=path.join(dir,'净稿.txt');
 await fs.writeFile(source,'原始正文');
 const book={id:'s',title:'草稿',messages:[{id:'m',text:'第一段。'}],useGlobalRules:true,contentRevision:1,sources:[{path:source}]};
 book.cleanFile=await clean.create(target,'第一段。',book.sources,clean.version(book,[],[]));
 return {book,source,target,dir};
}
test('净稿逐次同步编辑、追加和新规则；未变的文字不会反复写盘',async t=>{
 const {book,source,target}=await setup(t),firstIdentity=book.cleanFile.identity;
 await clean.synchronize(book,book.sources);assert.equal(book.cleanFile.identity,firstIdentity);
 book.messages[0].text='第一段，已编辑。';book.contentRevision++;
 await clean.synchronize(book,book.sources);assert.equal(book.cleanFile.issue,'');assert.equal(await fs.readFile(target,'utf8'),'第一段，已编辑。');
 book.messages.push({id:'n',text:'{待隐藏}保留的追加文字。'});book.contentRevision++;
 await clean.synchronize(book,book.sources);assert.equal(await fs.readFile(target,'utf8'),'第一段，已编辑。\n{待隐藏}保留的追加文字。');
 const rule={enabled:true,includeBounds:true,start:'{',end:'}'};
 await clean.synchronize(book,book.sources,[],[rule]);assert.equal(await fs.readFile(target,'utf8'),'第一段，已编辑。\n保留的追加文字。');
 assert.equal(await fs.readFile(source,'utf8'),'原始正文');
});
test('外部修改或移动净稿后持续同步暂停，保留新文字并能重新绑定',async t=>{
 const {book,target,dir}=await setup(t);
 await fs.writeFile(target,'外部新内容');book.messages[0].text='程序内的副本';book.contentRevision++;
 await clean.synchronize(book,book.sources);assert.match(book.cleanFile.issue,/其他程序/);assert.equal(await fs.readFile(target,'utf8'),'外部新内容');
 const second=path.join(dir,'第二份.txt');
 book.cleanFile=await clean.create(second,book.messages[0].text,book.sources,clean.version(book,[],[]));
 await fs.rename(second,second+'.moved');book.messages[0].text='再次编辑';book.contentRevision++;
 await clean.synchronize(book,book.sources);assert.match(book.cleanFile.issue,/移动或删除/);await assert.rejects(fs.stat(second),{code:'ENOENT'});
 assert.equal(await fs.readFile(second+'.moved','utf8'),'程序内的副本');
});
