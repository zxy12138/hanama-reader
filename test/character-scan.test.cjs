const test=require('node:test'),assert=require('node:assert/strict'),characters=require('../desktop/characters.cjs'),scan=require('../desktop/character-scan.cjs');
const reply=characters=>({choices:[{message:{content:JSON.stringify({characters})}}]});
test('扫描候选跨批保留角色自己的负面标签，兼容旧候选',async()=>{
 const story={messages:[{text:'云禾从不戴眼镜。'+'。'.repeat(12000)+'云禾也不留长发。'}]};
 const candidate={name:'云禾',prompt:'short hair'};
 await scan.batch(story,[],async()=>reply([{...candidate,evidence:'云禾从不戴眼镜。',negativePrompt:'glasses'}]));
 const checkpoint=structuredClone(story);
 delete checkpoint.characterScan.candidates[0].negativePrompt;
 const next=async()=>reply([{...candidate,evidence:'云禾也不留长发。',negativePrompt:'long hair'}]);
 await scan.batch(story,[],next);
 await scan.batch(checkpoint,[],next);
 assert.equal(story.characterScan.candidates[0].negativePrompt,'glasses, long hair');
 assert.equal(checkpoint.characterScan.candidates[0].negativePrompt,'long hair');
});
test('无人画面清空角色；服装逐角色独立且不改变固定档案',()=>{const c=characters.profile({name:'甲',prompt:'black hair',outfits:'white shirt\nred dress'}),story={characters:[c]};assert.deepEqual(characters.sceneIds(story,{needsCharacters:false,characterIds:[c.id]}),[]);const generated=characters.compose(story,[],{model:'nai-diffusion-4-5-full',characterIds:[c.id],characterOutfits:{[c.id]:'red dress'}});assert.equal(generated.characterPrompts[0].prompt,'black hair, red dress');assert.equal(c.prompt,'black hair');assert.equal(generated.characterSnapshots[0].sceneOutfit,'red dress');assert.equal(characters.profile({...c,outfits:undefined},c).outfits,c.outfits);});
test('全书扫描保存游标，跳过无原文证据的名字，重启续扫并拒绝正文变更',async()=>{let story={messages:[{text:'小岚走进房间。'+'甲'.repeat(13000)}],characters:[]};const first={name:'小岚',appearance:'短发',prompt:'short hair',evidence:'小岚走进房间。',outfits:'white shirt'};await scan.batch(story,[],async()=>reply([first,{...first,name:'捏造',evidence:'不存在'}]));assert.equal(story.characterScan.cursor,12000);assert.equal(story.characterScan.candidates.length,1);assert.equal(story.characters.length,0);story=JSON.parse(JSON.stringify(story));await assert.rejects(scan.batch(story,[],async()=>{throw Error('offline')}),/offline/);assert.equal(story.characterScan.cursor,12000);await scan.batch(story,[],async()=>reply([]));assert.equal(story.characterScan.completed,true);story.messages[0].text+='变更';await assert.rejects(scan.batch(story,[],async()=>reply([])),/改变/);});
