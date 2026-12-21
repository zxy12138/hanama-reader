const test=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('../desktop/assistant-image-request.cjs');

test('现有插图与讨论不授权新图，即使模型误调用生图',()=>{
 for(const text of [
  '把绘画好的图片插入正文。','请把这幅插画插到第三段。','把已经生成的海港图放到第三段。','用图库里的插画，不要生成新图。',
  '请解释「给我画一张图」是什么意思。','我不希望你帮我画图。','请帮我写生成一张插图的提示词。',
  '请生成一张海港图，先不要真的生成。','画一张图要多少积分？','How much does it cost to generate an illustration?'
 ])assert.throws(()=>create(text).checkGeneration(),undefined,text);
});
test('实际新画按用户要求的张数提交，明确被服务拒绝时可重试',()=>{
 for(const [text,count] of [
  ['先保存七位角色，再生成一张新的海港插图并插入正文。',1],
  ['用刚才的提示词给这段生成两张风景插图。',2],
  ['请为第三章画一幅插画。',1],['Please generate 3 harbor illustrations.',3]
 ]){
  const request=create(text);
  for(let i=0;i<count;i++)request.takeGeneration();
  assert.throws(()=>request.takeGeneration(),undefined,text);
  request.restoreGeneration();request.takeGeneration();
  assert.throws(()=>request.takeGeneration());
 }
 assert.equal(create('把本书图库已有的图插入正文').local,false);
 assert.equal(create('从电脑上选一张图片插入正文').local,true);
});

const profiles=[{id:'spring',name:'春华',aliases:'阿春'},{id:'snow',name:'晴雪'},{id:'other',name:'故人'}];
const previousProfileIds=['spring','snow'];
test('立绘按本轮名字或上轮角色逐人画到图库，额度跟随真实提交和拒绝',()=>{
 for(const text of ['把这些立绘画出来让我在图库看到','把这些角色分别画出来','Draw these portraits and put them in the gallery.','把这些立绘画出来，每位两张']){
  const r=create(text,{profiles,previousProfileIds});
  assert.deepEqual(r.pendingPortraitIds(),previousProfileIds,text);
  assert.equal(r.allowBodyInsert,false);
  assert.throws(()=>r.checkGeneration());
  assert.throws(()=>r.forPortrait('other').checkGeneration());
  const first=r.forPortrait('spring');
  first.takeGeneration();
  assert.deepEqual(r.pendingPortraitIds(),['snow']);
  first.restoreGeneration();
  first.takeGeneration();
  assert.throws(()=>r.forPortrait('spring').takeGeneration());
  r.forPortrait('snow').takeGeneration();
  assert.deepEqual(r.pendingPortraitIds(),[]);
 }
 assert.deepEqual(create('给阿春画一张立绘',{profiles,previousProfileIds}).pendingPortraitIds(),['spring']);
 assert.deepEqual(create('给我按晴雪的提示词生成一张立绘',{profiles}).pendingPortraitIds(),['snow']);
 assert.deepEqual(create('给尚未建档的明远画一张立绘',{profiles:[profiles[0]]}).pendingPortraitIds(),[]);
 assert.deepEqual(create('给本书所有角色每位画一张立绘，放到图库',{profiles,previousProfileIds}).pendingPortraitIds(),['spring','snow','other']);
 assert.deepEqual(create('把这些立绘画出来',{profiles}).pendingPortraitIds(),[]);
});

test('写完提示词可在同轮画出或下轮按刚刚提过的人名建档再画',()=>{
 const r=create('帮这7位角色生成立绘提示词，然后把这些立绘画出来',{profiles:[]});
 assert.deepEqual(r.pendingPortraitIds(),[]);
 r.recordProfiles(profiles);
 assert.deepEqual(r.pendingPortraitIds(),profiles.map(p=>p.id));
 const later=create('把这些立绘画出来让我在图库看到',{profiles:[profiles[2]],previousMessages:[
  {role:'user',content:'请帮我写角色立绘提示词。'},{role:'assistant',content:'春华：短发。晴雪：马尾。'}
 ]});
 later.recordProfiles(profiles.slice(0,2));
 assert.deepEqual(later.pendingPortraitIds(),previousProfileIds);
 const numeric=create('把这两位角色的立绘画出来',{profiles,previousProfileIds:profiles.map(p=>p.id)});
 assert.deepEqual(numeric.pendingPortraitIds(),previousProfileIds);
});

test('仅写提示词、讨论、移动已有立绘和否定生成都不会触发生图',()=>{
 for(const text of ['帮我生成春华与晴雪的立绘提示词','请为春华画一份立绘提示词','给春华写好立绘提示词就好','请解释「给春华画一张立绘」','把已经画好的春华的立绘放到图库','把立绘放图库就好，不要插到正文','给春华写立绘提示词，不用画图','Write character portrait prompts for these characters']){
  const r=create(text,{profiles,previousProfileIds});
  assert.deepEqual(r.pendingPortraitIds(),[],text);
  assert.throws(()=>r.forPortrait('spring').checkGeneration(),undefined,text);
 }
 assert.equal(create('把立绘放图库就好，不要插到正文',{profiles}).allowBodyInsert,false);
 for(const action of ['插在','插进','放在']){
  const r=create('把图库里的立绘'+action+'第二段后面',{profiles,previousProfileIds});
  assert.deepEqual(r.pendingPortraitIds(),[]);
  assert.equal(r.allowBodyInsert,true);
 }
});
