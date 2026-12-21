const {test}=require('node:test');
const assert=require('node:assert/strict');
const characters=require('../desktop/characters.cjs');
const contracts=require('../desktop/model-contracts.cjs');
const nai=require('../desktop/novelai.cjs');
const redraw=require('../desktop/image-redraw.cjs');
const edit=require('../desktop/image-prompt-edit.cjs');
const autoLooks=require('../desktop/auto-looks.cjs');

test('剥离旧固定动作时保留带权重的外貌和容易误判的稳定特征',()=>{
 const {stableAppearance}=require('../desktop/character-action.cjs');
 assert.equal(stableAppearance('1.2::smiling, silver hair::, {green eyes, standing}, holding an umbrella, smile-shaped birthmark'), '1.2::silver hair::, {green eyes}, smile-shaped birthmark');
});

const a={id:'a',name:'林舟',aliases:'小舟',enabled:true,prompt:'short hair, 1.2::smile::, looking_at_viewer, standing, beauty mark',referenceImageId:'portrait',strength:.95,fidelity:.85};
const b={id:'b',name:'秋白',enabled:true,prompt:'green eyes, round glasses'};
const story={id:'book',images:[],characters:[a,b]};
const model='nai-diffusion-4-5-full';
const gallery=[{id:'portrait',dataUrl:'data:image/png;base64,dGVzdA=='}];
const scene={prompt:'train station',needsCharacters:true,characterIds:['小舟','秋白'],characterPresence:{'小舟':'physical','秋白':'physical'},characterActions:{'小舟':'running, looking back, alarmed','秋白':'sitting, waving, smiling'}};
function sceneCast(sceneInput,extra={}){
 const shot=contracts.scene(characters.catalog(story),true).validate(sceneInput);
 return characters.compose(story,gallery,{model,...shot,...extra});
}
test('两人同框动作各自归属，参考图强度按自动或手动决定，旧档案保持原样',()=>{
 const cast=sceneCast(scene,{referenceCharacterId:'a'});
 const payload=nai.payload({model,...cast,prompt:scene.prompt}).parameters;
 assert.deepEqual(payload.v4_prompt.caption.char_captions.map(c=>c.char_caption),[
  'short hair, beauty mark, running, looking back, alarmed','green eyes, round glasses, sitting, waving, smiling']);
 assert.deepEqual(payload.director_reference_strength_values,[.6]);
 assert.deepEqual(payload.director_reference_secondary_strength_values,[.4]);
 assert.equal(cast.characterSnapshots[0].sceneAction,'running, looking back, alarmed');
 assert.equal(cast.characterSnapshots[0].basePrompt,a.prompt);
 const manual=sceneCast(scene,{referenceCharacterId:'a',preserveReferenceStrength:true});
 assert.equal(manual.preciseReferences[0].strength,.95);
 const weaker=characters.compose({characters:[{...a,strength:.3,fidelity:.4}]},gallery,
  {model,characterIds:['a'],characterActions:{a:'running'},referenceCharacterId:'a'});
 assert.deepEqual(weaker.preciseReferences[0],{dataUrl:gallery[0].dataUrl,strength:.3,fidelity:.4});
 assert.match(a.prompt,/smile/);
});
test('动作只随当前镜头；远端、空镜和未知人物不能带入前景动作，旧版回复仍可使用',()=>{
 const catalog=characters.catalog(story);
 const contract=contracts.scene(catalog,true);
 const shot=contract.validate(scene),job={cursor:0},fields=autoLooks.prepare(story,job,shot);
 autoLooks.remember(story,job,{...shot,...fields});
 assert.equal(fields.characterActions.a,'running, looking back, alarmed');
 const next=contract.validate({...scene,characterPresence:{'小舟':'physical','秋白':'remote'},characterActions:{'小舟':'kneeling, crying','秋白':'waving'}});
 assert.deepEqual(autoLooks.prepare(story,job,next).characterActions,{a:'kneeling, crying'});
 assert.deepEqual(contract.validate({...scene,needsCharacters:false}).characterActions,{});
 for(const actions of [undefined,{'小舟':'running'}]){
  assert.throws(()=>contract.validate({...scene,characterActions:actions}),/缺少.*characterActions.*b/);
 }
 assert.deepEqual(contract.validate({...scene,characterActions:{'小舟':'running','秋白':''}}).characterActions,{a:'running',b:''});
 // Only the named person is grounded in this excerpt. No action is due for the ungrounded ID.
 const packet={before:[],target:[{key:'T1',text:'林舟跑进车站。'}],after:[]};
 const grounded=contracts.scene(catalog,true,packet).validate({...scene,characterActions:{'小舟':'running'}});
 assert.deepEqual(grounded.characterIds,['a']);assert.deepEqual(grounded.characterActions,{a:'running'});
 assert.throws(()=>contract.validate({...scene,characterActions:{invented:'running'}}),{code:'MODEL_OUTPUT_INVALID'});
 assert.throws(()=>contract.validate({...scene,characterActions:{'小舟':'a'.repeat(801)}}),{code:'MODEL_OUTPUT_INVALID'});
});
test('旧的一键配图缓存缺少第二位的动作时重新规划；已提交的图片保持原重试语义',async()=>{
 const jobs=require('../desktop/book-jobs.cjs');
 const book={...story,messages:[{id:'m',text:'林舟跑进车站，秋白坐着挥手。'}]},catalog=characters.catalog(book);
 const build=()=>{
  const job=jobs.create(book,[],'draw',{autoCharacters:false});
  job.units[0].phase='prompt';
  job.units[0].prompt={castPolicyVersion:2,prompt:'old station',negativePrompt:'',characterIds:['a','b'],
   characterPresence:{a:'physical',b:'physical'},characterActions:{a:'running'}};
  return job;
 };
 let plans=0;const received=[];
 const ctx={story:book,rules:[],catalog,sceneIds:p=>characters.sceneIds(book,p),save:async()=>{},
  call:async(body,label,contract)=>{plans++;return {choices:[{message:{content:JSON.stringify(contract.validate(scene))}}]};},
  generate:async args=>{received.push(args);return {imageId:'test'};}};
 const paused=build();
 await jobs.run(paused,ctx);assert.equal(plans,1);assert.equal(received[0].characterActions.b,'sitting, waving, smiling');
 const submitted=build();submitted.units[0].phase='uncertain';
 await assert.rejects(jobs.run(submitted,ctx),/可能已扣费/);assert.equal(plans,1);assert.equal(received.length,1);
 jobs.resolve(submitted,'retry',0);
 await jobs.run(submitted,ctx);assert.equal(plans,1);assert.equal(received[1].prompt,'old station');
});
test('整书任务保存本段表演，恢复后实际发出的 NovelAI 请求使用同一段的动作',async()=>{
 const jobs=require('../desktop/book-jobs.cjs');
 const book={...story,messages:[{id:'m',text:'林舟惊慌地奔跑回望，秋白坐着笑了起来。'}]};
 const job=jobs.create(book,[],'draw',{autoCharacters:false});
 let pause=false,calls=0,payload;
 const ctx={story:book,rules:[],save:async()=>{},catalog:()=>characters.catalog(book),
  sceneIds:p=>characters.sceneIds(book,p),paused:()=>pause,
  call:async(body,title,contract)=>{
   assert.match(body.messages[0].content,/characterActions/);
   calls++;pause=true;
   return {choices:[{message:{content:JSON.stringify(contract.validate(scene))}}]};
  },
  generate:async args=>{
   const params=nai.parameters({model,...args});
   payload=nai.payload({...params,...characters.compose(book,[],{...params,...args})});
   return {imageId:'result'};
  }};
 await jobs.run(job,ctx);
 assert.equal(job.status,'paused');
 pause=false;
 await jobs.run(JSON.parse(JSON.stringify(job)),ctx);
 assert.equal(calls,1);
 assert.match(payload.parameters.v4_prompt.caption.char_captions[0].char_caption,/running, looking back, alarmed/);
 assert.match(payload.parameters.v4_prompt.caption.char_captions[1].char_caption,/sitting, waving, smiling/);
});
test('图库修改、清空、快速重绘与批量改词均保留本张动作，旧图片兼容',()=>{
 const cast=sceneCast(scene,{referenceCharacterId:'a'});
 const image={id:'i',model,scenePrompt:'station platform',...cast};
 const images=[...gallery,image],quick=redraw.quick(story,images,{imageId:'i'});
 const quickCast=redraw.prepare(story,images,nai.defaults,quick).cast;
 assert.equal(quickCast.characterSnapshots[0].sceneAction,cast.characterSnapshots[0].sceneAction);
 assert.equal(quickCast.preciseReferences[0].strength,.6);
 quick.characters[0].action='jumping, grinning';
 const draft=edit.prepare(story,images,nai.defaults,{...quick,instruction:'将站台改为夜晚',style:{enabled:false}});
 const actors=quick.characters.map(c=>({...c}));delete actors[0].action;actors[1].action='';
 const edited=draft.contract.validate({...quick,style:{enabled:false,prompt:'',negativePrompt:''},characters:actors});
 const result=redraw.prepare(story,images,nai.defaults,{...quick,...edited}).cast;
 assert.equal(result.characterSnapshots[0].sceneAction,'jumping, grinning');
 assert.equal(result.characterSnapshots[1].sceneAction,'');
 assert.doesNotMatch(result.characterPrompts[0].prompt,/alarmed|looking back/);
 assert.deepEqual(image.characterSnapshots,cast.characterSnapshots);
 const old={...image,characterSnapshots:[{...b,sceneOutfit:'',negativePrompt:''}]};
 assert.equal(redraw.quick(story,[old],{imageId:'i'}).characters[0].action,'');
});
