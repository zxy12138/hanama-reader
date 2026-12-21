// Drive real desktop controls against an isolated shelf and deliberately held, offline service replies.
const {app,net,nativeImage}=require('electron');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

const scratch=path.resolve(__dirname,'../.reader-test');
fs.mkdirSync(scratch,{recursive:true});
const profile=fs.mkdtempSync(path.join(scratch,'parallel-books-'));
app.setPath('userData',profile);
const file=path.join(profile,'story.json');
const marker=id=>'<think>草稿 '+id+'</think>';
function book(id){
 return {id,title:'测试书 '+id,messages:[{id:'m',text:'公园中的 '+id+'。\n'+marker(id)+'\n回家。'}],images:[]};
}
const drawBook=id=>({...book(id),messages:[{id:'m',text:'花园的全景 '+id+'。'}]});
fs.writeFileSync(file,JSON.stringify({story:book('A'),rules:[],archives:{
 B:{story:book('B'),rules:[]}, C:{story:drawBook('C'),rules:[]}, D:{story:drawBook('D'),rules:[]},
 E:{story:drawBook('E'),rules:[]}, F:{story:drawBook('F'),rules:[]}
}}));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==','base64');
const cleanCalls={A:[],B:[]},drawingPrompts=[],imageCalls=[],manualCalls=[];
const drawingTags={C:'rose garden',D:'iris garden',F:'lily garden'};
const drawings=new Map();
let balance=1000;
const response=data=>Response.json({choices:[{message:{content:JSON.stringify(data)},finish_reason:'stop'}]});
function held(signal,requests,id){
 return new Promise((resolve,reject)=>{
  const request={id,aborted:false,resolve(value){signal?.removeEventListener('abort',abort);resolve(value);}};
  const abort=()=>{request.aborted=true;reject(new DOMException('Aborted','AbortError'));};
  requests.push(request);
  if(signal?.aborted)abort();
  else signal?.addEventListener('abort',abort,{once:true});
 });
}
net.fetch=async(url,options={})=>{
 if(url.endsWith('/user/data'))return Response.json({tier:2,anlas:balance});
 if(url.endsWith('/ai/generate-image')){
  const prompt=JSON.parse(options.body).input;
  if(prompt.includes('waterfall'))return held(options.signal,manualCalls,'E');
  const id=Object.keys(drawingTags).find(key=>prompt.includes(drawingTags[key]));
  assert.ok(id,'image POST uses the expected book prompt');
  assert.equal(options.method,'POST');
  return held(options.signal,imageCalls,id);
 }
 if(!url.endsWith('/chat/completions'))throw Error('Unexpected test URL: '+url);
 const body=JSON.parse(options.body),system=body.messages[0].content,source=body.messages.at(-1).content;
 if(system.includes('小说排版清理员')){
  const id=Object.keys(cleanCalls).find(key=>source.includes(marker(key)));
  assert.ok(id,'clean request belongs to an identified test book');
  return held(options.signal,cleanCalls[id]);
 }
 if(system.includes('角色档案整理员'))return response({characters:[]});
 const id=Object.keys(drawingTags).find(key=>source.includes('全景 '+key));
 assert.ok(id,'draw request belongs to an identified test book');
 drawingPrompts.push(id);
 return response({prompt:drawingTags[id]+', no humans',negativePrompt:'',needsCharacters:false,characterIds:[],caption:'test '+id});
};
function completeImage(request,price,color){
 balance-=price;
 const bytes=nativeImage.createFromBitmap(Buffer.from([...color,255]),{width:1,height:1}).toPNG();
 drawings.set(request.id,createHash('sha256').update(bytes).digest('hex')+'.png');
 request.resolve(new Response(bytes));
}
function finishClean(id){
 cleanCalls[id].at(-1).resolve(response({remove:[{piece:0,fromLine:2,toLine:2,text:marker(id),reason:'reasoning'}]}));
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(label,read){
 const deadline=Date.now()+9000;
 while(Date.now()<deadline){if(await read())return;await sleep(25);}
 throw Error('Timed out: '+label);
}
app.once('browser-window-created',(_,w)=>{
 w.hide();w.webContents.setBackgroundThrottling(false);
 w.webContents.once('did-finish-load',async()=>{
  const js=code=>w.webContents.executeJavaScript(code);
  const invoke=(action,args={})=>js(`hanama.invoke(${JSON.stringify(action)},${JSON.stringify(args)})`);
  const state=()=>invoke('state');
  const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const actionable=selector=>js(`{const e=document.querySelector(${JSON.stringify(selector)});Boolean(e&&!e.disabled&&e.getClientRects().length)}`);
  async function clickWhenReady(selector){await until('enabled '+selector,()=>actionable(selector));await click(selector);}
  async function switchBook(id){await invoke('story.switch',{id});await until('switched to '+id,async()=>(await state()).story.id===id);}
  async function startFromStudio(kind){
   await clickWhenReady('#bookJobsNav');
   await clickWhenReady('button[data-workflow="'+kind+'"]');
   await clickWhenReady(kind==='clean'?'#runCleanJob':'#runDrawJob');
  }
  const active=async id=>(await state()).activeBookJobs?.some(j=>j.storyId===id);
  const jobState=async(kind,status)=>(await state()).story.bookJobs?.[kind]?.status===status;
  try{
   await until('desktop startup',()=>js('Boolean(window.appShell && document.getElementById("startupScreen")?.hidden)'));
   await invoke('bookJob.setImageConcurrency',{limit:2});
   await invoke('settings.save',{baseUrl:'https://test.invalid/v1',apiKey:'fixture',model:'fixture',drawing:{apiKey:'fixture'}});
   await startFromStudio('clean');
   await until('A model request',()=>cleanCalls.A.length===1);
   await switchBook('E');
   await clickWhenReady('#readNav');
   await js('document.dispatchEvent(new Event("hanama:open-prompts"))');
   await until('new book drawing target',()=>js('document.getElementById("imageAfter").value==="m"'));
   await js(`{const prompt=document.getElementById('promptText');prompt.value='waterfall';prompt.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('autoInsertImage').checked=true;}`);
   await clickWhenReady('#createIllustration');
   await until('single picture posted while A is still cleaning',()=>manualCalls.length===1);
   assert.equal(await active('A'),true);
   assert.equal(cleanCalls.A[0].aborted,false);
   balance-=7;
   manualCalls[0].resolve(new Response(png));
   await until('single picture saved in E',async()=>{const s=await state();return !s.exclusiveTaskBusy&&s.story.images.length===1&&!s.story.images[0].pending;});
   await switchBook('B');await startFromStudio('clean');
   await until('A and B both awaiting model responses',()=>cleanCalls.B.length===1);
   assert.deepEqual((await state()).activeBookJobs.map(j=>j.storyId).sort(),['A','B']);
   const conflict=await invoke('bookJob.run',{storyId:'B',kind:'clean'}).then(()=>null,e=>e);
   assert.ok(conflict,'a second cleaner cannot claim the same book');
   assert.equal(cleanCalls.B.length,1);
   await clickWhenReady('#tasksNav');
   await js('document.getElementById("allTasksDetails").open=true');
   const row=id=>'[data-task-story-id="'+id+'"][data-task-kind="clean"]';
   for(const id of ['A','B'])await until('running row '+id,()=>actionable(row(id)+' [data-pause-book-job]'));
   await clickWhenReady(row('B')+' [data-pause-book-job]');
   await until('only B stopped',async()=>cleanCalls.B[0].aborted&&await jobState('clean','paused')&&!await active('B'));
   assert.equal(cleanCalls.A[0].aborted,false);assert.equal(await active('A'),true);
   await clickWhenReady('#runCleanJob');
   await until('B resumed while A is still running',()=>cleanCalls.B.length===2);

   cleanCalls.A[0].resolve(new Response('simulated failure',{status:401}));
   await until('A released on a model error',async()=>!await active('A'));
   assert.equal(await active('B'),true);
   await switchBook('A');
   assert.equal(await jobState('clean','failed'),true);
   const retry=(await invoke('console.list')).find(r=>r.retry?.storyId==='A'&&r.status==='失败');
   assert.ok(retry,'retry metadata targets the failed book');
   const retryA=invoke('console.retry',{id:retry.id}).then(()=>null,e=>e);
   await until('only failed A retried',()=>cleanCalls.A.length===2);
   await switchBook('C');await startFromStudio('draw');
   await until('paid image starts during text work',()=>imageCalls.length===1);
   assert.equal(await active('B'),true);
   await switchBook('D');await startFromStudio('draw');
   await until('C and D both have outstanding image POSTs',()=>imageCalls.length===2);
   assert.deepEqual(imageCalls.map(request=>request.id),['C','D']);
   assert.equal(await active('C'),true);
   assert.equal(await active('D'),true);
   await switchBook('F');
   const drawingF=invoke('bookJob.run',{storyId:'F',kind:'draw',autoCharacters:false}).then(()=>null,e=>e);
   await until('F saves its prompt and queues behind C and D',async()=>{
    const s=await state();
    return s.story.bookJobs?.draw?.units[0]?.phase==='prompt'&&s.activeBookJobs.some(t=>t.storyId==='F'&&t.waitingForImage);
   });
   await clickWhenReady('#tasksNav');
   await js('document.getElementById("allTasksDetails").open=true');
   const drawingRow=id=>'[data-task-story-id="'+id+'"][data-task-kind="draw"]';
   for(const [id,label] of [['C','正在绘图'],['D','正在绘图'],['F','等待空闲绘图位置']]){
    await until('drawing row '+id+' shows '+label,()=>js(`document.querySelector(${JSON.stringify(drawingRow(id))})?.textContent.includes(${JSON.stringify(label)})`));
   }
   await clickWhenReady(drawingRow('F')+' [data-pause-book-job]');
   assert.equal(await drawingF,null);
   assert.equal(await jobState('draw','paused'),true);
   assert.equal(imageCalls.length,2,'pausing the queued book does not submit its image');
   assert.ok(imageCalls.every(request=>!request.aborted));
   completeImage(imageCalls[1],13,[255,0,0]);
   await until('second book finishes first',async()=>!await active('D'));
   assert.equal(await active('C'),true);
   assert.equal(imageCalls.length,2,'a freed slot does not resume a paused book');
   const attemptF=invoke('bookJob.run',{storyId:'F',kind:'draw'}).then(()=>null,e=>e);
   await until('F resumes when only C holds a slot',()=>imageCalls.length===3);
   assert.equal(imageCalls[2].id,'F');
   imageCalls[2].resolve(new Response('rate limited',{status:429}));
   assert.match((await attemptF).message,/429/);
   assert.equal(await jobState('draw','failed'),true);
   assert.equal(await active('C'),true);
   await switchBook('B');
   finishClean('A');assert.equal(await retryA,null);
   await until('B is still running after A completes',async()=>await active('B')&&!await active('A'));
   assert.equal(await jobState('clean','running'),true);
   completeImage(imageCalls[0],11,[0,255,0]);
   await until('C completes while B is still open',async()=>!await active('C'));
   assert.equal((await state()).story.images.length,0);
   finishClean('B');
   await until('all tasks complete',async()=>{const s=await state();return !s.busy&&s.story.bookJobs.clean.status==='completed';});
   await switchBook('F');
   const retryF=invoke('bookJob.run',{storyId:'F',kind:'draw'}).then(()=>null,e=>e);
   await until('F retries alone after the other images finished',()=>imageCalls.length===4);
   assert.equal(imageCalls[3].id,'F');
   completeImage(imageCalls[3],17,[0,0,255]);
   assert.equal(await retryF,null);
   await switchBook('C');
   const disk=JSON.parse(fs.readFileSync(file,'utf8'));
   assert.equal(disk.story.id,'C');
   const {billing}=require('../desktop/book-jobs.cjs');
   for(const id of ['C','D','F']){
    const saved=id==='C'?disk.story:disk.archives[id].story;
    assert.equal(saved.images.length,1);
    const image=saved.images[0],job=saved.bookJobs.draw;
    const receipt=disk.gallery.find(p=>p.id===image.id);
    assert.equal(job.status,'completed');assert.equal(job.cursor,1);
    assert.equal(job.units[0].imageId,image.id);
    assert.equal(receipt.sourceStoryId,id);
    assert.equal(receipt.asset,drawings.get(id),'the exact bytes returned for '+id+' are in its own book');
    assert.deepEqual(receipt.billing,image.billing);
    assert.deepEqual(job.units[0].billing,image.billing);
    const aggregate=billing(job);
    if(id==='F'){
     assert.equal(image.billing.delta,17);assert.equal(aggregate.total,17);assert.equal(aggregate.known,1);
    }else{
     assert.equal(image.billing.delta,null);assert.equal(image.billing.reason,'concurrent');
     assert.equal(aggregate.total,0);assert.equal(aggregate.known,0);assert.equal(aggregate.unknown,1);assert.equal(aggregate.concurrent,1);
    }
   }
   assert.equal(disk.archives.E.story.images.length,1);assert.equal(manualCalls.length,1);
   assert.equal(disk.archives.E.story.images[0].billing.delta,7);
   for(const id of ['A','B']){
    const s=disk.archives[id].story;
    const m=s.messages[0];
    assert.deepEqual(m.aiExcluded.map(r=>m.text.slice(r.from,r.to)),[marker(id)]);
    assert.equal(s.images.length,0);assert.equal(s.bookJobs.clean.cursor,1);assert.equal(s.bookJobs.clean.status,'completed');
   }
   assert.deepEqual([cleanCalls.A.length,cleanCalls.B.length,imageCalls.length],[2,2,4]);
   assert.equal(drawingPrompts.filter(id=>id==='F').length,1,'resuming and retrying reuse the stored prompt');
   console.log('PASS: independent cleaners, two simultaneous image POSTs with reverse completion, queued pause, isolated retry, exact per-book assets and billing.');
   app.exit(0);
  }catch(error){console.error(error);app.exit(1);}
 });
});
setTimeout(()=>{console.error('Parallel book test timed out');app.exit(1);},90000).unref();
require('../desktop/main.cjs');
