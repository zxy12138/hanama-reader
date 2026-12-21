const layout=require('../story-layout.js');
const reader=require('../reader-model.js');
const bookmarks=require('./bookmarks.cjs');

const pagination={
  cursor:{type:'integer',minimum:0,description:'上一页返回的 nextCursor。'},
  limit:{type:'integer',minimum:1,maximum:100}
};
const storyId={type:'string',description:'当前书籍的 storyId，可从 list_books 或 inspect_book 取得。'};
const definitions=[
  ['list_books','分页查看书架上的书名和消息数，返回当前书籍的 storyId。',{...pagination},[]],
  ['inspect_book','查看当前书的概要、目录、书签或已插入正文的配图。目录没有正式章节时会列出对话并标记 fallback。',{
    section:{type:'string',enum:['overview','chapters','bookmarks','images']},...pagination
  },[]],
  ['rename_book','修改当前书在书架上的书名，同时核对先前读取的书名。',{
    storyId,expectedTitle:{type:'string'},title:{type:'string',minLength:1,maxLength:200}
  }],
  ['add_bookmark','在当前书中给一段可见且能唯一定位的原文添加书签。若有重复，请提供更长原文或指定消息 ID。',{
    storyId,text:{type:'string',minLength:1,maxLength:2000},messageId:{type:'string'}
  },['storyId','text']],
  ['remove_bookmark','取消本书中指定的一个书签。用 inspect_book 的 bookmarks 列表确认 bookmarkId。',{
    storyId,bookmarkId:{type:'string'}
  }]
];
const readTools=new Set(['list_books','inspect_book']);
const writeTools=new Set(['rename_book','add_bookmark','remove_bookmark']);

function page(items,args,format){
  const {cursor=0,limit=40}=args;
  if(!Number.isSafeInteger(cursor)||cursor<0||!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw Error('分页参数无效，每页可查 1–100 项');
  const end=cursor+limit;
  return {items:items.slice(cursor,end).map(format),total:items.length,nextCursor:end<items.length?end:null};
}

function read(name,args,{story,shelfSummaries,effectiveRules}){
  const base={storyId:story.id};
  if(name==='list_books'){
    const {items,...rest}=page(shelfSummaries(),args,b=>({storyId:b.id,title:b.title,messageCount:b.messageCount}));
    return {...base,...rest,books:items};
  }
  if(name!=='inspect_book')throw Error('未知书架读取操作');
  const section=args.section??'overview';
  base.title=story.title;
  if(section==='overview')
    return {...base,messageCount:story.messages.length,bookmarkCount:story.bookmarks?.length||0,imageCount:layout.insertedImages(story).size};
  let result;
  if(section==='chapters'){
    result=page(layout.chapters(story,effectiveRules()),args,c=>({title:c.title,start:c.start,fallback:!!c.fallback}));
  }else if(section==='bookmarks'){
    result=page(story.bookmarks||[],args,b=>({bookmarkId:b.id,excerpt:b.excerpt,start:b.start,end:b.end}));
  }else if(section==='images'){
    const images=Array.from(layout.insertedImages(story).values());
    const order=new Map(story.messages.map((m,i)=>[m.id,i]));
    images.sort((a,b)=>order.get(a.afterId)-order.get(b.afterId)||(a.offset??Infinity)-(b.offset??Infinity));
    result=page(images,args,i=>({imageId:i.id,caption:String(i.caption||'').slice(0,200),messageId:i.afterId,offset:i.offset??null}));
  }else throw Error('请选择概要、目录、书签或正文配图');
  return {...base,...result,section};
}

function findBookmarkRange(story,rules,args){
  if(typeof args.text!=='string'||!args.text.trim()||args.text.length>2000)
    throw Error('请输入 1–2000 字需要加书签的原文');
  const text=reader.normalize(args.text), analyzed=reader.analyzeMessages(story.messages,rules);
  let range;
  for(const [i,message] of story.messages.entries()){
    if(args.messageId!==undefined&&message.id!==args.messageId)continue;
    let offset=0;
    for(const part of analyzed.messages[i].segments){
      const hit=part.hidden?-1:part.text.indexOf(text);
      if(hit>=0){
        if(range||part.text.indexOf(text,hit+1)>=0)throw Error('找到多处相同原文，请提供更长的原文或指定消息 ID');
        const start={messageId:message.id,offset:offset+hit};
        range={start,end:{messageId:message.id,offset:start.offset+text.length}};
      }
      offset+=part.text.length;
    }
  }
  if(!range)throw Error('在当前可见正文中找不到这段连续原文，请核对后重新选择');
  return range;
}

// The caller persists this patch through the workspace checkpoint before reporting success.
function prepare(name,args,{story,effectiveRules}){
  if(!args.storyId||args.storyId!==story.id||!story.messages?.length)throw Error('目标书籍已切换或不存在，请重新查看当前书');
  if(name==='rename_book'){
    if(typeof args.title!=='string'||!args.title.trim()||args.title.trim().length>200)throw Error('书名需为 1–200 字');
    const title=args.title.trim(),changed=story.title!==title;
    if(typeof args.expectedTitle!=='string'||changed&&args.expectedTitle!==story.title)throw Error('当前书名已变化，请重新读取后再改名');
    return {patch:changed?{title}:{},result:{storyId:story.id,title,changed}};
  }
  const updated={...story,bookmarks:[...(story.bookmarks||[])]};
  if(name==='add_bookmark'){
    const range=findBookmarkRange(story,effectiveRules(),args);
    const before=updated.bookmarks.length,bookmark=bookmarks.add(updated,range),changed=updated.bookmarks.length!==before;
    return {patch:changed?{bookmarks:updated.bookmarks}:{},result:{storyId:story.id,bookmarkId:bookmark.id,excerpt:bookmark.excerpt,changed}};
  }
  if(name==='remove_bookmark'){
    if(typeof args.bookmarkId!=='string'||!updated.bookmarks.some(b=>b.id===args.bookmarkId))throw Error('本书中找不到这个书签，请重新查看书签列表');
    bookmarks.remove(updated,args.bookmarkId);
    return {patch:{bookmarks:updated.bookmarks},result:{storyId:story.id,bookmarkId:args.bookmarkId,changed:true}};
  }
  throw Error('未知书架写入操作');
}
module.exports={definitions,readTools,writeTools,read,prepare};
