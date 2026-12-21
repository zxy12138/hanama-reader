// Validate model output before it reaches story state or a billable image request.
class OutputError extends Error{constructor(message){super(message);this.code='MODEL_OUTPUT_INVALID';}}
const scalarKey=v=>Array.isArray(v)&&v.length===1&&typeof v[0]==='string'?v[0]:v;
const invalid=message=>{throw new OutputError(message);};
function object(v){if(!v||typeof v!=='object'||Array.isArray(v))invalid('返回值必须是 JSON 对象');return v;}
function parse(text){text=String(text||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');try{return object(JSON.parse(text));}catch(e){if(e instanceof OutputError)throw e;}
 // Accept one complete object surrounded by prose, but never guess missing braces,
 // edit quotes, salvage truncated JSON or choose between multiple objects.
 let start=-1,depth=0,quoted=false,escaped=false;const candidates=[];
 for(let i=0;i<text.length;i++){const c=text[i];if(start<0){if(c==='{'){start=i;depth=1;}continue;}if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}if(c==='"')quoted=true;else if(c==='{')depth++;else if(c==='}'&&!--depth){candidates.push(text.slice(start,i+1));start=-1;}}
 if(start>=0||candidates.length!==1)invalid('需要一个完整 JSON 对象，不能截断或返回多个候选');try{return object(JSON.parse(candidates[0]));}catch{invalid('JSON 格式无效，请检查引号、逗号和括号');}
}
function text(v,name,max,required=false){if((v===undefined||v===null)&&!required)return '';if(['outfits','aliases','prompt','negativePrompt','服装标签'].includes(name)&&Array.isArray(v)&&v.length<=100&&v.every(x=>typeof x==='string'))v=v.join(name==='outfits'?'\n':', ');if(typeof v!=='string'||v.length>max||required&&!v.trim())invalid(`${name} 必须为${required?'非空':''}字符串，最多 ${max} 字`);return v.trim();}
function missingActorActions(ids,actions){
 return ids.length<2?[]:ids.filter(id=>typeof actions?.[id]!=='string');
}
function cast(value,catalog=[],requirePresence=false,packet){let d=object(value);if(d.needsCharacters!==undefined&&typeof d.needsCharacters!=='boolean')invalid('needsCharacters 必须是 true 或 false');
 if(d.needsCharacters===false)return {...d,characterIds:[],characterOutfits:{},characterOutfitIds:{},characterViews:{},characterActions:{},characterOutfitActions:{}};
 if(d.characterIds===undefined&&catalog.length===0)d.characterIds=[];
 if(!Array.isArray(d.characterIds)||d.characterIds.length>22||d.characterIds.some(id=>typeof id!=='string'))invalid('characterIds 必须是角色 ID 字符串数组；无人或无档案时返回 []');
 const map=new Map();for(const key of d.characterIds){const exact=catalog.find(c=>c.id===key);if(exact){map.set(key,exact.id);continue;}const candidates=catalog.filter(c=>c.name===key||String(c.aliases||'').split(/[、,，;；\n]/).map(s=>s.trim()).includes(key));if(candidates.length!==1)invalid('角色 ID 不在可用档案中或姓名有歧义；只使用输入提供的 ID，无匹配返回 []');map.set(key,candidates[0].id);}
 let ids=[...new Set(map.values())];const out={};if(requirePresence&&ids.length&&d.characterPresence===undefined)invalid('缺少 characterPresence：每位关联人物必须判断 physical、remote、voice、mental 或 mentioned；只保留实际可见实体 physical');
 if(d.characterPresence!==undefined){object(d.characterPresence);const presence={};for(const [key,kind] of Object.entries(d.characterPresence)){if(!['physical','remote','voice','mental','mentioned'].includes(kind))invalid('characterPresence 类型无效');presence[map.get(key)||key]=kind;}if(ids.some(id=>!presence[id]))invalid('每位关联角色都需要 characterPresence 判断，只有 physical 可以关联');d={...d,characterPresence:presence};ids=ids.filter(id=>presence[id]==='physical');}
if(d.characterOutfits!==undefined){object(d.characterOutfits);for(const [key,value] of Object.entries(d.characterOutfits)){const id=map.get(key)||key;if(d.characterPresence?.[id]&&d.characterPresence[id]!=='physical')continue;if(!ids.includes(id))invalid('characterOutfits 的键必须是本张出场角色的 ID');out[id]=text(value,'服装标签',1000);}}
 const actions={};if(d.characterOutfitActions!==undefined){object(d.characterOutfitActions);for(const [key,value] of Object.entries(d.characterOutfitActions)){const id=map.get(key)||key;if(d.characterPresence?.[id]&&d.characterPresence[id]!=='physical')continue;if(!ids.includes(id)||!['keep','change','none'].includes(value))invalid('characterOutfitActions 只允许出场角色的 keep、change、none');actions[id]=value;}}
 const extra={};for(const field of ['characterOutfitIds','characterViews','characterActions']){if(d[field]===undefined)continue;object(d[field]);extra[field]={};for(const [key,value] of Object.entries(d[field])){const id=map.get(key)||key;if(d.characterPresence?.[id]&&d.characterPresence[id]!=='physical')continue;extra[field][id]=value;}}
 // Preserve the model's choice BEFORE wardrobe defaults fill every role's keys.
 // Missing fields mean keep; explicitly empty fields mean none, not the same thing.
 for(const id of ids)if(!Object.hasOwn(actions,id))actions[id]=Object.hasOwn(out,id)||Object.hasOwn(extra.characterOutfitIds||{},id)?(out[id]||extra.characterOutfitIds?.[id]?'change':'none'):'keep';
 let resolved;
 try{resolved=require('./character-wardrobe.cjs').resolve(catalog,{characterOutfits:out,...extra},ids);}catch(e){invalid(e.message);}
 const {details,...fields}=resolved;
 let scene={...d,characterIds:ids,characterOutfitActions:actions,...fields};
 if(packet)scene=require('./passage-context.cjs').ground(scene,packet,catalog);
 if(requirePresence){
  const missing=missingActorActions(scene.characterIds,scene.characterActions);
  if(missing.length)invalid('多人镜头缺少以下入镜角色的 characterActions：'+missing.join('、')+'。逐人写当前段落中本人的英文动作标签；原文没有动作依据的角色保留其 ID，值填空字符串。');
 }
 return scene;
}
function negativeTags(value){
 const tags=text(value,'negativePrompt',2000);
 if(/[\p{Script=Han}]/u.test(tags))invalid('角色 negativePrompt 需要英文绘图标签，不要中文说明');
 return tags;
}
const role={kind:'role',hint:'返回 {"prompt":"明确要有的稳定外貌","negativePrompt":"明确排除的角色特征，无则空","outfits":"每行一套服装"}。字段都使用英文标签；正面外貌中不写排除项或服装。',validate:d=>{
 const prompt=text(d.prompt,'prompt',4000,true),outfits=text(d.outfits,'outfits',3000);
 if(/\b(coat|dress|shirt|jacket|uniform|raincoat|cloak|gown|trousers|pants|skirt|kimono|robe)\b/i.test(prompt))invalid('固定外貌 prompt 含服装，请把服装移到 outfits，不要遗漏原设定');
 if(/[\p{Script=Han}]/u.test(prompt+outfits))invalid('prompt 和 outfits 需要英文绘图标签，不要中文说明');
 const stable=require('./character-action.cjs').stableAppearance(prompt);
 if(!stable)invalid('prompt 只有临时动作或表情，请返回稳定外貌');
 const result={...d,prompt:stable,outfits};
 if(d.negativePrompt!==undefined)result.negativePrompt=negativeTags(d.negativePrompt);
 return result;
}};
function scene(catalog=[],requirePresence=false,packet){return {kind:'prompt',hint:'返回完整英文 prompt、negativePrompt 字符串，以及 needsCharacters 布尔值、characterIds 数组、characterOutfits 对象、characterOutfitIds 服装ID映射、characterViews 视角映射（front/back）、characterActions 每位入镜角色在本镜头的动作表情英文标签映射。仅使用提供的角色 ID。空镜 needsCharacters:false，characterIds:[]。',validate:d=>{let prompt=text(d.prompt,'prompt',16000,true);if(d.needsCharacters===undefined&&/\bno humans\b/i.test(prompt))d={...d,needsCharacters:false};if(typeof d.needsCharacters!=='boolean')invalid('每张图都需要 needsCharacters 布尔值，用于判断是否画人物');d=cast(d,catalog,requirePresence,packet);if(d.needsCharacters===false&&!/\bno humans\b/i.test(prompt))prompt+=' , no humans';return {...d,prompt,negativePrompt:text(d.negativePrompt,'negativePrompt',16000)};}};}
function match(catalog=[],requirePresence=false){return {kind:'cast',hint:'返回 {"needsCharacters":true或false,"characterIds":[],"characterOutfits":{},"characterOutfitIds":{},"characterViews":{},"characterActions":{}}。服装 ID 必须属于对应角色衣橱；默认服装可省略选择。仅关联已存在档案。未建档的陌生人也可 needsCharacters:true，但 characterIds 必须 []，characterOutfits 必须 {}，禁止创建新 ID。可用 ID 仅有：'+JSON.stringify(catalog.map(c=>({id:c.id,name:c.name}))),validate:d=>{if(typeof d.needsCharacters!=='boolean')invalid('出场判断缺少 needsCharacters 布尔值');return cast(d,catalog,requirePresence);}};}
function plan(batch,catalog=[],max=12,requirePresence=false){const anchors=require('./model-source.cjs').anchors(batch);return {kind:'plan',hint:`返回 {"scenes":[...]}，含 1–${max} 张画面。每张 anchorKey 必须选输入片段的 key（如 a1），软件会确定 afterId 与原文落点；不要编造 key。`,validate:d=>{
 if(!Array.isArray(d.scenes)||!d.scenes.length||d.scenes.length>max)invalid(`scenes 必须包含 1–${max} 个场景`);
 return {...d,scenes:d.scenes.map(s=>{s=scene(catalog,requirePresence).validate(object(s));delete s.anchorOffset;if(s.anchorKey!==undefined){const a=anchors.find(a=>a.key===scalarKey(s.anchorKey));if(!a)invalid('anchorKey 不在素材中，请使用输入的 key');return {...s,afterId:a.afterId,anchorText:a.text,anchorOffset:a.offset,reason:text(s.reason,'reason',1000)};}if(typeof s.afterId==='number'&&Number.isSafeInteger(s.afterId))s.afterId=String(s.afterId);const pieces=batch.filter(p=>p.afterId===s.afterId);if(!pieces.length)invalid('afterId 不在本批素材中，请原样使用输入的消息 ID');const quote=text(s.anchorText,'anchorText',16000,true),hits=[];for(const p of pieces){let at=-1;while((at=p.text.indexOf(quote,at+1))>=0){hits.push([p,at]);if(hits.length>1)break;}}if(hits.length!==1)invalid('anchorText 不能唯一定位原文，请改用输入片段的 anchorKey');return {...s,anchorText:quote,anchorOffset:(hits[0][0].start||0)+hits[0][1]+quote.length,reason:text(s.reason,'reason',1000)};})};
 }};}
