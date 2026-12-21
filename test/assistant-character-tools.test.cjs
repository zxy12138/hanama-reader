const test=require('node:test');
const assert=require('node:assert/strict');
const characters=require('../desktop/characters.cjs');
const tools=require('../desktop/assistant-character-tools.cjs');

function book(){
  const roles=Array.from({length:7},(_,i)=>characters.profile({name:'渡口角色'+i,prompt:'brown hair',
    aliases:'船员'+i,appearance:'棕发',wardrobe:[{id:'summer',name:'夏装',prompt:'white shirt'}],
    defaultOutfitId:'summer',negativePrompt:'blue hair',referenceImageId:'drawing'+i}));
  return {id:'harbor',characters:roles,messages:[{id:'first',text:'靠岸了。'}],
    bookJobs:{draw:{cursor:0,status:'paused',pendingCharacters:[roles[0].id],units:[{phase:'prompted',prompt:'old prompt'}]}}};
}
function args(book,profiles){return {storyId:book.id,revision:tools.read(book).revision,profiles};}
test('助手一次更改七份档案，保留定稿图和其他字段，暂停任务的旧提示词作废',()=>{
  const story=book(),first=story.characters[0];
  first.autoCreated=true;
  first.identity.reviewRequired=true;
  const original=structuredClone(story);
  const page=tools.read(story,{details:true});
  const edits=page.profiles.map(c=>({id:c.id,appearance:'银发',prompt:'silver hair',negativePrompt:'brown hair'}));
  const {patch,result}=tools.prepare(story,{storyId:story.id,revision:page.revision,profiles:edits});
  assert.equal(result.updated,7);assert.equal(result.created,0);
  assert.deepEqual(story,original);
  const updated={...story,...patch};
  for(const [i,c] of updated.characters.entries()){
    assert.equal(c.appearance,'银发');assert.equal(c.referenceImageId,'drawing'+i);
    assert.equal(c.prompt,'silver hair');assert.equal(c.negativePrompt,'brown hair');
    assert.equal(c.negativePromptManual,true);assert.deepEqual(c.wardrobe,story.characters[i].wardrobe);
  }
  assert.equal(updated.characters[0].identity.reviewRequired,true);
  assert.equal(updated.characters[0].autoCreated,true);
  assert.deepEqual(updated.bookJobs.draw.pendingCharacters,[first.id]);
  assert.deepEqual(updated.bookJobs.draw.units,[{phase:'pending'}]);
  const retry=tools.prepare(updated,args(updated,edits));
  assert.equal(retry.result.unchanged,7);assert.deepEqual(retry.patch,{});
  assert.equal(tools.read(updated).revision,result.revision);
});
test('衣橱按项合并，新增服装可直接设为默认，保留旧服装和身份',()=>{
  const story=book(),prev=story.characters[0];
  prev.identity={status:'confirmed',name:'Harbor',work:'Example',tags:'harbor, example',evidence:'原书',extra:'保留旧字段'};
  const create={name:'守灯人',aliases:'灯塔守望者',prompt:'silver hair, green eyes',
    wardrobe:[{name:'制服',prompt:'navy coat'}],defaultOutfitName:'制服'};
  const change={id:prev.id,wardrobe:[{id:'summer',backPrompt:'bow on back'},{name:'雨天',prompt:'raincoat'}],defaultOutfitName:'雨天'};
  const {patch,result}=tools.prepare(story,args(story,[create,change]));
  assert.equal(result.created,1);assert.equal(result.updated,1);
  const [summer,rain]=patch.characters[0].wardrobe;
  assert.deepEqual(summer,{...prev.wardrobe[0],backPrompt:'bow on back'});
  assert.equal(patch.characters[0].defaultOutfitId,rain.id);
  assert.equal(patch.characters.at(-1).defaultOutfitId,patch.characters.at(-1).wardrobe[0].id);
  assert.deepEqual(patch.characters[0].identity,prev.identity);
  const updated={...story,...patch},revision=result.revision;
  const again=tools.prepare(updated,{storyId:updated.id,revision,profiles:[change]});
  assert.equal(again.result.unchanged,1);
  const selected=tools.read(updated,{ids:[result.profiles[0].id]});
  assert.equal(selected.profiles[0].wardrobe[0].prompt,'navy coat');
});
test('错书、过期、名称及服装冲突和无效图均不提交部分结果',()=>{
  const story=book(),original=structuredClone(story),first=story.characters[0],second=story.characters[1];
  const update={id:first.id,appearance:'朱发'};
  for(const [change,pattern] of [
    [{id:second.id,name:first.aliases},/已用于角色/],
    [{name:first.name,prompt:'silver hair'},/已用于角色/],
    [{id:second.id,wardrobe:[{id:'gone',prompt:'green coat'}]},/服装已不存在/],
    [{id:second.id,referenceImageId:'removed'},/定稿图已不存在/],
    [{id:second.id,enabled:0},/格式或长度/],
    [{id:first.id,appearance:'金发'},/出现多次/],
    [{id:second.id,identity:{status:'confirmed'}},/未知的角色字段/]
  ]){
    assert.throws(()=>tools.prepare(story,args(story,[update,change])),pattern);
    assert.deepEqual(story,original);
  }
  assert.throws(()=>tools.prepare(story,{...args(story,[update]),storyId:'other'}),/当前书籍已变化/);
  const old=args(story,[update]);story.characters[1].appearance='刚刚修改';
  assert.throws(()=>tools.prepare(story,old),/档案或当前书籍已变化/);
  const {patch}=tools.prepare(story,args(story,[{id:first.id,referenceImageId:'new-one'}]),[{id:'new-one'}]);
  assert.equal(patch.characters[0].referenceImageId,'new-one');
});
test('列表可按别名查询和分页，只在详细读取时附带文本设定',()=>{
  const story=book();story.characters[6].enabled=false;
  const first=tools.read(story,{limit:3});
  assert.equal(first.total,7);assert.equal(first.nextCursor,3);
  assert.equal(first.profiles[0].prompt,undefined);
  const next=tools.read(story,{cursor:3,limit:7});
  assert.equal(next.nextCursor,null);
  assert.equal(next.profiles.at(-1).enabled,false);
  const match=tools.read(story,{query:'船员6',details:true});
  assert.equal(match.profiles.length,1);assert.equal(match.profiles[0].prompt,'brown hair');
  const big='青'.repeat(2800),tags='p'.repeat(3750);
  story.characters.forEach(c=>{c.appearance=big;c.prompt=tags;});
  const clipped=tools.read(story,{details:true});
  assert.ok(clipped.nextCursor>0&&clipped.nextCursor<7);
  assert.equal(tools.read(story,{details:true,cursor:clipped.nextCursor}).profiles[0].id,
    story.characters[clipped.nextCursor].id);
});
