const layout=require('../story-layout.js');
const {resolveParagraphEnds}=require('./chapter-headings.cjs');

const definitions=[
 ['list_gallery_images','列出本书已有的图库图片，最新的排在前面。返回图片 ID、图注、是否已插入和已有的正文位置。',{
  query:{type:'string',maxLength:160,description:'可选，根据图注或绘图提示词查找。'},
  cursor:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}
 },[]],
 ['insert_gallery_images','直接使用图库已有的图片，按指定顺序插入本书正文。选段时用 read_chapter_anchors 的 anchorId 和 revision，图片放在段末；也可按消息 ID 和偏移定位。省略位置时用图片已有的正文位置。已经插入的图保留原位。',{
  storyId:{type:'string'},revision:{type:'string',description:'使用 anchorId 时必填，同一次段落读取返回的修订号。'},
  placements:{type:'array',minItems:1,maxItems:100,items:{type:'object',properties:{
   imageId:{type:'string'},anchorId:{type:'string'},afterId:{type:'string',description:'目标消息 ID。'},
   offset:{type:'integer',minimum:0,description:'目标消息内的 UTF-16 偏移，省略则放在消息末。'}
  },required:['imageId'],additionalProperties:false}}
 },['storyId','placements']]
];

function library(story,gallery){
 const attached=new Map((story.images||[]).map(image=>[image.id,image]));
 const records=new Map(gallery.map(image=>[image.id,image]));
 // Imported legacy placements can exist before the first gallery checkpoint.
 for(const [id,image] of attached)if(!records.has(id))records.set(id,image);
 for(const [id,image] of records){
  if(!id||image.deletedAt||image.missing||image.kind==='cover'||!(image.asset||image.dataUrl||attached.get(id)?.dataUrl)||
     image.sourceStoryId!==story.id&&!attached.has(id))records.delete(id);
 }
 return {records,attached};
}

function read(story,args={},gallery=[]){
 const {query='',cursor=0,limit=30}=args;
 if(typeof query!=='string'||query.length>160||!Number.isSafeInteger(cursor)||cursor<0||
    !Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('图库查询参数无效，每页可查 1–100 张');
 const {records,attached}=library(story,gallery),placed=layout.insertedImages(story);
 const term=query.trim().toLowerCase();
 const matches=Array.from(records.values()).reverse().filter(image=>!term||
  [image.caption,image.scenePrompt,image.prompt].some(text=>String(text||'').toLowerCase().includes(term)));
 const images=matches.slice(cursor,cursor+limit).map(image=>{
  const location=attached.get(image.id)||image;
  return {imageId:image.id,caption:String(image.caption||'').slice(0,200),description:String(image.scenePrompt||image.prompt||'').slice(0,200),
   inserted:placed.has(image.id),afterId:location.afterId??null,offset:location.offset??null};
 });
 const end=cursor+images.length;
 return {storyId:story.id,images,total:matches.length,nextCursor:end<matches.length?end:null};
}

function prepare(story,args,gallery=[],localRules=[],globalRules=[]){
 if(!args?.storyId||args.storyId!==story.id||!story.messages?.length)throw Error('当前书籍已切换或不存在，请重新选择');
 if(!Array.isArray(args.placements)||!args.placements.length||args.placements.length>100)throw Error('一次可插入 1–100 张图库图片');
 const {records,attached}=library(story,gallery),placed=layout.insertedImages(story);
 const seen=new Set(),paragraphs=[];
 for(const entry of args.placements){
  if(!entry||typeof entry!=='object'||Array.isArray(entry)||!records.has(entry.imageId))
   throw Error('图片不在本书图库中，或已被删除、文件缺失，请重新查看图库');
  if(Object.keys(entry).some(key=>!['imageId','anchorId','afterId','offset'].includes(key)))
   throw Error('插图位置参数无效，请使用 anchorId 或 afterId 与 offset');
  if(seen.has(entry.imageId))throw Error('同一批次中请为每张图只指定一个位置');
  seen.add(entry.imageId);
  if(entry.anchorId!==undefined){
   if(typeof entry.anchorId!=='string'||!/^p[1-9]\d*$/.test(entry.anchorId)||entry.afterId!==undefined||entry.offset!==undefined)
    throw Error('请使用一个自然段位置，或一个消息位置');
   if(!placed.has(entry.imageId))paragraphs.push(entry.anchorId);
  }else if((entry.afterId!==undefined&&(typeof entry.afterId!=='string'||!entry.afterId))||
           (entry.offset!==undefined&&(!entry.afterId||!Number.isSafeInteger(entry.offset)||entry.offset<0))){
   throw Error('正文插图位置无效，请核对消息和偏移');
  }
 }
 const ends=paragraphs.length||(args.revision!==undefined&&args.placements.some(e=>!placed.has(e.imageId)))
  ?resolveParagraphEnds(story,paragraphs,args.revision,localRules,globalRules):new Map();
 const additions=new Map(),placements=[];
 for(const entry of args.placements){
  const {imageId}=entry,picture=attached.get(imageId)||records.get(imageId);
  const existing=placed.get(imageId);
  let position;
  if(existing)position=layout.anchor(story,{messageId:existing.afterId,offset:existing.offset});
  else if(entry.anchorId)position=ends.get(entry.anchorId);
  else if(entry.afterId)position=layout.anchor(story,{messageId:entry.afterId,offset:entry.offset});
  else{
   if(!picture.afterId)throw Error('这张图尚无正文位置，请用目标段落或消息指定插图位置');
   position=layout.anchor(story,{messageId:picture.afterId,offset:picture.offset});
  }
  if(!existing)additions.set(imageId,{...records.get(imageId),...picture,afterId:position.messageId,offset:position.offset,pending:false});
  placements.push({imageId,afterId:position.messageId,offset:position.offset,inserted:!existing});
 }
 const patch={};
 if(additions.size){
  // Keep previously placed images in order. New images at the same character
  // offset, including reattached drafts, follow the requested batch order.
  patch.images=[...(story.images||[]).filter(image=>!additions.has(image.id)),...additions.values()];
 }
 return {patch,result:{storyId:story.id,inserted:additions.size,alreadyInserted:placements.length-additions.size,placements}};
}

module.exports={definitions,read,prepare};