function evidenceFromKeys(value,anchors,name){const keys=Array.isArray(value)?value:typeof value==='string'?value.split(/[,，]/).map(x=>x.trim()):[];if(!keys.length||keys.length>20||keys.some(k=>typeof k!=='string'||!anchors.some(a=>a.key===k)))invalid('角色证据编号不存在');const chosen=anchors.filter(a=>keys.includes(a.key));return chosen.find(a=>a.text.includes(name))?.text;}
function modelIdentity(value,source,name,trustedLookup=false){
 if(['original','原创'].includes(value))value={status:'original'};
 try{return require('./character-identity.cjs').grounded(value,source,name,trustedLookup);}
 catch(error){invalid(error.message+'；identity 请填写对象，例如 {"status":"original"}，不要直接填人物名称或描述。');}
}
function scan(source,{trustedLookup=false}={}){const anchors=require('./model-source.cjs').anchors([{afterId:'source',text:source}]);return {kind:'scan',hint:'返回 {"characters":[...]}。每个人的 name 必须来自原文，evidenceKey 选择含这个名字的输入片段 key。软件会还原原文证据，不要自己改写证据。未知外貌不要编造。',validate:d=>{if(!Array.isArray(d.characters)||d.characters.length>100)invalid('characters 必须为最多 100 项的数组');return {...d,characters:d.characters.map(c=>{object(c);const name=text(c.name,'name',80,true),evidence=c.evidenceKey!==undefined?evidenceFromKeys(c.evidenceKey,anchors,name):text(c.evidence,'evidence',200,true);if(!evidence||!source.includes(evidence)||!evidence.includes(name))invalid('角色证据无效：请选择包含该角色姓名的 evidenceKey，不要编造姓名或片段 key');return {...c,identity:modelIdentity(c.identity,source,name,trustedLookup),name,evidence,aliases:text(c.aliases,'aliases',300),appearance:text(c.appearance,'appearance',3000),prompt:require('./character-action.cjs').stableAppearance(text(c.prompt,'prompt',4000))||'person',negativePrompt:negativeTags(c.negativePrompt),outfits:text(c.outfits,'outfits',3000)};})};}};}
function roleFor(source){
 const colors={黑:'black|dark',白:'white',红:'red|crimson',蓝:'blue',绿:'green',紫:'purple|violet',金:'blond|blonde|gold|golden|yellow',银:'silver|silvery|white',灰:'gray|grey',棕:'brown',褐:'brown|hazel',粉:'pink',琥珀:'amber|gold|golden|yellow'};
 const features=[
  {label:'头发',chinese:'(?:长|短|卷|直|齐耳|齐肩|披肩|波浪|双|单){0,3}(?:头发|发(?!夹|带|饰|箍|圈|绳|卡|簪)|马尾)',english:'hair(?:ed)?|ponytails?|twintails?|braids?|bob|locks|curls|tresses'},
  {label:'眼睛',chinese:'(?:眼睛|眼(?!镜|罩|影|线)|瞳)',english:'eyes?|eyed|iris(?:es)?|pupils?'}
 ];
 const required=[],excluded=[];
 // Check only directly stated features. Keep the color attached to its body
 // part, so "不要绿头发，想要绿眼睛" is valid and never excludes green eyes.
 const denial='(?:不要|并非|不是|不喜欢|不想要|不需要|不戴|不留|避免|排除|禁止|杜绝|忌|去掉|不想|没有|勿)';
 const directDenial=new RegExp(denial+'(?:有|戴|留|用|出现|设为|画成)?\\s*$');
 const unclearScope=new RegExp(denial+'|未知|未提|是否|不确定');
 function polarity(index){
  const clause=source.slice(0,index).split(/[。！？；\n，,;]/).pop();
  if(directDenial.test(clause))return 'negative';
  // Lists and uncertainty are left to the model. Forcing the second item of
  // “不要眼镜、红发和绿眼睛” into the positive channel would reject a correct reply.
  return unclearScope.test(clause)?'unknown':'positive';
 }
 for(const [color,en] of Object.entries(colors))for(const feature of features){
  const mentions=[...source.matchAll(new RegExp(color+'色?(?:的)?'+feature.chinese,'g'))];
  if(!mentions.length)continue;
  const positive=mentions.some(m=>polarity(m.index)==='positive'),canonical=en.split('|')[0];
  if(!positive&&!mentions.every(m=>polarity(m.index)==='negative'))continue;
  // A compound exclusion such as 红色马尾 is narrower than red hair.
  // Preserve the model's specific tags instead of inventing a broader ban.
  if(!positive&&mentions.some(m=>!(new RegExp('^'+color+'色?(?:的)?(?:头发|发|眼睛|眼|瞳)$')).test(m[0])))continue;
  const modifiers='(?:[ -]+(?:colored|coloured|long|short|straight|wavy|curly|twin|side|bobbed|shoulder-length|almond-shaped)){0,3}';
  const check={label:color+feature.label,tag:new RegExp('\\b(?:'+(positive?en:canonical)+')'+modifiers+'[ -]+(?:'+feature.english+')\\b','i')};
  if(positive)required.push(check);
  else excluded.push({...check,fallback:canonical+(feature.label==='头发'?' hair':' eyes')});
 }
 const glasses=[...source.matchAll(/眼镜/g)];
 if(glasses.length&&glasses.every(m=>polarity(m.index)==='negative'))excluded.push({label:'眼镜',tag:/\b(?:glasses|eyeglasses|spectacles)\b/i,fallback:'glasses'});
 return {...role,hint:role.hint+' 必须保留这些原文明确特征：'+required.map(f=>f.label).join('、'),validate:data=>{
  const result=role.validate(data),tags=result.prompt.replaceAll('_',' ');
  for(const f of required)if(!f.tag.test(tags))invalid('固定外貌漏掉原文明确特征：'+f.label+'。请将颜色和对应部位写在同一个英文标签中。');
  let negative=result.negativePrompt||'';
  for(const f of excluded){
   if(f.tag.test(tags))invalid('明确排除的角色特征「'+f.label+'」应从 prompt 移到 negativePrompt');
   if(!f.tag.test(negative.replaceAll('_',' ')))negative=[negative,f.fallback].filter(Boolean).join(', ');
  }
  result.negativePrompt=negativeTags(negative);
  return result;
 }};
}
module.exports={missingActorActions,modelIdentity,OutputError,parse,role,roleFor,scene,match,plan,scan};
