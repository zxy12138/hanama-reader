const {test}=require('node:test');
const assert=require('node:assert/strict');
const characters=require('../desktop/characters.cjs');
const looks=require('../desktop/auto-looks.cjs');
const nai=require('../desktop/novelai.cjs');
const {stableRoleTags}=require('../desktop/character-action.cjs');

test('动作在衣橱、身份标签和中文描述中时，双人镜头仍能交换动作',()=>{
 const a={id:'a',name:'甲',prompt:'short hair'};
 const b={id:'b',name:'乙',prompt:'red hair, 1.3::folded arms, grey eyes::',backPrompt:'braided hair, arms behind back',
  appearance:'红发灰眼，习惯双手叉腰，穿立领',outfits:'ballet skirt, standing still',
  identity:{name:'Test B',work:'Test Story',status:'confirmed',tags:'test_b, hands_on_hips'},
  wardrobe:[{id:'coat',name:'外套',prompt:'red coat with her arms crossed, 1.2::standing collar, peace sign::',
   backPrompt:'red hood, legs crossed',negativePrompt:'blue shirt'}],defaultOutfitId:'coat'};
 const story={characters:[a,b]},saved=structuredClone(story);
 const job={cursor:0,autoLooks:{b:{outfit:'red coat, waving',outfitId:'coat'}}};
 const [,catalogB]=looks.catalog(job,characters.catalog(story));
 assert.equal(catalogB.appearance,'红发灰眼，穿立领');
 assert.equal(catalogB.identity.tags,'test_b');
 assert.equal(catalogB.recentOutfit.outfit,'red coat');
 assert.equal(catalogB.outfits,'ballet skirt');
 assert.equal(catalogB.wardrobe[0].prompt,'red coat, 1.2::standing collar::');
 function captions(actionA,actionB,view){
  const scene={characterIds:['a','b'],characterActions:{a:actionA,b:actionB},characterViews:{b:view}};
  const fields=looks.prepare(story,job,scene);
  const model='nai-diffusion-4-5-full',cast=characters.compose(story,[],{model,...scene,...fields});
  const body=nai.payload({model,prompt:'rainy street',...cast});
  return body.parameters.v4_prompt.caption.char_captions.map(person=>person.char_caption);
 }
 assert.deepEqual(captions('sitting','waving','front'),[
  'short hair, sitting','test_b, red hair, 1.3::grey eyes::, red coat, 1.2::standing collar::, waving'
 ]);
 assert.deepEqual(captions('waving','sitting','back'),[
  'short hair, waving','test_b, braided hair, red hood, sitting, from behind'
 ]);
 assert.deepEqual(story,saved);
});

test('自动记衣服和重建连续任务不把该镜头的姿势存成下一套服装',()=>{
 const s={characters:[{id:'b',name:'乙',prompt:'grey eyes'}]},job={cursor:0};
 const scene={characterIds:['b'],characterOutfits:{b:'running shoes, hands on her hips'},characterActions:{b:'waving'}};
 const fields=looks.prepare(s,job,scene);
 assert.equal(s.characters[0].wardrobe[0].prompt,'running shoes');
 const saved={cursor:1,units:[{phase:'done',prompt:{...scene,...fields}}]};
 looks.resume(s,saved);
 assert.equal(saved.autoLooks.b.outfit,'running shoes');
 const next=looks.prepare(s,saved,{characterIds:['b'],characterActions:{b:'leaning forward'}});
 assert.deepEqual(next.characterActions,{b:'leaning forward'});
 assert.equal(next.characterOutfits.b,'running shoes');
 assert.equal(s.characters[0].wardrobe.length,1);
 assert.equal(stableRoleTags('smile-shaped birthmark, crossbody bag, standing collar, raised hands pattern, 立领'),
  'smile-shaped birthmark, crossbody bag, standing collar, raised hands pattern, 立领');
});
