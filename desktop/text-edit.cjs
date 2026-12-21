const layout=require('../story-layout.js'),model=require('../reader-model.js');
function selection(story,args){const a=layout.anchor(story,args.start),b=layout.anchor(story,args.end);if(a.messageId!==b.messageId)throw Error('请先选择同一段正文中的文字');if(b.offset<=a.offset)throw Error('请选择需要修改的文字');const m=story.messages.find(m=>m.id===a.messageId),text=model.normalize(m.text);return {m,text,from:a.offset,to:b.offset,original:text.slice(a.offset,b.offset)};}
function apply(story,args){const x=selection(story,args);if(args.original!==x.original)throw Error('原文已改变，请重新选择');if(typeof args.replacement!=='string'||args.replacement.length>30000)throw Error('修改稿最多 30000 字');
 story.textEditUndo={message:structuredClone(x.m),images:(story.images||[]).map(i=>({id:i.id,offset:i.offset})),bookmarks:structuredClone(story.bookmarks||[]),history:structuredClone(story.manualHideHistory||[])};
 const delta=args.replacement.length-(x.to-x.from),pos=n=>n<=x.from?n:n>=x.to?n+delta:x.from+Math.min(n-x.from,args.replacement.length);
 x.m.text=x.text.slice(0,x.from)+args.replacement+x.text.slice(x.to);
 for(const key of ['aiExcluded','manualExcluded','restoredRanges'])if(x.m[key])x.m[key]=x.m[key].flatMap(r=>r.to<=x.from?[r]:r.from>=x.to?[{...r,from:r.from+delta,to:r.to+delta}]:[...(r.from<x.from?[{...r,to:x.from}]:[]),...(r.to>x.to?[{...r,from:x.from+args.replacement.length,to:r.to+delta}]:[])]);
 for(const i of story.images||[])if(i.afterId===x.m.id&&Number.isFinite(i.offset))i.offset=pos(i.offset);
 for(const b of story.bookmarks||[])for(const a of [b.start,b.end])if(a.messageId===x.m.id)a.offset=pos(a.offset);
 for(const h of story.manualHideHistory||[])for(const r of h.restoreOnUndo||[])if(r.messageId===x.m.id){r.from=pos(r.from);r.to=pos(r.to);}
 story.contentRevision=(story.contentRevision||0)+1;
}
function undo(story){const u=story.textEditUndo;if(!u)throw Error('没有可撤销的正文修改');const i=story.messages.findIndex(m=>m.id===u.message.id);if(i<0)throw Error('原段落已不存在');story.messages[i]=u.message;for(const x of story.images||[]){const old=u.images.find(p=>p.id===x.id);if(old)x.offset=old.offset;}story.bookmarks=u.bookmarks;story.manualHideHistory=u.history;delete story.textEditUndo;story.contentRevision=(story.contentRevision||0)+1;}
module.exports={selection,apply,undo};
