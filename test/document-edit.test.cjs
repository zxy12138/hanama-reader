const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readRaw:read,prepare}=require('../desktop/document-edit.cjs');
const make=()=>({id:'s',title:'试稿',messages:[
 {id:'a',name:'甲',text:'red\r\nfox'},
 {id:'b',name:'乙',text:'blue sky',manualExcluded:[{from:5,to:8,groupId:'g'}]},
 {id:'c',name:'甲',text:'green'}
],images:[{id:'pic',afterId:'b',offset:6}],
bookmarks:[{id:'mark',start:{messageId:'b',offset:5},end:{messageId:'b',offset:8},excerpt:'sky'}]});
function save(s,text,changes){
 const r=prepare(s,{text,revision:read(s).revision,changes});
 if(r.patch)Object.assign(s,r.patch);
 assert.equal(read(s).revision,r.revision);assert.equal(read(s).text,text);
}
test('全文编辑跨消息合并，保留说话人、插图、书签与未修改的隐藏范围',()=>{
 const s=make(),{text}=read(s);
 const from=text.indexOf('fox'),to=text.indexOf('blue')+2;
 save(s,text.slice(0,from)+'树'+text.slice(to),[{from,to,text:'树'}]);
 assert.deepEqual(s.messages.map(m=>m.id),['a','c']);
 const at=s.messages[0].text.indexOf('sky');
 assert.deepEqual(s.messages[0].manualExcluded,[{from:at,to:at+3,groupId:'g'}]);
 assert.equal(s.images[0].afterId,'a');assert.equal(s.images[0].offset,at+1);
 assert.deepEqual(s.bookmarks[0].start,{messageId:'a',offset:at});
 assert.equal(s.bookmarks[0].excerpt,'sky');
});
test('精确回放多处修改，保留中间的消息、隐藏范围和插图',()=>{
 const s=make(),before=read(s).text,mid=s.messages[1];
 const first={from:0,to:3,text:'rain'},after='rain'+before.slice(3);
 const end={from:after.length,to:after.length,text:'\nwind'};
 save(s,after+'\nwind',[first,end]);
 assert.equal(s.messages[1],mid);assert.deepEqual(s.images[0],{id:'pic',afterId:'b',offset:6});
 assert.equal(s.messages[2].text,'green\nwind');
});
test('通过最终文本保存、冲突保护、清空和空白书继续输入',()=>{
 const s=make();const initial=read(s);
 save(s,initial.text.replace('red','hot').replace('green','cold'));
 assert.deepEqual(s.messages.map(m=>m.id),['a','b','c']);assert.equal(s.bookmarks[0].excerpt,'sky');
 assert.throws(()=>prepare(s,{revision:initial.revision,text:'覆盖'}),/改变/);
 save(s,'');assert.equal(s.messages.length,1);assert.equal(s.images[0].offset,0);assert.equal(s.bookmarks.length,0);
 save(s,'重新开始');assert.equal(s.messages[0].text,'重新开始');
});
test('删除整个首条消息使后续发言身份直接前移',()=>{
 const s=make(),before=read(s).text,from=before.indexOf('blue');
 save(s,before.slice(from),[{from:0,to:from,text:''}]);
 assert.deepEqual(s.messages.map(m=>m.id),['b','c']);assert.equal(s.messages[0].name,'乙');
});
const documents=require('../desktop/document-edit.cjs');
const hiddenRules=[{enabled:true,start:'<x>',end:'</x>',includeBounds:true}];
test('净稿按可见区间投影重复词、整条消息及图与书签的位置',()=>{
 const m=(id,text,extra={})=>({id,name:'甲',text,...extra});
 const old={id:'s',title:'春',useGlobalRules:true,liveChat:true,messages:[
  m('a','雨雨<暖>xxx<冷>晴',{aiExcluded:[{from:2,to:5}],manualExcluded:[{from:0,to:1}],dedupExcluded:[{from:5,to:8}]}),
  m('b','<x>过场</x>'),m('c','河畔<冷>晚晴')],
  images:[{id:'left',afterId:'a',offset:1},{id:'middle',afterId:'b',offset:4},{id:'tail',afterId:'c',offset:5}],
  bookmarks:[{id:'note',start:{messageId:'c',offset:5},end:{messageId:'c',offset:7}}],
  manualHideHistory:[{id:'r'}],bookJobs:{clean:{id:'old'}}};
 const local=[{enabled:true,start:'<冷',end:'>',includeBounds:true}];
 const view=documents.read(old,local,hiddenRules);
 assert.equal(view.text,'雨晴\n河畔晚晴');assert.equal(view.isManuscript,false);
 const change=documents.prepareManuscript(old,{revision:view.revision,text:'青'+view.text,changes:[{from:0,to:0,text:'青'}]},local,hiddenRules);
 assert.deepEqual(change.localRules,[]);assert.equal(old.liveChat,true);assert.equal(old.messages.length,3);
 const clean={...old,...change.patch};assert.deepEqual(clean.messages.map(m=>m.id),['a','c']);
 assert.deepEqual(clean.messages.map(m=>m.text),['青雨晴','河畔晚晴']);
 assert.deepEqual(clean.images.map(p=>[p.afterId,p.offset]),[['a',1],['c',0],['c',2]]);
 assert.deepEqual(clean.bookmarks[0].start,{messageId:'c',offset:2});assert.equal(clean.bookmarks[0].excerpt,'晚晴');
 assert.equal(clean.useGlobalRules,false);assert.equal(clean.liveChat,false);assert.equal(clean.bookJobs,undefined);
 assert.equal(documents.read(clean,[],hiddenRules).revision,change.revision);
 const changed=documents.prepareManuscript(clean,{revision:change.revision,text:'<x>以后保留</x>'},[],hiddenRules);
 assert.equal(documents.read({...clean,...changed.patch},[],hiddenRules).text,'<x>以后保留</x>');
});
test('相同净稿但隐藏位置被移动时，陈旧的编辑操作必须重载',()=>{
 const s={title:'重复',messages:[{id:'0',text:'晴晴',manualExcluded:[{from:0,to:1}]}]};
 const view=documents.read(s);s.messages[0].manualExcluded=[{from:1,to:2}];
 assert.throws(()=>documents.prepareManuscript(s,{text:'春晴',revision:view.revision}),/改变/);
});
test('原书整理前版本独立存储，恢复旧定位、规则和正文并解除净稿绑定',async()=>{
 const fs=require('node:fs/promises'),path=require('node:path'),{WorkspaceStore}=require('../desktop/workspace-store.cjs'),versions=require('../desktop/document-version.cjs');
 const root=await fs.mkdtemp(path.join(__dirname,'../.reader-test/document-version-'));
 const store=new WorkspaceStore(path.join(root,'story.json'));
 const image={id:'img',afterId:'a',offset:4,dataUrl:'data:image/png;base64,ORIGINALPIXELS'};
 const s={id:'history',title:'旧版',messages:[{id:'a',text:'晴<x>阴</x>雨'}],images:[image],sources:[{path:'旧的来源.txt'},{path:'保留来源.txt'}],useGlobalRules:false};
 await versions.write(store,s,hiddenRules);store.gallery=[image];
 const choices=await fs.readdir(path.join(root,'document-versions'));assert.equal(choices.length,1);
 const version=await fs.readFile(path.join(root,'document-versions',choices[0]),'utf8');
 assert.ok(!version.includes('ORIGINALPIXELS'));assert.ok(version.includes('<x>阴</x>'));
 const main={...s,sources:[s.sources[1]],manuscript:true,cleanFile:{path:'new.txt'},messages:[{id:'a',text:'改好之后'}],images:[{...image,offset:0}]};
 const restored=await versions.restore(store,main);assert.deepEqual(restored.patch.messages,s.messages);assert.deepEqual(restored.localRules,hiddenRules);
 assert.equal(restored.patch.cleanFile,undefined);assert.equal(restored.patch.images[0].offset,4);assert.equal(restored.patch.manuscript,undefined);
 assert.deepEqual(restored.patch.sources,[s.sources[1]]);
 await versions.forget(store,s.id);await assert.rejects(()=>versions.restore(store,main),/已保留/);
});
