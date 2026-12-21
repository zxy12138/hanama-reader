const {test}=require('node:test');
const assert=require('node:assert/strict');
const action=require('../desktop/character-action.cjs');
const characters=require('../desktop/characters.cjs');
const autoLooks=require('../desktop/auto-looks.cjs');
const nai=require('../desktop/novelai.cjs');

test('按完整标签隔离角色布景，保留颜色、透明材质与其余权重',()=>{
 const input='2.1::transparent_background, {white hair, green eyes}::, (alpha transparency, lace:1.3), transparent veil, white dress, drinking glass';
 assert.equal(action.cleanBackdropTags(input),'2.1::{white hair, green eyes}::, (lace:1.3), transparent veil, white dress, drinking glass');
 assert.equal(action.cleanBackdropTags('1.2::green eyes, 2::red hair, transparent background::, white ribbon::'),'1.2::green eyes, 2::red hair::, white ribbon::');
 const untouched=' dramatic lighting,,\npedestal, transparent glass sphere, white marble platform, cutout dress ';
 assert.equal(action.cleanBackdropTags(untouched),untouched);
 const changed=new Set();
 assert.equal(action.cleanBackdropTags('silver hair against a white background, {has_alpha}',changed),'silver hair');
 assert.deepEqual([...changed],['white background','has alpha']);
 assert.equal(action.cleanBackdropNegatives('scenery, 1.2::opaque background, glasses::, simple background'),'1.2::glasses::, simple background');
 assert.equal(action.cleanTransparencyTags('white background, has alpha, transparent veil, {transparent background}'),'white background, transparent veil');
});

test('正文模型、正背面衣橱、续跑和绘图请求都隔离试画布景，旧角色仍保留原设定',()=>{
 const role=characters.profile({
  name:'青鹭',appearance:'银发少女，务必使用透明背景的立绘',prompt:'silver hair, 2.1::transparent background::, round display base',
  backPrompt:'braided hair, checkered backdrop, display pedestal',outfits:'black boots, plain background',
  negativePrompt:'glasses, detailed background',wardrobe:[{id:'cloak',name:'斗篷',prompt:'translucent cloak, white background',backPrompt:'green cape, alpha transparency',negativePrompt:'red shoes, scenery'}],
  defaultOutfitId:'cloak',identity:{status:'confirmed',name:'Qinglu',work:'The Glen',tags:'qinglu, the glen, transparent png',evidence:'角色试画需要纯白背景'}
 });
 const book={characters:[role]},saved=structuredClone(book),[catalogue]=characters.catalog(book);
 const job={autoLooks:{[role.id]:{outfit:'black boots, white backdrop',name:'旅行装'}}};
 assert.equal(catalogue.appearance,'银发少女');
 const oldBook={characters:[{name:'林舟',id:'old',prompt:'person',appearance:'乌发，穿着透明纱衣。请做成透明背景的立绘。'}]};
 assert.equal(characters.catalog(oldBook)[0].appearance,'乌发，穿着透明纱衣');
 assert.doesNotMatch(JSON.stringify(autoLooks.catalog(job,[catalogue])),/transparent (?:background|png)|alpha transparency|(?:white|checkered) backdrop|plain background|detailed background|scenery|display (?:base|pedestal)|透明背景|纯白背景/);
 const model='nai-diffusion-5-full';
 for(const view of ['front','back']){
  const cast=characters.compose(book,[],{model,characterIds:[role.id],characterViews:{[role.id]:view},characterActions:{[role.id]:'waving, has alpha'}});
  const {parameters}=nai.payload({model,...cast,prompt:'snowy temple courtyard, stone pedestal'});
  assert.match(parameters.v4_prompt.caption.base_caption,/snowy temple courtyard, stone pedestal/);
  const text=parameters.v4_prompt.caption.char_captions[0].char_caption;
  assert.match(text,/qinglu, the glen/);
  assert.match(text,view==='front'?/silver hair, translucent cloak, waving/:/braided hair, green cape, waving, from behind/);
  assert.doesNotMatch(text,/transparent background|white background|alpha|transparent png|pedestal|display base|backdrop/);
  assert.equal(parameters.v4_negative_prompt.caption.char_captions[0].char_caption,'glasses, red shoes');
 }
 assert.deepEqual(book,saved);
 const packet=autoLooks.prepare(book,job,{characterIds:[role.id],characterOutfitActions:{[role.id]:'keep'}});
 assert.equal(packet.characterOutfits[role.id],'black boots');
 assert.equal(role.wardrobe.at(-1).prompt,'black boots');
 assert.deepEqual(role.wardrobe[0],saved.characters[0].wardrobe[0]);
});
