const {test}=require('node:test');
const assert=require('node:assert/strict');
const {create,createBillingTracker}=require('../desktop/book-image-queue.cjs');

test('两本书占用绘图位置后，其余按申请顺序进入；取消和重复释放不会误放行',async()=>{
  const queue=create(2);
  const request=controller=>queue.acquire(controller.signal);
  const a=await request(new AbortController());
  const b=await request(new AbortController());
  assert.equal(queue.full,true);
  const canceled=new AbortController();
  const skipped=request(canceled);
  const granted=[];
  const next=id=>request(new AbortController()).then(release=>{granted.push(id);return release;});
  const third=next('第三本'),fourth=next('第四本');
  canceled.abort();
  await assert.rejects(skipped,{name:'AbortError'});
  assert.deepEqual(granted,[]);
  b();
  const releaseThird=await third;
  b();
  await Promise.resolve();
  assert.deepEqual(granted,['第三本']);
  a();
  const releaseFourth=await fourth;
  assert.deepEqual(granted,['第三本','第四本']);
  releaseThird();releaseFourth();
  assert.equal(queue.full,false);
});

test('默认十个绘图位置；运行中调高会按原顺序放行，调低等待已有任务自然完成',async()=>{
  const queue=create();
  assert.equal(queue.limit,10);
  const control=new AbortController();
  const releases=[];
  const entered=[];
  const jobs=Array.from({length:14},(_,id)=>queue.acquire(control.signal).then(release=>{
    entered.push(id);
    releases[id]=release;
  }));
  await Promise.all(jobs.slice(0,10));
  assert.deepEqual(entered,[0,1,2,3,4,5,6,7,8,9]);
  queue.setLimit(12);
  await Promise.all(jobs.slice(10,12));
  assert.deepEqual(entered.slice(10),[10,11]);
  queue.setLimit(2);
  for(const release of releases.slice(0,10))release();
  await Promise.resolve();
  assert.equal(entered.length,12);
  assert.equal(queue.full,true);
  releases[10]();
  await jobs[12];
  assert.equal(entered.at(-1),12);
  releases[11]();
  await jobs[13];
  assert.equal(entered.at(-1),13);
  releases[12]();releases[13]();
  assert.equal(queue.full,false);
});

test('接受大于十的并发数；非法值保留上次的设置',()=>{
  const queue=create();
  queue.setLimit(25);
  for(const value of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'3',null]){
    assert.throws(()=>queue.setLimit(value));
    assert.equal(queue.limit,25);
  }
});

test('两笔绘图重叠且后发先完成时，两张均不可单独核对；后续独占恢复正常',()=>{
  const tracker=createBillingTracker(),a=tracker.begin();
  a.submit();
  const b=tracker.begin();
  b.submit();b.received();b.end();
  a.received();a.end();
  assert.equal(a.concurrent,true);
  assert.equal(b.concurrent,true);
  const c=tracker.begin();
  c.submit();c.received();c.end();
  assert.equal(c.concurrent,false);
});

test('第一张已收到但仍在核对余额时，后一张新提交只影响第一张的差额',()=>{
  const tracker=createBillingTracker(),a=tracker.begin();
  a.submit();a.received();
  const b=tracker.begin();
  b.submit();a.end();b.received();b.end();
  assert.equal(a.concurrent,true);
  assert.equal(b.concurrent,false);
});

test('另一任务只查询余额并在提交前取消，不影响已运行的图片',()=>{
  const tracker=createBillingTracker(),a=tracker.begin();
  a.submit();
  const canceled=tracker.begin();
  canceled.end();
  a.received();a.end();
  assert.equal(a.concurrent,false);
});

test('影响另一张账单的请求仅在明确被服务拒绝后排除',()=>{
  for(const rejected of [true,false]){
    const tracker=createBillingTracker(),saved=tracker.begin();
    saved.submit();
    const failed=tracker.begin();
    failed.submit();failed.end(rejected);
    saved.received();
    assert.equal(saved.concurrent,!rejected);
    saved.end();
  }
});
