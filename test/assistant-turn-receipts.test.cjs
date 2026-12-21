const test=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('../desktop/assistant-turn-receipts.cjs');

test('角色与出图分别汇报保存结果，重复调用同一张图只计数一次',()=>{
  const turn=create();
  turn.record('update_character_profiles',{profiles:Array.from({length:7},(_,i)=>({id:'c'+i,changed:true}))});
  const receipt={inserted:true,imageId:'img1',afterId:'m',offset:12};
  turn.record('generate_illustration',receipt);
  turn.record('generate_illustration',receipt);
  turn.record('insert_gallery_images',{placements:[
    {...receipt,inserted:false},{imageId:'img2',inserted:false},{imageId:'img3',inserted:true}
  ]});
  assert.match(turn.summary(),/已保存 7 位角色/);
  assert.match(turn.summary(),/已生成 1 张图片/);
  assert.match(turn.summary(),/已将 2 张图片插入正文/);
  assert.match(turn.summary(),/1 张图片已在正文中/);
  turn.record('generate_illustration',{inserted:true,imageId:'final'});
  assert.match(turn.summary(),/已生成 2 张图片/);
});

test('同一本书内重复的已完成生图只回放回执，其他位置仍可新画；可疑扣费封住后续 POST',()=>{
  const turn=create();
  const args={prompt:'harbor',afterId:'m1',characterActions:{a:'walk',b:'sit'}};
  const result={inserted:true,imageId:'img'};
  turn.rememberDraw('book',args,result);
  const duplicate=turn.previousDraw('book',{characterActions:{b:'sit',a:'walk'},afterId:'m1',prompt:'harbor'});
  assert.equal(duplicate.imageId,'img');
  assert.equal(duplicate.reused,true);
  assert.equal(turn.previousDraw('book',{...args,afterId:'m2'}),undefined);
  assert.equal(turn.previousDraw('other',args),undefined);
  turn.markUncertain('连接中断，扣费未知');
  assert.match(turn.previousDraw('book',{...args,prompt:'another scene'}).error,/扣费未知/);
  assert.match(turn.summary(),/一笔/);
  assert.equal(turn.previousDraw('book',args).imageId,'img');
  assert.equal(create().previousDraw('book',args),undefined);
});

test('角色立绘按本轮的角色去重，回执只汇报本书图库的实际成图',()=>{
  const turn=create(),tool='generate_character_portrait';
  const args={characterId:'c1',prompt:'silver hair'};
  const portrait={characterId:'c1',characterName:'林舟',imageId:'portrait-1',galleryOnly:true};
  turn.record(tool,{error:'图片服务拒绝请求'});
  assert.equal(turn.hasImageOutcome,false);
  turn.rememberDraw('book',args,portrait,tool);
  turn.record(tool,portrait);
  assert.equal(turn.hasImageOutcome,true);
  const replay=turn.previousDraw('book',{...args,prompt:'silver hair, standing'},tool);
  assert.equal(replay.reused,true);
  assert.equal(replay.imageId,portrait.imageId);
  turn.record(tool,replay);
  assert.match(turn.summary(),/1 张角色立绘/);
  assert.equal(turn.previousDraw('other',args,tool),undefined);
  assert.equal(turn.previousDraw('book',args,'generate_illustration'),undefined);
  assert.equal(turn.previousDraw('book',{characterId:'c2'},tool),undefined);
  turn.record(tool,{characterId:'c2',characterName:'阿澄',imageId:'portrait-2',galleryOnly:true});
  assert.match(turn.summary(),/2 张角色立绘存入本书图库（林舟、阿澄）/);
  assert.doesNotMatch(turn.summary(),/正文/);
  turn.markUncertain('响应中断，扣费未知');
  assert.match(turn.previousDraw('book',{characterId:'c3'},tool).error,/扣费未知/);
  assert.match(turn.previousDraw('book',{prompt:'harbor'}).error,/扣费未知/);
  assert.equal(turn.previousDraw('book',args,tool).imageId,portrait.imageId);
});
