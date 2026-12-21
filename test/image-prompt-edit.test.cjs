const test=require('node:test'),assert=require('node:assert/strict'),edit=require('../desktop/image-prompt-edit.cjs'),nai=require('../desktop/novelai.cjs');
test('图片提示词编辑校验角色身份和完整字段，不接受模型额外的操作参数',()=>{
 const story={id:'s',images:[]},gallery=[{id:'i',characterSnapshots:[{id:'a',name:'人物',prompt:'black hair',negativePrompt:'',sceneOutfit:'white shirt'}]}];
 const args={imageId:'i',instruction:'换成蓝色外套',prompt:'garden',negativePrompt:'blur',seed:-1,style:{enabled:true,prompt:'anime',negativePrompt:'3d'},characters:[{id:'a',enabled:true,prompt:'black hair',negativePrompt:'',outfit:'white shirt'}]};
 const {body,contract}=edit.prepare(story,gallery,nai.defaults,args);assert.match(body.messages[1].content,/蓝色外套/);
 const data={...args,characters:[{...args.characters[0],outfit:'blue coat'}],replace:true,apiKey:'ignored'};
 const result=contract.validate(data);assert.equal(result.characters[0].outfit,'blue coat');assert.equal(result.replace,undefined);assert.equal(result.apiKey,undefined);
 assert.throws(()=>contract.validate({...data,characters:[{...data.characters[0],id:'invented'}]}),{code:'MODEL_OUTPUT_INVALID'});
 assert.throws(()=>contract.validate({...data,style:null}),{code:'MODEL_OUTPUT_INVALID'});
 assert.throws(()=>contract.validate({...data,prompt:undefined}),{code:'MODEL_OUTPUT_INVALID'});
 assert.throws(()=>contract.validate({...data,negativePrompt:undefined}),{code:'MODEL_OUTPUT_INVALID'});
 assert.throws(()=>edit.prepare(story,gallery,nai.defaults,{...args,instruction:''}));
});
test('旧图按名字改第二人的动作时，编辑模型能识别两人，也不会看到衣服里夹带的定稿姿势',()=>{
 const snapshots=[
  {id:'role-a',name:'小林',prompt:'brown hair',sceneAction:'reading'},
  {id:'role-b',name:'小宁',prompt:'green eyes, standing',sceneOutfit:'blue coat, arms crossed',sceneAction:'waving'}
 ];
 const gallery=[{id:'i',drawingPurpose:'story',characterSnapshots:snapshots}];
 const args={imageId:'i',instruction:'小宁改成坐下，小林继续看书',prompt:'library interior',negativePrompt:'',
  style:{enabled:false,prompt:'',negativePrompt:''},
  characters:snapshots.map(c=>({id:c.id,enabled:true,prompt:c.prompt,outfit:c.sceneOutfit||'',negativePrompt:''}))};
 const {body,contract}=edit.prepare({id:'s',images:[]},gallery,nai.defaults,args);
 const {current}=JSON.parse(body.messages[1].content);
 assert.deepEqual(current.characters.map(c=>[c.id,c.name,c.action]),[['role-a','小林','reading'],['role-b','小宁','waving']]);
 assert.equal(current.characters[1].prompt,'green eyes');assert.equal(current.characters[1].outfit,'blue coat');
 current.characters[1].action='sitting';
 assert.deepEqual(contract.validate(current).characters.map(c=>c.action),['reading','sitting']);
 assert.equal(snapshots[1].sceneAction,'waving');
});
