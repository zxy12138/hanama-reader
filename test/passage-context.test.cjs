const {test}=require('node:test');
const assert=require('node:assert/strict');
const context=require('../desktop/passage-context.cjs');
const jobs=require('../desktop/book-jobs.cjs');

test('跨段角色上下文屏蔽隐藏文字，遵守章节边界，保留说话人和绘图落点',async()=>{
 const story={characters:[{id:'lin',name:'林遥',prompt:'black hair'}],messages:[
  {id:'a',name:'旁白',text:'上一章的人物老李。\n第二章 夜雨\n林遥拿起电话。<x>隐藏角色</x>\n'.padStart(100,'　')},
  {id:'b',name:'周宁',text:'“你把伞打开。”她依言撑开伞。'},
  {id:'c',name:'旁白',text:'下一章之前的小巷。\n第三章 晴空\n另外一个房间。'}],images:[]};
 const rules=[{start:'<x>',end:'</x>',enabled:true,includeBounds:true}];
 const p={afterId:'b',start:0,end:story.messages[1].text.length};
 const packet=context.index(story,rules)([p]);
 assert.deepEqual(packet.target,[{key:'T1',speaker:'周宁',text:story.messages[1].text}]);
 assert.match(JSON.stringify(packet.before),/林遥/);
 assert.doesNotMatch(JSON.stringify(packet.before),/老李|隐藏角色/);
 assert.doesNotMatch(JSON.stringify(packet.after),/另外一个房间/);
 const blocked=new Map([['a',[{start:0,end:100}]]]);
 assert.equal(context.index(story,rules,blocked)([p]).before.length,0);
 const job=jobs.create(story,rules,'draw',{group:'passage',charsPerImage:100});
 job.units=[{pieces:[p]}];let anchor;
 await jobs.run(job,{story,rules,save:async()=>{},catalog:[{id:'lin',name:'林遥'}],sceneIds:s=>s.characterIds,
 call:async(body,label,contract)=>{
  assert.deepEqual(JSON.parse(body.messages.at(-1).content),packet);
  const scene=contract.validate({prompt:'umbrella',negativePrompt:'',needsCharacters:true,characterIds:['lin'],characterPresence:{lin:'physical'},characterLinks:{lin:{identityKey:packet.before.find(r=>r.text.includes('林遥')).key,targetKey:'T1'}}});
  return {choices:[{message:{content:JSON.stringify(scene)}}]};
 },
 generate:async args=>{anchor=args;return {imageId:'image'};}});
 assert.deepEqual(anchor.characterIds,['lin']);assert.equal(anchor.afterId,'b');assert.equal(anchor.offset,p.end);
});
test('推断角色的引用必须来自可见文字；错误绑定的服装一起移除',()=>{
 const packet={before:[{key:'B1',speaker:'旁白',text:'林遥走进屋里。'}],target:[{key:'T1',speaker:'旁白',text:'她坐下。'}],after:[]};
 for(const link of [null,{targetKey:'A2',identityKey:'B1'},{targetKey:'T1',identityKey:'T1'}]){
 const scene=context.ground({characterIds:['a'],characterOutfits:{a:'red dress'},characterLinks:{a:link}},packet,[{id:'a',name:'林遥'}]);
 assert.deepEqual(scene.characterIds,[]);assert.deepEqual(scene.characterOutfits,{});
 }
});

