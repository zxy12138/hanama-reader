const {app,net}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../.reader-test/review-ui-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
const variant=process.argv.find(x=>x.startsWith('--policy='))?.slice(9);
const retryText=process.argv.includes('--retry-text');
const roleName=retryText||variant==='mixed-original'?'林小舟':'心华';
const excerpt=roleName==='心华'?'心华是一位虚拟歌姬，站在庭院中。':'林小舟站在庭院中。';
fs.writeFileSync(path.join(dir,'story.json'),JSON.stringify({story:{id:'book',title:'新角色确认测试',messages:[{id:'m',text:excerpt}],images:[]},rules:[],imageDirectory:path.join(dir,'images')}));
let scans=0,scenes=0,images=0,web=0,lastPayload;
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
net.fetch=async(url,options={})=>{
 if(url.includes('.wikipedia.org/w/api.php')){web++;return new Response(JSON.stringify(url.includes('zh.wikipedia')?{query:{pages:{1:{title:'心華',extract:'心华是 VOCALOID 虚拟歌姬。',fullurl:'https://zh.wikipedia.org/wiki/心華'}}}}:{batchcomplete:''}));}
 if(url.endsWith('/chat/completions')){const body=JSON.parse(options.body);let data;if(body.messages[0].content.includes('小说角色档案整理员')){scans++;data={characters:[{name:roleName,identity:retryText&&scans<3?'普通女孩':{status:'original'},prompt:'1girl',evidence:excerpt}]};}else{scenes++;if(retryText&&scenes===1)return new Response(null,{status:503});const text=fs.readFileSync(path.join(dir,'story.json'),'utf8'),id=JSON.parse(text).story.characters[0].id;data={prompt:'1girl, garden',negativePrompt:'',needsCharacters:true,characterIds:[id],characterPresence:{[id]:'physical'}};}return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(data)},finish_reason:'stop'}]}));}
 if(url.endsWith('/user/data'))return new Response(JSON.stringify({tier:2,anlas:1000}));
 if(url.endsWith('/ai/generate-image')){images++;lastPayload=JSON.parse(options.body);return new Response(Buffer.from(png,'base64'));}
 throw Error('Unexpected request '+url);
};
app.on('browser-window-created',(_,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),invoke=(a,p={})=>js(`hanama.invoke(${JSON.stringify(a)},${JSON.stringify(p)})`),until=async f=>{for(let i=0;i<200;i++){if(await f())return;if(i%30===0)await w.webContents.capturePage({x:0,y:0,width:1,height:1},{stayHidden:true,stayAwake:true}).catch(()=>{});await new Promise(r=>setTimeout(r,20));}throw Error('timeout');};
 try{
 await until(()=>js('document.getElementById("startupScreen").hidden&&!!document.getElementById("characterReviewDialog")'));
 await invoke('settings.save',{baseUrl:'https://test.invalid/v1',apiKey:'fake',model:'fake',drawing:{apiKey:'fake'}});
 await invoke('tags.configure',{enabled:false});
 if(variant){
   const mode=variant==='original'?'original':'mixed';
   await js("document.getElementById('bookJobsNav').click()");
   await until(()=>js('document.getElementById("bookCharacterReview").getBoundingClientRect().width>0'));
   const choose=value=>js(`(()=>{const field=document.getElementById('bookCharacterReview');field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('change'));})()`);
   await choose(mode);
   await js("document.getElementById('runDrawJob').click()");
   if(variant==='mixed-known'){
     await until(()=>js('document.getElementById("characterReviewDialog").open'));
     assert.equal(web,2);assert.equal(images,0);
     await js("document.getElementById('deferCharacterReview').click()");
     await choose('original');
     await until(()=>js('document.getElementById("runDrawJob").textContent==="从上次位置继续" && !document.getElementById("runDrawJob").disabled && document.getElementById("bookJobMessage").textContent.includes("角色指认方式已保存")'));
     await js("document.getElementById('runDrawJob').click()");
   }
   await until(async()=>{const s=await invoke('state');return !s.busy&&s.story.bookJobs?.draw?.status==='completed';});
   assert.equal(web,variant==='mixed-known'?2:0);assert.equal(images,1);assert.equal(scans,retryText?3:1);
   if(retryText){assert.equal(scenes,2);const rows=await invoke('console.list');assert.equal(rows.filter(e=>e.title.includes('自动重试')&&e.status==='已纠正').length,2);}
   assert.doesNotMatch(JSON.stringify(lastPayload),/xin hua, vocaloid/);
   assert.equal(await js('document.getElementById("characterReviewDialog").open'),false);
   assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'story.json'))).story.bookJobs.draw.characterReviewMode,variant==='mixed-known'?'original':mode);
   console.log('PASS: '+variant+' search, review, persistence and drawing');app.exit(0);return;
 }
 await invoke('bookJob.run',{storyId:'book',kind:'draw',autoCharacters:true});await until(()=>js('document.getElementById("characterReviewDialog").open'));
 await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await new Promise(r=>setTimeout(r,180));await fs.promises.writeFile(path.join(dir,'confirmation.png'),(await w.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());let state=await invoke('state');assert.equal(scans,1);assert.equal(web,2);assert.equal(scenes,0);assert.equal(images,0);assert.equal(state.story.bookJobs.draw.status,'paused');assert.equal(state.story.characters[0].identity.status,'confirmed');
 await js('document.getElementById("deferCharacterReview").click()');await new Promise(r=>setTimeout(r,80));assert.equal(images,0);assert.equal(await js('document.getElementById("characterReviewDialog").open'),false);
 await js('document.getElementById("runDrawJob").click()');await until(()=>js('document.getElementById("characterReviewDialog").open'));assert.equal(scans,1);assert.equal(images,0);await js('document.getElementById("deferCharacterReview").click()');
 await new Promise(r=>{w.webContents.once('did-finish-load',r);w.webContents.reload();});await until(()=>js('!!document.getElementById("characterReviewDialog")&&document.getElementById("characterReviewDialog").open'));
 await js('document.getElementById("reviewCharacterMode").value="original";document.getElementById("confirmReviewCharacter").click()');await until(()=>js('document.getElementById("reviewCharacterStatus").textContent.includes("不能确定")'));assert.equal(images,0);
 await js('document.getElementById("reviewCharacterMode").value="confirmed";document.getElementById("reviewCharacterMode").dispatchEvent(new Event("input"))');assert.match(await js('document.getElementById("reviewCharacterEffective").textContent'),/xin hua, vocaloid/);
 await js('document.getElementById("confirmReviewCharacter").click()');await until(async()=>{state=await invoke('state');return state.story.bookJobs.draw.status==='completed'&&!state.busy;});assert.equal(images,1);assert.equal(scans,1);assert.equal(scenes,1);assert.equal(state.story.characters[0].autoCreated,false);assert.ok(state.story.characters[0].reviewedAt);assert.match(JSON.stringify(lastPayload),/xin hua, vocaloid/);assert.match(state.story.images[0].characterSnapshots[0].prompt,/xin hua, vocaloid/);assert.equal(await js('document.getElementById("characterReviewDialog").open'),false);
 console.log('PASS: search found still prompts; no image before confirmation; close pauses; reload restores; generic original rejected; confirm resumes once; identity tags reach actual NovelAI payload. Mock services only.');app.exit(0);
 }catch(e){console.error(e);console.error(await js('document.getElementById("reviewCharacterStatus")?.textContent'));app.exit(1);}
 });});setTimeout(()=>app.exit(1),30000).unref();require('../desktop/main.cjs');

