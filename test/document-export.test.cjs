const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {saveAs,saveDraftAs,writeNewFile,writeHtmlExport}=require('../desktop/document-export.cjs');
const {read}=require('../desktop/document-edit.cjs');

async function folder(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'reader-export-test-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return name=>path.join(dir,name);
}

test('编辑副本 TXT 与净稿编辑器一致，图文 HTML 使用投影后的插图位置',async t=>{
 const file=await folder(t),source=file('导入.txt');
 const messages=[{id:'a',name:'<A>',text:'微风\r\n<script>',manualExcluded:[{from:0,to:2}]},{id:'b',name:'B',text:' 空行\n'}];
 const book={title:'春/风',messages,sources:[{path:source}],images:[{id:'i',afterId:'a',offset:2}]};
 const dataUrl='data:image/png;base64,aGVsbG8=';
 const options={getContext:()=>({target:book}),gallery:[{id:'i',dataUrl}],revision:read(book).revision};
 let selected=file('新文本');
 async function choose(config){
  assert.equal(config.defaultPath,'春_风 - 副本.txt');
  return {canceled:false,filePath:selected};
 }
 await fs.writeFile(source,'模拟导入原文');
 const result=await saveAs({...options,choose});
 assert.equal(result.filePath,selected+'.txt');assert.equal(await fs.readFile(result.filePath,'utf8'),read(book).text);
 selected=file('带图.html');await saveAs({...options,choose});
 const html=await fs.readFile(selected,'utf8');
 assert.ok(!html.includes('微风'));assert.ok(html.includes('<img src="'+dataUrl+'"'));assert.ok(html.includes('&lt;script&gt;'));
 assert.equal(await fs.readFile(source,'utf8'),'模拟导入原文');
 await assert.rejects(()=>saveAs({...options,choose,revision:'stale'}),/修改/);
 assert.deepEqual(await saveAs({...options,choose:async()=>({canceled:true})}),{canceled:true});
});

test('源文件、同一文件的硬链接和同名文件均不能覆盖；同时另存只创建一个文件',async t=>{
 const file=await folder(t),source=file('原件.txt'),alias=file('别名.txt');
 await fs.writeFile(source,'原文');await fs.link(source,alias);
 await assert.rejects(()=>writeNewFile(source,'修改',[{path:source}]),/源文件/);
 await assert.rejects(()=>writeNewFile(alias,'修改',[{path:source}]),/已存在/);
 assert.equal(await fs.readFile(source,'utf8'),'原文');
 await fs.unlink(source);
 await assert.rejects(()=>writeNewFile(source,'修改',[{path:source}]),/源文件/);
 const results=await Promise.allSettled(['甲','乙'].map(s=>writeNewFile(file('竞态.txt'),s)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected').length,1);
 assert.ok(['甲','乙'].includes(await fs.readFile(file('竞态.txt'),'utf8')));
});

test('原有 HTML 导出可更新自选导出副本，并保护导入源文件及其别名',async t=>{
 const file=await folder(t),source=file('导入.txt'),sources=[{path:source}];
 await fs.writeFile(source,'原文');await fs.link(source,file('硬链接.html'));
 await assert.rejects(()=>writeHtmlExport(source,'新导出',sources),/源文件/);
 await assert.rejects(()=>writeHtmlExport(file('硬链接.html'),'新导出',sources),/源文件/);
 await writeHtmlExport(file('我的导出.html'),'第一次',sources);
 await writeHtmlExport(file('我的导出.html'),'第二次',sources);
 assert.equal(await fs.readFile(file('我的导出.html'),'utf8'),'第二次');
 assert.equal(await fs.readFile(source,'utf8'),'原文');
});

test('保存冲突后把当前草稿另存成 TXT，无需重新读取已经变更的书',async t=>{
 const file=await folder(t),source=file('原书.txt'),text='  未保存的新一段。\n\n';
 await fs.writeFile(source,'原文');
 let filePath=source;
 const args={title:'原书',text,sources:[{path:source}],choose:async config=>{
  assert.deepEqual(config.filters[0].extensions,['txt']);return {canceled:false,filePath};
 }};
 await assert.rejects(()=>saveDraftAs(args),/源文件/);assert.equal(await fs.readFile(source,'utf8'),'原文');
 filePath=file('救援.html');await assert.rejects(()=>saveDraftAs(args),/TXT/);
 filePath=file('救援');const saved=await saveDraftAs(args);assert.equal(await fs.readFile(saved.filePath,'utf8'),text);
 await assert.rejects(()=>saveDraftAs(args),/已存在/);
 assert.deepEqual(await saveDraftAs({...args,choose:async()=>({canceled:true})}),{canceled:true});
});
