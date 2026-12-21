const {test}=require('node:test'),assert=require('node:assert/strict');
const jobs=require('../desktop/book-jobs.cjs'),model=require('../reader-model.js'),core=require('../desktop/core.cjs');
const story=text=>({id:'test',messages:[{id:'m',name:'测试',text}],images:[]});
const response=data=>({choices:[{message:{content:JSON.stringify(data)},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20}});
test('从最后一张正文图的准确位置起步，兼容手动图、已移动的图和旧版段末图',()=>{
 const s=story('春。');s.messages.push({id:'m2',text:'甲😀乙\r\n[隐藏]丙。'},{id:'m3',text:'丁。'});
 s.images=[
  {id:'active',afterId:'m2',offset:4},{id:'earlier-in-text',afterId:'m2',offset:1},
  {id:'cover',kind:'cover',afterId:'m3'},{id:'pending',pending:true,afterId:'m3'},
  {id:'deleted',deletedAt:1,afterId:'m3'},{id:'orphan',afterId:'gone'},
  {id:'latest-in-gallery',afterId:'m'}
 ];
 const rules=[{enabled:true,start:'[',end:']',includeBounds:true}],opts={group:'paragraph',drawing:{width:768,steps:28}};
 const plan=()=>jobs.planAfterLastImage(s,rules,opts);
 const initial=plan();assert.deepEqual(initial.anchor,{imageId:'active',messageId:'m2',messageNumber:2,offset:4});
 assert.deepEqual(initial.units.map(u=>u.pieces),[[{afterId:'m2',start:9,end:11}],[{afterId:'m3',start:0,end:2}]]);
 opts.drawing.steps=30;
 assert.throws(()=>jobs.startAfterLastImage(s,null,opts,plan(),initial.token),/刷新续配/);
 opts.drawing.steps=28;s.images[0].offset=1;
 assert.throws(()=>jobs.startAfterLastImage(s,null,opts,plan(),initial.token),/刷新续配/);
 s.images[0].offset=undefined;
 assert.deepEqual(plan().units.map(u=>u.pieces),[[{afterId:'m3',start:0,end:2}]]);
 s.images.push({id:'end',afterId:'m3'});assert.match(plan().reason,/没有待配图/);
 s.images=s.images.filter(p=>p.pending||p.deletedAt||p.kind||p.afterId==='gone');assert.match(plan().reason,/还没有已插入/);
});
test('部分范围已完成时只续画图后余文，保持计费、进度以及原任务 ID，范围仍是整书组号',async()=>{
 const s=story('第一幕。\n第二幕。\n第三幕。'),opts={group:'paragraph',autoCharacters:false};
 const ctx={story:s,rules:[],call:async()=>response({prompt:'forest',negativePrompt:'',characterIds:[]}),save:async()=>{},generate:async args=>{
  const id=String(s.images.length+1);s.images.push({id,bookJobKey:args.bookJobKey,afterId:args.afterId,offset:args.offset});return {imageId:id,billing:{delta:3}};
 }};
 const previous=jobs.create(s,[],'draw',{...opts,from:2,to:2});
 assert.match(jobs.planAfterLastImage(s,[],opts,previous).reason,/还没有已插入/);
 await jobs.run(previous,ctx);
 const before=structuredClone(s.images),plan=jobs.planAfterLastImage(s,[],opts,previous);
 const job=jobs.startAfterLastImage(s,previous,opts,plan,plan.token);
 assert.equal(job.id,previous.id);assert.equal(job.cursor,1);assert.equal(job.units.length,2);
 assert.equal(job.from,2);assert.equal(job.available,3);assert.equal(job.to,3);
 await jobs.run(job,ctx);assert.equal(s.images.length,2);assert.deepEqual(s.images.slice(0,1),before);
 assert.equal(s.images[1].bookJobKey,previous.id+':1');assert.equal(jobs.billing(job).total,6);
 assert.equal(jobs.planAfterLastImage(s,[],opts,job).units.length,0);
 s.messages[0].text+='\n第四幕。';assert.equal(jobs.planExtension(s,[],job).units.length,1);
});
test('暂停任务用当前密度从图后接替，只继承完工账目，恢复与接替各自核对',async()=>{
 const s=story('林边。\n'+('春'.repeat(159)+'\n').repeat(6));
 const original=jobs.create(s,[],'draw',{group:'paragraph'});
 original.usage={input:88,output:20,reported:3};original.addedCharacters=1;
 original.autoLooks={fox:{outfit:'white coat'}};
 original.units[0]={...original.units[0],phase:'done',imageId:'first',billing:{delta:3}};original.cursor=1;
 s.images=[{id:'first',afterId:'m',offset:4,bookJobKey:original.id+':0'}];
 original.units[1].phase='prompt';original.units[1].prompt={prompt:'old, draft'};original.units[1].billing={delta:null};
 s.images.push({id:'received',pending:true,bookJobKey:original.id+':1'});
 const gallery=[{id:'received',bookJobKey:original.id+':1',billing:{delta:2}}];
 const opts={group:'passage',charsPerImage:500,drawing:{width:832},autoCharacters:false};
 const plan=()=>jobs.planAfterLastImage(s,[],opts,original);
 const before=structuredClone(original),first=plan();assert.equal(first.requiresTakeover,true);assert.equal(first.units.length,2);
 assert.throws(()=>jobs.startAfterLastImage(s,original,opts,first,first.token),/确认替换/);
 for(const phase of ['generating','uncertain']){
  original.units[1].phase=phase;
  assert.match(plan().reason,/先到后台任务处理/);
  assert.throws(()=>jobs.startAfterLastImage(s,original,opts,plan(),first.token,true,gallery),/尚未确认/);
 }
 original.units[1].phase='prompt';original.status='running';
 assert.match(jobs.planAfterLastImage(s,[],opts,original,true).reason,/正在配图/);
 assert.ok(plan().requiresTakeover,'只有遗留标记的旧运行任务可接替');
 original.status='failed';assert.throws(()=>jobs.startAfterLastImage(s,original,opts,plan(),first.token,true,gallery),/已变化/);
 original.status='paused';
 const job=jobs.startAfterLastImage(s,original,opts,plan(),first.token,true,gallery);
 assert.deepEqual(before,original);assert.notEqual(job.id,original.id);
 assert.deepEqual(job.usage,original.usage);assert.deepEqual(job.autoLooks,original.autoLooks);
 assert.equal(job.cursor,2);assert.equal(job.units.length,4);assert.equal(job.units[1].imageId,'received');
 assert.equal(job.units[2].prompt,undefined);assert.equal(job.charsPerImage,500);assert.equal(jobs.billing(job).total,5);
 const keys=[];
 await jobs.run(job,{story:s,rules:[],save:async()=>{},call:async()=>response({prompt:'forest',negativePrompt:'',characterIds:[]}),
  generate:async args=>{keys.push(args.bookJobKey);return {imageId:'new'+keys.length,billing:{delta:1}};}});
 assert.deepEqual(keys,[job.id+':2',job.id+':3']);assert.equal(jobs.billing(job).total,7);
});
test('追加到未满的旧分组及新消息只生成新范围，断点、图片与费用保留',async()=>{
 const s=story('甲'.repeat(61)),options={group:'passage',charsPerImage:100};
 let j=jobs.create(s,[],'draw',options),requests=0;
 const ctx={story:s,rules:[],save:async()=>{},call:async()=>response({prompt:'coast',negativePrompt:'',characterIds:[]}),
  generate:async args=>{
   requests++;
   const image={id:'image-'+requests,bookJobKey:args.bookJobKey,afterId:args.afterId,offset:args.offset};
   s.images.push(image);
   return {imageId:image.id,billing:{delta:2}};
  }};
 await jobs.run(j,ctx);
 const first=structuredClone(s.images[0]),firstUnit=JSON.parse(JSON.stringify(j.units[0])),originalId=j.id;
 s.title='另一个书名';
 assert.equal(jobs.planExtension(s,[],j).units.length,0);
 s.messages[0].text+='乙'.repeat(82);
 s.messages.push({id:'m2',name:'新章',text:'丙'.repeat(37)});
 const plan=jobs.planExtension(s,[],j);
 assert.deepEqual(plan.units.map(u=>u.pieces),[[{afterId:'m',start:61,end:143},{afterId:'m2',start:0,end:18}],[{afterId:'m2',start:18,end:37}]]);
 assert.equal(j.cursor,1);assert.equal(j.units.length,1);
 jobs.extend(s,[],j,plan.token);
 assert.equal(j.id,originalId);assert.equal(j.cursor,1);assert.equal(j.status,'paused');
 await jobs.run(j,{...ctx,paused:()=>j.cursor===2});
 assert.equal(j.status,'paused');
 j=JSON.parse(JSON.stringify(j));await jobs.run(j,ctx);
 assert.equal(requests,3);assert.deepEqual(s.images[0],first);assert.deepEqual(j.units[0],firstUnit);
 assert.deepEqual(s.images.map(i=>i.bookJobKey),[0,1,2].map(n=>originalId+':'+n));
 assert.deepEqual(jobs.billing(j),{known:3,unknown:0,total:6});
 assert.throws(()=>jobs.extend(s,[],j,plan.token),/没有新增/);
 s.messages[1].text+='第四段';const next=jobs.planExtension(s,[],j);
 assert.deepEqual(next.units[0].pieces,[{afterId:'m2',start:37,end:40}]);
});
test('续配应核对旧文本与预估版本，忽略已屏蔽的新内容',()=>{
 const s=story('旧段\n<hide>'),j=jobs.create(s,[],'draw');
 j.status='completed';j.cursor=j.units.length;
 const rules=[{start:'<hide>',end:'</hide>',enabled:true,includeBounds:true}];
 s.messages[0].text+='新增隐文</hide>';
 assert.match(jobs.planExtension(s,rules,j).reason,/屏蔽/);
 s.messages[0].text+='新章';
 const plan=jobs.planExtension(s,rules,j);
 assert.equal(plan.units.length,1);const piece=plan.units[0].pieces[0];assert.equal(s.messages[0].text.slice(piece.start,piece.end),'新章');
 s.messages[0].text+='又一章';const before=structuredClone(j);
 assert.throws(()=>jobs.extend(s,rules,j,plan.token),/已变化/);assert.deepEqual(j,before);
 s.messages[0].text=s.messages[0].text.replace('旧段','改段');
 assert.match(jobs.planExtension(s,rules,j).reason,/此前的正文/);assert.deepEqual(j,before);
});
test('旧版任务按原摘要验证分段末尾，支持 TXT 末尾追加、CRLF 和新增消息',()=>{
 for(const appendMessage of [false,true]){
  const s=story('第一段\r\n旧章。'),j=jobs.create(s,[],'draw');
  delete j.coverage;j.status='completed';j.cursor=j.units.length;
  if(appendMessage)s.messages.push({id:'m2',text:'新章'});else s.messages[0].text+='新章';
  const plan=jobs.planExtension(s,[],j);
  assert.deepEqual(plan.units[0].pieces,[appendMessage?{afterId:'m2',start:0,end:2}:{afterId:'m',start:7,end:9}]);
  jobs.extend(s,[],j,plan.token);assert.ok(j.coverage?.textHash);
 }
 const s=story('旧章'),j=jobs.create(s,[],'draw');delete j.coverage;j.status='completed';j.cursor=j.units.length;
 s.messages[0].text='改章\n新章';
 assert.equal(jobs.planExtension(s,[],j).units.length,0);
 assert.match(jobs.planExtension(s,[],j).reason,/无法核实/);
});
test('旧版局部范围、尾部屏蔽文字与整条隐藏消息可安全识别旧书尾',()=>{
 const rules=[{start:'<hide>',end:'</hide>',enabled:true,includeBounds:true}];
 for(const appendedInSameMessage of [false,true]){
  const s=story('第一段\r\n第二段\r\n<hide>原来的尾注</hide>');
  if(!appendedInSameMessage)s.messages.push({id:'hidden',text:'<hide>附加尾注</hide>'});
  const j=jobs.create(s,rules,'draw',appendedInSameMessage?{}:{from:1,to:1});
  delete j.coverage;j.status='completed';j.cursor=j.units.length;
  const upgraded=jobs.withCoverage(s,rules,j);
  assert.ok(upgraded.coverage);assert.equal(j.coverage,undefined);
  if(appendedInSameMessage)s.messages[0].text+='新增章节';else s.messages.push({id:'new',text:'新增章节'});
  const legacy=jobs.planExtension(s,rules,j),migrated=jobs.planExtension(s,rules,upgraded);
  assert.equal(legacy.verified,true);assert.deepEqual(legacy.units,migrated.units);
  const piece=legacy.units[0].pieces[0];
  const message=s.messages.find(m=>m.id===piece.afterId);
  assert.equal(model.normalize(message.text).slice(piece.start,piece.end),'新增章节');
  assert.equal(jobs.withCoverage(s,rules,j),j,'edited input cannot upgrade the old checkpoint');
 }
});
test('任务暂停后追加只完成原来剩余单元，后续上下文与新的续配范围各自独立',async()=>{
 for(const newMessage of [true,false]){
  const s=story('甲'.repeat(100)+'乙'.repeat(90)),j=jobs.create(s,[],'draw',{group:'passage',charsPerImage:100});
  const inputs=[],positions=[];
  const ctx={story:s,rules:[],save:async()=>{},call:async body=>{
   inputs.push(body.messages.at(-1).content);
   return response({prompt:'coast',negativePrompt:'',characterIds:[]});
  },generate:async args=>{positions.push([args.afterId,args.offset]);return {imageId:String(positions.length)};}};
  await jobs.run(j,{...ctx,paused:()=>j.cursor===1});assert.equal(j.status,'paused');
  if(newMessage)s.messages.push({id:'new',text:'新增章节'});else s.messages[0].text+='\n新增章节';
  await jobs.run(j,ctx);
  assert.equal(j.cursor,2);assert.equal(j.status,'completed');
  assert.deepEqual(positions,[['m',100],['m',190]]);
  assert.ok(inputs.every(text=>!text.includes('新增章节')));
  assert.equal(jobs.planExtension(s,[],j).units.length,1);
 }
 const rules=[{start:'<hide>',end:'</hide>',enabled:true,includeBounds:true}];
 const s=story('原章节\n<hide>未结束'),j=jobs.create(s,rules,'draw');s.messages[0].text+='</hide>新增章节';
 await assert.rejects(jobs.run(j,{story:s,rules,save:async()=>{}}),/已变化/);
});
test('JSON 中引用的 think 原文不会被当成模型推理剥离',()=>{const {cleanMessage}=require('../desktop/model-stream.cjs');const content=JSON.stringify({remove:[{piece:0,text:'<think>分析</think>',reason:'reasoning'}]});assert.equal(cleanMessage({content}).content,content);assert.equal(cleanMessage({content:'<think>模型自身推理</think>'+content}).content,content);});
test('百万字全文分批无十批限制，合并短段落及 Unicode 边界',()=>{
 const s=story('故事文字。\n'.repeat(170000)),clean=jobs.create(s,[],'clean');assert.ok(clean.units.length>100);assert.ok(clean.units.every(u=>u.pieces.reduce((n,p)=>n+p.end-p.start,0)<=6000));
 const small=story('第一段。\n第二段。\n');assert.equal(jobs.create(small,[],'draw').units.length,2);assert.equal(jobs.create(small,[],'draw',{group:'passage'}).units.length,1);
 const emoji=story('字'.repeat(5999)+'😀结尾');const j=jobs.create(emoji,[],'clean');assert.equal(j.units.map(u=>u.pieces.map(p=>emoji.messages[0].text.slice(p.start,p.end)).join('')).join(''),emoji.messages[0].text);
});
test('优化只添加精确屏蔽，阅读/素材/导出一致，原文和图片位置保留',async()=>{
 const s=story('开场。<think>规划下一句</think>故事继续。');s.images=[{id:'image',afterId:'m',offset:s.messages[0].text.length}];const original=s.messages[0].text,j=jobs.create(s,[],'clean');
 await jobs.run(j,{story:s,rules:[],save:async()=>{},call:async()=>response({remove:[{piece:0,text:'<think>规划下一句</think>',reason:'reasoning'}]})});
 assert.equal(s.messages[0].text,original);assert.equal(s.images[0].offset,original.length);assert.equal(model.analyzeMessages(s.messages,[]).messages[0].text,'开场。故事继续。');assert.ok(!core.exportHtml(s,[]).includes('规划下一句'));assert.equal(j.cursor,1);assert.equal(j.usage.output,20);
 const d=jobs.create(s,[],'draw');assert.equal(d.units.length,1);assert.ok(!d.units[0].pieces.map(p=>original.slice(p.start,p.end)).join('').includes('think'));
});
test('歧义摘录和截断响应保留原文并进入待检查，不阻断整书',async()=>{
 const s=story('正文。正文。');const j=jobs.create(s,[],'clean');await jobs.run(j,{story:s,rules:[],save:async()=>{},call:async()=>response({remove:[{piece:0,text:'正文',reason:'artifact'}]})});assert.equal(s.messages[0].aiExcluded,undefined);assert.equal(j.cursor,1);assert.equal(j.status,'completed');assert.equal(jobs.summary(j).reviewItems,1);
 const j2=jobs.create(s,[],'clean');await jobs.run(j2,{story:s,rules:[],save:async()=>{},call:async()=>({...response({remove:[]}),choices:[{message:{content:'{"remove":[]}'},finish_reason:'length'}]})});assert.equal(jobs.summary(j2).reviewItems,1);assert.equal(s.messages[0].aiExcluded,undefined);
});
test('行号和相邻原文定位重复字符，拒绝错误行号及近似改写，统一换行',()=>{
 const s=story('符号***正文\n标记***结尾\n<think>\n思考\n</think>\n'),u=jobs.create(s,[],'clean').units[0];
 const result=jobs.removals(s,u,{remove:[{piece:0,fromLine:2,toLine:2,text:'***',reason:'artifact'},{piece:0,text:'***',before:'符号',after:'正文',reason:'artifact'},{piece:0,fromLine:3,toLine:5,text:'<think>\r\n思考\r\n</think>\r\n',reason:'reasoning'},{piece:0,fromLine:100,toLine:100,text:'***',reason:'artifact'},{piece:0,text:'符号**正文',reason:'artifact'}]});
 assert.equal(result.spans.length,3);assert.equal(result.issues.length,2);assert.equal(result.spans[0].from,s.messages[0].text.lastIndexOf('***'));assert.equal(result.spans[1].from,s.messages[0].text.indexOf('***'));assert.ok(result.spans.every(p=>p.to<=s.messages[0].text.length));
});
test('混合返回只屏蔽可靠摘录并继续，旧失败任务不重跑前两批，待检查可单独重试',async()=>{
 const s=story('甲。甲。元分析'),j=jobs.create(s,[],'clean');j.units=[...j.units,...structuredClone(j.units),...structuredClone(j.units),...structuredClone(j.units)];j.cursor=2;j.status='failed';let calls=0;
 await jobs.run(j,{story:s,rules:[],save:async()=>{},call:async()=>{calls++;return response({remove:calls===1?[{piece:0,text:'甲',reason:'artifact'},{piece:0,text:'元分析',reason:'reasoning'}]:[]});}});
 assert.equal(calls,2);assert.equal(j.cursor,4);assert.equal(j.status,'completed');assert.equal(jobs.summary(j).reviewBatches,1);assert.equal(s.messages[0].aiExcluded.length,1);assert.equal(jobs.reviewDetails(j,s).items[0].batch,3);
 const resumed=JSON.parse(JSON.stringify(j));jobs.retryReview(resumed);await jobs.run(resumed,{story:s,rules:[],save:async()=>{},call:async()=>{calls++;return response({remove:[{piece:0,text:'甲',before:'甲。',reason:'artifact'},{piece:0,text:'元分析',reason:'reasoning'}]});}});
 assert.equal(calls,3);assert.equal(resumed.cursor,4);assert.equal(jobs.summary(resumed).reviewItems,0);assert.equal(s.messages[0].aiExcluded.length,2);assert.equal(resumed.hiddenChars,4);
});
test('已保存的优化回复可直接校验，不重复请求；网络错误仍暂停',async()=>{
 const s=story('正文。'),j=jobs.create(s,[],'clean');j.units[0].cleanResult=response({remove:[]});await jobs.run(j,{story:s,rules:[],save:async()=>{},call:async()=>{throw Error('不应再请求')}});assert.equal(j.status,'completed');
 const failed=jobs.create(s,[],'clean');await assert.rejects(jobs.run(failed,{story:s,rules:[],save:async()=>{},call:async()=>{throw Error('HTTP 401')}}),/HTTP 401/);assert.equal(failed.cursor,0);assert.equal(failed.status,'failed');
});
test('提示词保存后暂停，序列化重启继续不重复请求提示词',async()=>{
 const s=story('春日。\n秋日。');let j=jobs.create(s,[],'draw'),paused=false,calls=0,images=0;
 const ctx={story:s,rules:[],save:async()=>{},call:async()=>{calls++;return response({prompt:'garden',negativePrompt:'blurry',characterIds:[]})},generate:async args=>{images++;s.images.push({id:String(images),bookJobKey:args.bookJobKey});return {imageId:String(images)}},paused:()=>paused,notify:()=>{if(j.units[j.cursor]?.phase==='prompt')paused=true;}};
 await jobs.run(j,ctx);assert.equal(calls,1);assert.equal(images,0);assert.equal(j.cursor,0);
 j=JSON.parse(JSON.stringify(j));paused=false;ctx.notify=()=>{};await jobs.run(j,ctx);assert.equal(calls,2);assert.equal(images,2);assert.equal(j.status,'completed');
 await jobs.run(j,ctx);assert.equal(images,2);
});
test('图片接收后、游标保存前崩溃可去重；未收到图片不自动重试',async()=>{
 const s=story('花园。'),j=jobs.create(s,[],'draw');let generated=0;const ctx={story:s,rules:[],save:async()=>{},call:async()=>response({prompt:'garden',negativePrompt:'',characterIds:[]}),generate:async()=>{generated++;throw Error('连接中断')}};
 await assert.rejects(jobs.run(j,ctx),/连接中断/);
 const events=[];
 await assert.rejects(jobs.run(j,{...ctx,notify:status=>events.push(status)}),/可能已扣费/);
 assert.equal(generated,1);assert.deepEqual(events,[]);assert.equal(j.error,'连接中断');
 s.images.push({id:'received',bookJobKey:j.id+':0'});await jobs.run(j,ctx);assert.equal(j.status,'completed');assert.equal(generated,1);
 const j2=jobs.create(s,[],'draw');j2.units[0].phase='uncertain';jobs.resolve(j2,'skip',0);
 assert.equal(j2.status,'completed');assert.equal(jobs.summary(j2).skipped,1);
 await jobs.run(j2,ctx);assert.equal(generated,1);
 const saved=jobs.create(s,[],'draw');saved.units[0].phase='generating';
 s.images.push({id:'already-saved',bookJobKey:saved.id+':0',billing:{delta:5}});
 jobs.resolve(saved,'retry',0,s);
 assert.equal(saved.status,'completed');assert.equal(saved.units[0].imageId,'already-saved');assert.equal(saved.units[0].billing.delta,5);
});
test('旧窗口的核对操作不能跳过后面一组',()=>{
 const s=story('第一段。\n\n第二段。'),j=jobs.create(s,[],'draw',{group:'paragraph'});
 j.units[0].phase='uncertain';
 jobs.resolve(j,'skip',0);
 assert.equal(j.cursor,1);assert.equal(j.status,'paused');
 j.units[1].phase='uncertain';
 assert.throws(()=>jobs.resolve(j,'skip',0),/其他组/);
 assert.equal(j.units[1].phase,'uncertain');assert.equal(j.cursor,1);
});
test('服务明确拒绝配图时保留提示词，手动重试只重新提交当前图片',async()=>{
 const s=story('花园。'),j=jobs.create(s,[],'draw');
 let prompts=0,images=0;
 const ctx={story:s,rules:[],save:async()=>{},call:async()=>{prompts++;return response({prompt:'garden',negativePrompt:'',characterIds:[]});},
  generate:async()=>{if(++images===1)throw Object.assign(Error('NovelAI HTTP 429'),{status:429});return {imageId:'ok'};}};
 await assert.rejects(jobs.run(j,ctx),/HTTP 429/);
 assert.equal(j.status,'failed');assert.equal(j.units[0].phase,'prompt');assert.equal(images,1);
 await jobs.run(j,ctx);
 assert.equal(j.status,'completed');assert.equal(prompts,1);assert.equal(images,2);
});
test('正文或规则变化拒绝用旧位置继续；任务不保存密钥',async()=>{
 const s=story('故事。'),j=jobs.create(s,[],'draw');s.messages[0].text='改写故事。';await assert.rejects(jobs.run(j,{story:s,rules:[],save:async()=>{}}),/已变化/);
 const clean=jobs.create(s,[],'clean');s.messages[0].aiExcluded=[{from:0,to:1}];assert.equal(clean.fingerprint,jobs.fingerprint(s,[],'clean'));
});

function outputLimit(){
 const {assertAnswer}=require('../desktop/model-stream.cjs');
 return assertAnswer({choices:[{finish_reason:'length',message:{reasoning_content:'只返回思考'}}],usage:{completion_tokens:128}});
}

test('优化触顶后缩小当前批次，暂停续跑保留已检查的小批与原始坐标',async()=>{
 const hidden='<think>写作规划</think>';
 const first='甲'.repeat(800)+hidden+'\n',second='乙'.repeat(first.length);
 const s=story(first+second);let job=jobs.create(s,[],'clean'),pause=false,calls=0;
 const ctx={story:s,rules:[],save:async()=>{},paused:()=>pause,call:async(body)=>{
  calls++;
  const pieces=JSON.parse(body.messages.at(-1).content);
  if(calls===1)return outputLimit();
  if(calls===2){assert.equal(pieces[0].lines.map(l=>l.text).join('\n'),first);pause=true;return response({remove:[{piece:0,text:hidden,reason:'reasoning'}]});}
  assert.equal(pieces[0].lines[0].text,second);
  return outputLimit();
 }};
 await jobs.run(job,ctx);
 assert.equal(job.status,'paused');assert.equal(calls,2);assert.equal(s.messages[0].aiExcluded,undefined);
 job=JSON.parse(JSON.stringify(job));pause=false;
 await jobs.run(job,ctx);
 assert.equal(job.status,'completed');assert.equal(calls,3);
 assert.deepEqual(s.messages[0].aiExcluded.map(x=>[x.from,x.to]),[[800,800+hidden.length]]);
 assert.match(jobs.reviewDetails(job,s).items[0].source,/^乙/);
 assert.equal(job.usage.output,276);
});

test('配图提示词触顶仅重试当前文字步骤，结果完整才出图',async()=>{
 const s=story('春日庭院。');let calls=0,images=0;
 const ctx={story:s,rules:[],save:async()=>{},call:async(body,title)=>{
  if(++calls===1)return outputLimit();
  assert.match(title,/精简重试/);assert.equal(body.messages.at(-1).content,'春日庭院。');
  return response({prompt:'garden',negativePrompt:'',characterIds:[]});
 },generate:async()=>{images++;return {imageId:'result'};}};
 await jobs.run(jobs.create(s,[],'draw'),ctx);assert.equal(calls,2);assert.equal(images,1);
 const failed=jobs.create(s,[],'draw');calls=0;ctx.call=async()=>{calls++;return outputLimit();};
 await assert.rejects(jobs.run(failed,ctx),/输出上限/);assert.equal(calls,2);assert.equal(images,1);assert.equal(failed.cursor,0);
});

test('续跑使用最新可见文字，跳过全隐藏段并丢弃过时的提示词',async()=>{
 const s=story('第一段。\n秘密庭院。\n全段隐藏。'),j=jobs.create(s,[],'draw');
 j.cursor=1;j.followReadingEdits=true;
 j.units[1].prompt={prompt:'旧提示词',negativePrompt:'',characterIds:[]};
 s.messages[0].manualExcluded=[{from:5,to:7},{from:11,to:s.messages[0].text.length}];
 j.fingerprint=jobs.fingerprint(s,[],'draw');
 let requests=0,images=0;
 await jobs.run(j,{story:s,rules:[],save:async()=>{},call:async body=>{
  requests++;assert.equal(body.messages.at(-1).content,'庭院。\n');return response({prompt:'garden',negativePrompt:'',characterIds:[]});
 },generate:async args=>{images++;assert.equal(args.offset,11);return {imageId:'new'};}});
 assert.equal(j.status,'completed');assert.equal(requests,1);assert.equal(images,1);assert.equal(j.units[2].phase,'skipped');
});
