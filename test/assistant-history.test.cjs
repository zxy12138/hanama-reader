const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const history = require('../desktop/assistant-history.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'hanama-chat-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return {dir, open:()=>history.create(dir,()=>{})};
}

test('中断、失败保留可见消息，只用当前服务已完成的对话续聊', async t => {
  const {open} = await fixture(t);
  const previous = open();
  const first = await previous.begin('book','先前的问题');
  await first.finish('先前的回复','provider-a');
  const second = await previous.begin('book','另一个问题');
  await second.tool('get_story',true);
  assert.equal((await previous.history('book')).turns[1].pending,true);
  const reopened = open(), view = await reopened.history('book');
  assert.match(view.turns[1].error,/中断/);
  assert.deepEqual(view.turns[1].trace,[{tool:'get_story',success:true}]);
  const third = await reopened.begin('book','接着问');
  assert.deepEqual(third.context('provider-a').map(m=>m.content),['先前的问题','先前的回复']);
  assert.deepEqual(third.context('provider-b'),[]);
  await third.finish('','provider-a','连接失败');
  assert.equal((await open().history('book')).turns[2].error,'连接失败');
  assert.deepEqual((await open().history('other-book')).turns,[]);
});

test('永久删除与书架同步，写入失败可回滚，意外退出后按书架状态恢复',async t=>{
  const {open,dir} = await fixture(t);
  const store = open();
  const turn = await store.begin('book','你好');
  await turn.finish('你好！','same-model');
  await assert.rejects(store.forgetWith('book',async()=>{throw Error('模拟存档失败');}),/存档失败/);
  assert.equal((await store.history('book')).turns.length,1);
  const [name] = await fs.readdir(dir), file = path.join(dir,name);
  await fs.rename(file,file+'.deleting');
  await open().recoverDeletes(['book']);
  assert.equal((await store.history('book')).turns.length,1);
  await fs.rename(file,file+'.deleting');
  await open().recoverDeletes([]);
  assert.deepEqual(await fs.readdir(dir),[]);
});

test('分批章节阅读重启后可续页，翻页记录只属于原书和原模型配置', async t => {
  const {open} = await fixture(t);
  const turn = await open().begin('harbor','给本书分章');
  const page = {storyId:'harbor', revision:'r1', nextCursor:640};
  await turn.finish('已定位到第640段','model-a',undefined,{chapterPaused:true,chapterResume:page});
  const store = open();
  assert.equal((await store.history('harbor')).turns.at(-1).chapterPaused,true);
  const next = await store.begin('harbor','继续章节任务');
  assert.deepEqual(next.chapterPage('model-a'),page);
  assert.equal(next.chapterPage('model-b'),undefined);
  const other = await open().begin('other','继续章节任务');
  assert.equal(other.chapterPage('model-a'),undefined);
});

test('发现损坏存档时禁止追加覆盖，明确清空后可重新开始',async t=>{
  const {open,dir} = await fixture(t);
  const store = open();
  await store.begin('book','合成测试');
  const [name] = await fs.readdir(dir), file = path.join(dir,name);
  await fs.writeFile(file,'bad json');
  await assert.rejects(store.begin('book','第二条'));
  assert.equal(await fs.readFile(file,'utf8'),'bad json');
  await store.clear('book');
  assert.deepEqual((await open().history('book')).turns,[]);
});

test('刚处理的角色名单可在重启后续画，只对同一本书和上一轮配置生效',async t=>{
  const {open}=await fixture(t);
  const first=await open().begin('book','为这两位写立绘提示词');
  first.rememberProfiles(['a','b','a']);
  await first.finish('提示词已保存','model-a');
  const next=await open().begin('book','把这些立绘画出来');
  assert.deepEqual(next.previousProfileIds('model-a'),['a','b']);
  assert.deepEqual(next.previousProfileIds('model-b'),[]);
  const other=await open().begin('other-book','也画出来');
  assert.deepEqual(other.previousProfileIds('model-a'),[]);
  await next.finish('已入图库','model-a');
  const unrelated=await open().begin('book','新话题');
  assert.deepEqual(unrelated.previousProfileIds('model-a'),[]);
});

test('符号检查重启后仅能在原书、原配置的下一轮使用，界面只收到是否可写入',async t=>{
  const {open}=await fixture(t);
  const first=await open().begin('book','检查全书 HTML 标签');
  const inspection={mode:'html',storyId:'book',revision:'r1'};
  first.rememberSymbolPreview({...inspection,preview:true,removed:8});
  await first.finish('全书可清理 8 个字符。','scope');
  const saved=(await open().history('book')).turns.at(-1);
  assert.equal(saved.canApplySymbols,true);
  assert.equal(saved.symbolPreview,undefined);
  const other=await open().begin('other','按检查结果写入');
  assert.equal(other.previousSymbolPreview('scope'),undefined);
  const next=await open().begin('book','按检查结果写入');
  assert.deepEqual(next.previousSymbolPreview('scope'),inspection);
  assert.equal(next.previousSymbolPreview('changed'),undefined);
  await next.finish('已处理。','scope');
  const later=await open().begin('book','再来一次');
  assert.equal(later.previousSymbolPreview('scope'),undefined);
});
