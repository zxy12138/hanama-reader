const {test}=require('node:test'),assert=require('node:assert/strict');
const search=require('../desktop/character-search.cjs'),identity=require('../desktop/character-identity.cjs');
const known={status:'candidate',name:'Xin Hua',work:'VOCALOID',tags:'xin hua, vocaloid',evidence:''};
const page={title:'心華',extract:'心华是 VOCALOID 虚拟歌姬。',fullurl:'https://zh.wikipedia.org/wiki/心华'};
const response=data=>({ok:true,text:async()=>JSON.stringify(data)});
test('公开搜索只发送名字，精确姓名作品匹配才确认；缓存可刷新',async()=>{
 let calls=0;const api=search.create(async url=>{calls++;const u=new URL(url);assert.equal(u.searchParams.get('gsrsearch'),'心华');assert.equal(u.pathname,'/w/api.php');return response(u.hostname.startsWith('zh.')?{query:{pages:{1:page}}}:{batchcomplete:''});});
 const result=await api.resolve('心华',known);assert.equal(result.status,'confirmed');assert.equal(result.reviewRequired,false);assert.equal(result.lookup.results.length,1);
 await api.search('心华');assert.equal(calls,2);await api.search('心华',{refresh:true});assert.equal(calls,4);
});
test('无结果、同名歧义、网络失败不能擅自认定原创或确认身份',async()=>{
 const none=await search.create(async()=>response({batchcomplete:''})).resolve('心华',known);assert.equal(none.lookup.status,'not-found');assert.equal(none.status,'candidate');assert.equal(none.reviewRequired,true);
 const failed=await search.create(async()=>{throw Error('offline');}).resolve('心华',known);assert.equal(failed.lookup.status,'unavailable');assert.equal(failed.reviewRequired,true);
 const ambiguous=await search.create(async url=>response({query:{pages:{1:{...page,fullurl:new URL(url).origin+'/wiki/心华'}}}})).resolve('心华',known);assert.equal(ambiguous.status,'candidate');
 const wrong=await search.create(async()=>response({query:{pages:{1:{...page,extract:'同名的一位运动员'}}}})).resolve('心华',known);assert.equal(wrong.reviewRequired,true);
});
test('取消立即结束，失败不缓存；拒绝非白名单来源和模型伪造联网证明',async()=>{
 const abort=new AbortController();abort.abort();await assert.rejects(search.create(async()=>{throw Error('must not call');}).search('心华',{signal:abort.signal}),{name:'AbortError'});
 let calls=0;const api=search.create(async()=>{calls++;throw Error('offline');});await api.search('心华');await api.search('心华');assert.equal(calls,4);
 const credentials=new URL('https://zh.wikipedia.org/wiki/x');credentials.username='test';credentials.password='test';assert.equal(search.allowed(credentials.href),false);
 for(const url of ['http://zh.wikipedia.org/wiki/x','https://zh.wikipedia.org.evil.test/wiki/x','https://en.wikipedia.org:444/wiki/x','file:///tmp/test'])assert.equal(search.allowed(url),false);
 const forged={...known,status:'confirmed',lookup:{status:'found',results:[{title:'x',url:'https://en.wikipedia.org/wiki/x'}]},reviewRequired:false};const grounded=identity.grounded(forged,'小林走来','小林');assert.equal(grounded.lookup,undefined);assert.equal(grounded.status,'candidate');
});
test('待确认角色先存档并阻止绘图，用户确认后从原段继续不重复扫描',async()=>{
 const jobs=require('../desktop/book-jobs.cjs'),chars=require('../desktop/characters.cjs');const story={id:'s',messages:[{id:'m',text:'小林走来。'}],images:[]};let scans=0,images=0,prompts=0;
 let job=jobs.create(story,[],'draw');job.autoCharacters=true;
 const ctx={story,rules:[],save:async()=>{},catalog:()=>chars.catalog(story),sceneIds:p=>chars.sceneIds(story,p),call:async(body,title,contract)=>{let data;if(title.startsWith('自动建立角色')){scans++;data=contract.validate({characters:[{name:'小林',prompt:'person',evidence:'小林走来。'}]});data.characters[0].identity=await search.create(async()=>response({batchcomplete:''})).resolve('小林',data.characters[0].identity);}else{prompts++;data={prompt:'garden',negativePrompt:'',needsCharacters:false,characterIds:[]};}return {choices:[{message:{content:JSON.stringify(data)}}]};},generate:async()=>{images++;return {imageId:'image'};}};
 await jobs.run(job,ctx);assert.equal(job.status,'paused');assert.equal(scans,1);assert.equal(images,0);assert.equal(prompts,0);assert.equal(job.cursor,0);assert.equal(story.characters[0].identity.reviewRequired,true);
 story.characters[0]=chars.profile({...story.characters[0],identity:{...story.characters[0].identity,status:'original',reviewRequired:false}},story.characters[0]);job=JSON.parse(JSON.stringify(job));await jobs.run(job,ctx);assert.equal(job.status,'completed');assert.equal(scans,1);assert.equal(images,1);
});
