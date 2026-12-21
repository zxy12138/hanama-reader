const {createHash}=require('node:crypto');
const characters=require('./characters.cjs');
const wardrobe=require('./character-wardrobe.cjs');
const review=require('./character-review.cjs');

const string=maxLength=>({type:'string',maxLength});
const outfitFields={id:string(100),name:string(80),prompt:string(1000),backPrompt:string(1000),negativePrompt:string(1000)};
const fields={
  id:{...string(100),description:'现有角色必须带上读取到的 id，新建时省略。'},
  name:string(80),aliases:{...string(300),description:'多个别名用顿号分开。'},
  appearance:{...string(3000),description:'中文外貌设定。'},
  prompt:{...string(4000),description:'角色稳定外貌的英文正面标签。'},
  outfits:{...string(3000),description:'角色的服装备注，每行一套；具名方案在 wardrobe 中编辑。'},
  negativePrompt:string(2000),backPrompt:string(4000),enabled:{type:'boolean'},
  referenceImageId:{...string(100),description:'已存在的图库图片 ID，空字符串解除绑定。'},
  strength:{type:'number',minimum:0,maximum:1},fidelity:{type:'number',minimum:0,maximum:1},
  wardrobe:{type:'array',maxItems:30,items:{type:'object',properties:outfitFields,additionalProperties:false},
    description:'按服装 id 或现有名称修改指定字段，新服装提供 name 和 prompt，未列出的服装保留。'},
  defaultOutfitId:string(100),defaultOutfitName:{...string(80),description:'也可按名称指定刚添加的默认服装。'}
};
const definitions=[
  ['read_character_profiles','查看当前书的角色档案，包括停用角色。默认列出名字、别名与 ID；批量编辑前用 details:true 或 ids 读取原始设定、正负标签、衣橱及参考图 ID。', {
    ids:{type:'array',minItems:1,maxItems:50,items:string(100)},query:string(100),details:{type:'boolean'},
    cursor:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:50}
  },[]],
  ['update_character_profiles','将一批角色修改保存到当前书。先读取档案取得 storyId 和 revision。修改已有角色必须带 id，只写想变更的字段。新建提供名字和具体外貌的英文 prompt。外貌编辑保留原有身份指认状态。', {
    storyId:string(200),revision:string(64),
    profiles:{type:'array',minItems:1,maxItems:50,items:{type:'object',properties:fields,additionalProperties:false}}
  },['storyId','revision','profiles']]
];
function revision(story){
  return createHash('sha256').update(JSON.stringify([story.id,story.characters||[]])).digest('hex');
}
function summary(c){
  return {id:c.id,name:c.name,aliases:c.aliases||'',enabled:c.enabled!==false,needsReview:!!review.required(c)};
}
function detail(c){
  const identity=c.identity||{};
  return {...summary(c),appearance:c.appearance||'',prompt:c.prompt||'',negativePrompt:c.negativePrompt||'',
    backPrompt:c.backPrompt||'',outfits:c.outfits||'',wardrobe:wardrobe.list(c).map(({id,name,prompt,backPrompt,negativePrompt})=>
      ({id,name,prompt,backPrompt,negativePrompt})),defaultOutfitId:c.defaultOutfitId||'',
    referenceImageId:c.referenceImageId||'',strength:c.strength??0.8,fidelity:c.fidelity??0.8,
    identity:{status:identity.status||'original',name:identity.name||'',work:identity.work||'',tags:identity.tags||''}};
}
function read(story,args={}){
  const all=story.characters||[];
  const {ids,query='',cursor=0,details=!!ids,limit=ids?.length??(details?10:40)}=args;
  if(typeof query!=='string'||query.length>100||typeof details!=='boolean'||
      !Number.isSafeInteger(cursor)||cursor<0||!Number.isSafeInteger(limit)||limit<1||limit>50)
    throw Error('角色查询参数无效，每页可读取 1–50 个角色。');
  const key=s=>s.normalize('NFKC').trim().toLowerCase();
  let rows=all;
  if(ids!==undefined){
    if(!Array.isArray(ids)||!ids.length||ids.length>50||ids.some(id=>typeof id!=='string'||!id))throw Error('角色 ID 列表无效。');
    rows=[...new Set(ids)].map(id=>{const row=all.find(c=>c.id===id);if(!row)throw Error('角色已不存在，请重新读取档案。');return row;});
  }
  if(query.trim())rows=rows.filter(c=>review.names(c).some(n=>key(n).includes(key(query))));
  const profiles=[];let size=0;
  for(const c of rows.slice(cursor,cursor+limit)){
    const result=details?detail(c):summary(c);
    size+=JSON.stringify(result).length;
    if(profiles.length&&size>24000)break;
    profiles.push(result);
  }
  return {storyId:story.id,revision:revision(story),profiles,total:rows.length,nextCursor:cursor+profiles.length<rows.length?cursor+profiles.length:null};
}
function validateFields(input,allowed){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('角色修改必须是对象。');
  for(const [key,value] of Object.entries(input)){
    if(!Object.hasOwn(allowed,key))throw Error('未知的角色字段：'+key);
    const spec=allowed[key];
    if(spec.type==='string'&&(typeof value!=='string'||value.length>spec.maxLength)||
       spec.type==='boolean'&&typeof value!=='boolean'||
       spec.type==='number'&&(!Number.isFinite(value)||value<0||value>1)||
       spec.type==='array'&&(!Array.isArray(value)||value.length>spec.maxItems))throw Error('角色字段格式或长度无效：'+key);
  }
}
function mergeOutfits(previous,changes){
  const entries=[...wardrobe.list(previous||{})],seen=new Set();
  for(const change of changes){
    validateFields(change,outfitFields);
    const index=entries.findIndex(o=>change.id!==undefined?o.id===change.id:o.name===change.name?.trim());
    if(change.id!==undefined&&index<0)throw Error('指定服装已不存在，请重新读取衣橱。');
    if(index<0){seen.add(entries.length);entries.push({...change});}
    else{
      if(seen.has(index))throw Error('同一套服装在一批修改中出现多次。');
      seen.add(index);entries[index]={...entries[index],...change};
    }
  }
  return entries;
}
function prepare(story,args,gallery=[]){
  if(!story.messages?.length)throw Error('请先打开一本书。');
  if(args?.storyId!==story.id||args.revision!==revision(story))throw Error('角色档案或当前书籍已变化，请重新读取后再修改。');
  if(!Array.isArray(args.profiles)||!args.profiles.length||args.profiles.length>50)throw Error('一批可修改 1–50 个角色。');
  const rows=[...(story.characters||[])],targets=[],checkNames=[],ids=new Set();
  let updated=0,created=0;
  for(const input of args.profiles){
    validateFields(input,fields);
    const index=input.id===undefined?-1:rows.findIndex(c=>c.id===input.id),previous=rows[index];
    if(input.id!==undefined){
      if(!previous)throw Error('角色已不存在，请重新读取档案。');
      if(ids.has(input.id))throw Error('同一角色在一批修改中出现多次。');
      if(Object.keys(input).length===1)throw Error('请指定要修改的角色字段。');
    }else if(rows.length>=200)throw Error('每本书最多保存 200 个角色。');
    if(input.referenceImageId&&input.referenceImageId!==previous?.referenceImageId&&
      !gallery.some(i=>i.id===input.referenceImageId&&!i.deletedAt&&!i.missing))throw Error('定稿图已不存在，请重新选择。');
    const changes={...input};delete changes.id;
    if(changes.wardrobe)changes.wardrobe=mergeOutfits(previous,changes.wardrobe);
    if(Object.hasOwn(changes,'defaultOutfitName')){
      if(Object.hasOwn(changes,'defaultOutfitId'))throw Error('请按服装名称或 ID 中的一种方式选择默认服装。');
      const name=changes.defaultOutfitName.trim();
      const suits=wardrobe.normalize({...previous,...changes,defaultOutfitId:''},previous).wardrobe;
      const suit=suits.find(o=>o.name===name);
      if(name&&!suit)throw Error('未找到要设为默认的服装。');
      if(changes.wardrobe)changes.wardrobe=suits;
      changes.defaultOutfitId=suit?.id||'';delete changes.defaultOutfitName;
    }
    if(Object.hasOwn(changes,'negativePrompt'))changes.negativePromptManual=true;
    const normalized=characters.profile({...previous,...changes},previous);
    let value;
    if(previous){
      value={...previous};
      for(const key of Object.keys(changes))value[key]=normalized[key];
      if(JSON.stringify(value)!==JSON.stringify(previous)){
        value.updatedAt=Math.max(Date.now(),(Number(previous.updatedAt)||0)+1);
        rows[index]=value;updated++;
      }
    }else{value=review.validate(normalized);rows.push(value);created++;}
    if(!previous||value.name!==previous.name||value.aliases!==previous.aliases)checkNames.push(value);
    ids.add(value.id);targets.push({id:value.id,name:value.name,changed:!previous||rows[index]!==previous});
  }
  for(const profile of checkNames)review.checkDistinctNames({characters:rows},profile);
  const patch={};
  if(created||updated){
    patch.characters=rows;
    const draw=story.bookJobs?.draw,unit=draw?.units?.[draw.cursor];
    if(unit){
      const job={...draw,units:[...draw.units]};job.units[job.cursor]={...unit};
      review.invalidatePrompt(job);
      patch.bookJobs={...story.bookJobs,draw:job};
    }
  }
  return {patch,result:{storyId:story.id,revision:revision({...story,characters:rows}),created,updated,
    unchanged:targets.length-created-updated,profiles:targets}};
}
module.exports={definitions,read,prepare};
