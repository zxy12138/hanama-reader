const {app,net,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../.reader-test/concurrent-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
fs.writeFileSync(path.join(dir,'story.json'),JSON.stringify({story:{id:'a',title:'后台书',messages:[{id:'m',text:'第一段。\n第二段。'}],images:[]},rules:[]}));
const imported=path.join(dir,'新书.txt');fs.writeFileSync(imported,'这是新书的正文。');
let releasePicker;
dialog.showOpenDialog=async()=>{
 await new Promise(resolve=>{releasePicker=resolve;});
 return {canceled:false,filePaths:[imported]};
};
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';let release,requests=0;
let holdConnectionTest=false,releaseConnectionTest;
net.fetch=async(url)=>{
 if(url.endsWith('/chat/completions')){
   if(holdConnectionTest){
     await new Promise(resolve=>{releaseConnectionTest=resolve;});
     return new Response(JSON.stringify({choices:[{message:{content:'OK'},finish_reason:'stop'}]}));
   }
   return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({prompt:'garden, no humans',negativePrompt:'',needsCharacters:false,characterIds:[]})},finish_reason:'stop'}]}));
 }
 if(url.endsWith('/user/data'))return new Response(JSON.stringify({tier:2,anlas:1000}));
 if(url.endsWith('/ai/generate-image')){requests++;await new Promise(r=>release=r);return new Response(Buffer.from(png,'base64'));}
 throw Error('unexpected request');
};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),invoke=(a,p={})=>js(`hanama.invoke(${JSON.stringify(a)},${JSON.stringify(p)})`),until=async f=>{for(let i=0;i<200;i++){if(await f())return;await sleep(25);}throw Error('timeout');};
 try{
 await until(()=>js('!!document.getElementById("bookJobsNav")'));
 const configured=await invoke('settings.save',{baseUrl:'https://test.invalid/v1',apiKey:'fake',model:'fake',drawing:{apiKey:'fake'}});
 assert.equal(configured.busy,false,'保存设置结束后返回空闲状态');
 const running=invoke('bookJob.run',{storyId:'a',kind:'draw',autoCharacters:false});await until(()=>requests===1);
 assert.equal(await js('document.getElementById("promptText").disabled'),false,'后台配图时可以编辑下一张的提示词');
 assert.equal(await js('document.getElementById("createIllustration").disabled'),true,'后台配图时不会重复提交付费请求');
 await invoke('drawing.draft',{storyId:'a',afterId:'m',offset:2,prompt:'ocean',negativePrompt:'',characterIds:[]});
 const picking=invoke('import.prepare');await until(()=>!!releasePicker);
 const rename=invoke('story.rename',{storyId:'a',title:'正在配图的书'});
 const bookmark=invoke('bookmark.add',{storyId:'a',start:{messageId:'m',offset:0},end:{messageId:'m',offset:2}});
 assert.equal((await invoke('story.files',{id:'a'})).messageCount,1,'只读操作能独立返回');
 await assert.rejects(invoke('bookJob.run',{storyId:'a',kind:'draw'}),/一键配图仍在运行/);
 assert.equal(requests,1,'拒绝的第二个绘图请求不会再提交');
 releasePicker();const draft=await picking;
 await Promise.all([rename,bookmark]);
 const saved=await invoke('state');assert.equal(saved.story.title,'正在配图的书');assert.equal(saved.story.bookmarks.length,1);
 await assert.rejects(invoke('import.commit',{token:draft.token,order:[0],mode:'append',storyId:'a'}),/暂停任务后再追加章节/);
 await invoke('import.review',{token:draft.token,order:[0],mode:'new',title:'新书'});
 const result=await invoke('import.commit',{token:draft.token,order:[0],mode:'new',title:'新书'}),newId=result.state.story.id;
 assert.notEqual(newId,'a');assert.equal(result.state.busy,true);assert.equal(result.state.activeBookJob.storyId,'a');
 await invoke('drawing.draft',{storyId:'a',afterId:'m',offset:2,prompt:'sunset',negativePrompt:'',characterIds:[]});
 assert.equal((await invoke('state')).story.drawingDraft,undefined,'离开旧书后才提交的草稿没有写入当前书');
 await js('document.getElementById("bookJobsNav").click()');await until(()=>js('!document.getElementById("returnBackgroundBook").hidden'));assert.equal(await js('document.getElementById("pauseBookJobs").disabled'),false);await js('document.getElementById("closeBookJobs").click()');
 await Promise.all([
   invoke('bookmark.add',{storyId:newId,start:{messageId:'0',offset:0},end:{messageId:'0',offset:2}}),
   invoke('rules.toggle',{storyId:newId,enabled:false})
 ]);
 release();await until(()=>requests===2);
 let s=await invoke('state');assert.equal(s.story.id,newId);assert.equal(s.story.images.length,0);assert.equal(s.gallery.length,1);
 await invoke('story.switch',{id:'a'});s=await invoke('state');assert.equal(s.story.images.length,1);assert.equal(s.story.bookJobs.draw.cursor,1);assert.equal(s.story.drawingDraft.prompt,'sunset');
 await invoke('story.switch',{id:newId});await invoke('selection.hide',{storyId:newId,start:{messageId:'0',offset:0},end:{messageId:'0',offset:2}});await invoke('bookJob.pause');release();assert.equal((await running).busy,false,'任务完成后 IPC 也返回空闲状态');
 s=await invoke('state');assert.equal(s.story.id,newId);assert.equal(s.busy,false);assert.equal(s.story.images.length,0);
 const disk=JSON.parse(fs.readFileSync(path.join(dir,'story.json')));assert.equal(disk.story.id,newId);assert.equal(disk.archives.a.story.images.length,2);assert.equal(disk.archives.a.story.bookJobs.draw.cursor,2);assert.equal(disk.story.bookmarks.length,1);
 await invoke('story.switch',{id:'a'});const single=invoke('drawing.generate',{storyId:'a',afterId:'m',offset:1,prompt:'garden',negativePrompt:'',characterIds:[]});await until(()=>requests===3);await invoke('story.switch',{id:newId});release();await single;assert.equal((await invoke('state')).story.id,newId);await invoke('story.switch',{id:'a'});assert.equal((await invoke('state')).story.images.length,3);
 holdConnectionTest=true;const checking=invoke('model.test');await until(()=>!!releaseConnectionTest);
 await Promise.all([invoke('story.rename',{storyId:newId,title:'连接测试中也能改名'}),invoke('bookmark.add',{storyId:newId,start:{messageId:'0',offset:2},end:{messageId:'0',offset:4}})]);
 assert.equal((await invoke('story.files',{id:newId})).title,'连接测试中也能改名');
 releaseConnectionTest();await checking;
 await invoke('story.switch',{id:newId});assert.equal((await invoke('state')).story.bookmarks.length,2);
 console.log('PASS: serialized foreground edits and prompt drafts during generation, independent file info, duplicate generation protection, cross-book imports and pause, durable image checkpoints, metadata during model checks, and idle completion state. No real API calls.');app.exit(0);
 }catch(e){console.error(e);app.exit(1);}
 });});setTimeout(()=>app.exit(1),25000).unref();require('../desktop/main.cjs');
