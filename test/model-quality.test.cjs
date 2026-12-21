const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
test('多本书同时收到模型返回时，所有统计都写入同一份文件',async t=>{
 const dir=await fs.mkdtemp(path.resolve(__dirname,'../.reader-test/quality-parallel-'));
 const file=path.join(dir,'quality.json');
 t.after(async()=>{await fs.unlink(file);await fs.rmdir(dir);});
 const quality=require('../desktop/model-quality.cjs').create(file);
 const writes=Array.from({length:12},(_,index)=>quality.record({kind:'clean',ok:index%3!==0,attempts:1}));
 const summary=await quality.info();
 await Promise.all(writes);
 assert.equal(summary.total,12);assert.equal(summary.failed,4);
 assert.equal(JSON.parse(await fs.readFile(file,'utf8')).length,12);
});
test('可靠性统计重启保留，区分首次失败与最终失败，取消排除，不保存原文',async()=>{const dir=await fs.mkdtemp(path.resolve(__dirname,'../.reader-test/quality-')),file=path.join(dir,'quality.json'),make=()=>require('../desktop/model-quality.cjs').create(file);try{const q=make();assert.equal((await q.info()).rate,null);await q.record({kind:'role',ok:true,attempts:1,raw:'私人原文'});await q.record({kind:'plan',ok:true,attempts:2});await q.record({kind:'scan',ok:false,attempts:2});await q.record({kind:'cast',ok:false,attempts:1,canceled:true});const r=await make().info();assert.equal(r.total,3);assert.equal(r.failed,1);assert.equal(r.firstFailed,2);assert.equal(r.rate,1/3);assert.equal(r.canceled,1);assert.ok(!(await fs.readFile(file,'utf8')).includes('私人原文'));}finally{await fs.unlink(file);await fs.rmdir(dir);}});
