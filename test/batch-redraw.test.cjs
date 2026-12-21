const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const batch=require('../desktop/batch-redraw.cjs');
const {WorkspaceStore}=require('../desktop/workspace-store.cjs');

function setup(){
 const story={id:'book',title:'Book',messages:[{id:'m',text:'text'}],images:[{id:'a',afterId:'m',offset:1}]};
 const gallery=[{id:'a',prompt:'forest'},{id:'b',prompt:'lake',sourceStoryId:'other'}];
 const args={storyId:'book',imageIds:['a','b'],instruction:'warm light'};
 const plan=batch.plan(story,gallery,{},null,args,null);
 const make=()=>batch.create(story,plan,{...args,token:plan.quote.token},null);
 const calls=[];
 const io={gallery,save:async()=>{},persistResult:async()=>{},explain:e=>e.message,
  rewrite:async item=>{calls.push('rewrite '+item.imageId);return {prompt:item.imageId+' sunset'};},
  prepare:item=>item.edited,
  generate:async(input,key,beforeSubmit)=>{await beforeSubmit();calls.push('draw '+input.prompt);gallery.push({id:'new '+key,batchRedrawKey:key});}};
 return {story,gallery,args,plan,make,io,calls};
}

test('估算绑定书、图片顺序、位置与绘图参数，进度仅保留必要字段',()=>{
 const {story,gallery,args,plan,make}=setup();
 assert.equal(plan.quote.inserted,1);assert.equal(plan.quote.count,2);assert.ok(plan.quote.paidTotal>0);
 assert.deepEqual(plan.items.map(i=>i.replace),[true,false]);
 const different=()=>batch.plan(story,gallery,{width:832},null,args,null);
 assert.notEqual(different().quote.token,plan.quote.token);
 assert.throws(()=>batch.create(story,different(),{...args,token:plan.quote.token},null),/重新核对/);
 assert.throws(()=>batch.plan(story,gallery,{},null,{...args,imageIds:['a','a']}),/重复/);
 assert.throws(()=>batch.plan(story,gallery,{},null,{...args,storyId:'other'}),/切换/);
 const job=make(),secure=batch.plan(story,gallery,{apiKey:'fake-only'},null,args,null);
 assert.ok(!JSON.stringify(secure.items).includes('fake-only'));
 assert.throws(()=>batch.requireCurrent(job,{jobId:job.id,cursor:9}),/进度/);
 assert.throws(()=>batch.create(story,plan,{...args,token:plan.quote.token},job),/已有/);
});

test('暂停后使用已保存的改词，已提交的图片收妥后才停止',async()=>{
 const {make,io,calls}=setup(),job=make();
 await batch.run(job,undefined,{...io,save:async()=>{if(job.items[0].phase==='ready')job.pauseRequested=true;}});
 assert.deepEqual(calls,['rewrite a']);assert.equal(job.status,'paused');
 await batch.run(job,undefined,{...io,generate:async(...a)=>{await io.generate(...a);job.pauseRequested=true;}});
 assert.deepEqual(calls,['rewrite a','draw a sunset']);assert.equal(job.cursor,1);assert.equal(job.status,'paused');
 await batch.run(job,undefined,io);
 assert.equal(job.status,'completed');assert.deepEqual(calls,['rewrite a','draw a sunset','rewrite b','draw b sunset']);
 assert.ok(!job.items.some(i=>i.edited));
});

test('已失效的段落与偏移只生成图库版本；旧版段末位置仍可原位替换',()=>{
 const {story,gallery,args}=setup();
 story.images.push({id:'b',afterId:'removed',offset:1});
 const selection=new Set(args.imageIds);
 assert.deepEqual([...batch.placements(story,selection).keys()],['a']);
 assert.equal(batch.plan(story,gallery,{},null,args).quote.inserted,1);
 story.images[0].offset=50;
 assert.equal(batch.placements(story,selection).size,0);
 delete story.images[0].offset;
 assert.equal(batch.placements(story,selection).get('a'),story.images[0]);
});

test('明确拒绝可续跑，可能扣费的请求只允许显式重试或跳过',async()=>{
 const {make,io,calls}=setup(),job=make();
 const fault=status=>({...io,generate:async(p,k,beforeSubmit)=>{await beforeSubmit();throw Object.assign(Error('provider'),{status});}});
 await batch.run(job,undefined,fault(429));
 assert.equal(job.status,'failed');assert.equal(job.items[0].phase,'ready');
 await batch.run(job,undefined,fault(502));
 assert.equal(job.status,'uncertain');assert.equal(job.cursor,0);
 await assert.rejects(batch.run(job,undefined,io),/核对/);
 await batch.run(job,'skip',io);
 assert.equal(batch.summary(job).skipped,1);
 assert.deepEqual(calls,['rewrite a','rewrite b','draw b sunset']);
});

test('图片已到但写盘失败时保留待确认状态，同一回执恢复后只处理下一张',async()=>{
 const {make,io,gallery,calls}=setup(),job=make();
 await batch.run(job,undefined,{...io,generate:async(p,k,beforeSubmit)=>{
  await beforeSubmit();gallery.push({id:'saved',batchRedrawKey:k});throw Error('本地保存失败');
 },persistResult:async()=>{throw Error('磁盘已满');}});
 assert.equal(job.status,'uncertain');assert.equal(job.cursor,0);assert.match(job.error,/磁盘已满/);
 await batch.run(job,'skip',io);
 assert.deepEqual(calls,['rewrite a','rewrite b','draw b sunset']);
 assert.equal(batch.summary(job).done,2);
});

test('独立检查点可读旧存档，重启匹配图片回执，清空后不从旧书架复活',async t=>{
 const {story,make}=setup(),dir=await fs.mkdtemp(path.join(os.tmpdir(),'hanama-batch-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'story.json'),store=()=>new WorkspaceStore(file);
 await fs.writeFile(file,JSON.stringify({story,rules:[]}));
 const first=store();await first.load();assert.equal(first.batchRedraw,null);
 const job=make();job.status='running';job.items[0].phase='generating';first.batchRedraw=job;
 first.gallery.push({id:'generated',batchRedrawKey:job.id+':0'});
 await first.save(story,[]);await first.saveBatch();
 const second=store();await second.load();batch.recover(second.batchRedraw,second.gallery);
 assert.equal(second.batchRedraw.cursor,1);assert.equal(second.batchRedraw.status,'paused');
 const interrupted=structuredClone(job);batch.recover(interrupted,[]);
 assert.equal(interrupted.status,'uncertain');assert.equal(interrupted.cursor,0);
 second.batchRedraw=null;await second.saveBatch();
 const third=store();await third.load();assert.equal(third.batchRedraw,null);
 await fs.writeFile(file+'.batch-redraw.json','{}');
 const broken=store();assert.equal((await broken.load()).story.id,story.id);
 assert.equal(broken.batchRedraw,null);assert.match(broken.batchError,/格式/);
});
