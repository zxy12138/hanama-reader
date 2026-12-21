const test=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('../desktop/assistant-chapter-session.cjs');

const read='read_chapter_anchors',write='insert_chapter_headings';
function fakeReader(revision='A',total=9){
  return ({cursor=0,limit=2})=>{
    const n=Math.min(limit,Math.max(0,total-cursor));
    const anchors=Array.from({length:n},(_,i)=>({anchorId:'p'+(cursor+i+1),preview:'测试段落'+(cursor+i+1)}));
    return {storyId:'story',revision,total,anchors,nextCursor:cursor+n<total?cursor+n:null};
  };
}
function record(s,args,result){
  const message={role:'tool',content:JSON.stringify(result)};
  s.record(read,args,result,message);
  return message;
}
test('连续省略游标翻页，显式回首页，读完后空页，定点查找保持原样',async()=>{
  const s=create(),page=fakeReader('A',5);
  for(const expected of [0,2,4,5,5])assert.equal((await s.lookup({},page)).cursorUsed,expected);
  assert.equal(s.resumePage,undefined);
  assert.equal((await s.lookup({cursor:0},page)).cursorUsed,0);
  assert.deepEqual(s.resumePage,{storyId:'story',revision:'A',nextCursor:2});
  for(const args of [{query:'片段'},{queries:['片段']},{paragraphs:[2]},{headingsOnly:true}]){
    const query=await s.lookup(args,received=>{assert.deepEqual(received,args);return page({});});
    assert.equal(query.cursorUsed,undefined);
    assert.equal((await s.lookup({},page)).cursorUsed,0);
  }
});
test('同一本书同一版续读，显式或隐式复用过期游标均回首页',async()=>{
  const saved={storyId:'story',revision:'A',nextCursor:5};
  assert.equal((await create(saved).lookup({},fakeReader())).cursorUsed,5);
  for(const args of [{},{cursor:5}]){
    const s=create(saved);
    const page=await s.lookup(args,fakeReader('B'));
    assert.equal(page.cursorUsed,0);assert.match(page.navigation,/正文已变化/);
    assert.deepEqual(s.resumePage,{storyId:'story',revision:'B',nextCursor:2});
    s.record(write,{}, {inserted:1,skipped:0}, {});
    assert.equal(s.resumePage,undefined);
  }
});
test('章节使用同一条消息的调用上限，重复翻页提前停止，暂停时记录真实落点及写入',()=>{
  const s=create(),page=fakeReader('A',100);
  for(let i=1;i<=10;i++){
    record(s,{},page({cursor:i*2}));
    assert.equal(s.endRound(i),undefined);
  }
  assert.ok(s.roundLimit>10);
  s.record(write,{}, {inserted:3,skipped:2}, {});
  s.endRound(11);
  for(let i=12;i<=14;i++){
    const msg=record(s,{},page({cursor:20}));
    assert.match(JSON.parse(msg.content).guidance,/位置本轮已读/);
    assert.equal(s.endRound(i),i===14?'stall':undefined);
  }
  assert.match(s.describe('stall'),/新增 3 个章节标题，跳过 2/);
  assert.match(s.describe('stall'),/cursor=22/);
  const chat=create();
  for(let i=1;i<=8;i++)assert.equal(chat.endRound(i),undefined);
  assert.equal(chat.roundLimit,32);
  const limited=create(undefined,2);
  record(limited,{},page({}));
  assert.equal(limited.endRound(1),undefined);
  record(limited,{},page({cursor:2}));
  assert.equal(limited.endRound(2),'limit');
  assert.match(limited.describe('limit'),/2 次模型调用/);
});
test('并行返回的预览完整送达，后续回合压缩旧页保留工具顺序',()=>{
  const s=create(),page=fakeReader('A',300);
  function bigPage(cursor){
    const result=page({cursor,limit:100});
    result.anchors.forEach(a=>{a.preview='测试'.repeat(80);});
    return record(s,{},result);
  }
  const first=bigPage(0),second=bigPage(100);
  s.endRound(1);
  for(const msg of [first,second])assert.equal(JSON.parse(msg.content).anchors.length,100);
  const third=bigPage(200);
  s.endRound(2);
  assert.equal(JSON.parse(first.content).firstAnchor,'p1');
  assert.equal(JSON.parse(second.content).lastAnchor,'p200');
  assert.equal(JSON.parse(third.content).anchors.length,100);
});
