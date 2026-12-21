// Use a real desktop process and isolated shelf, holding every simulated paid POST.
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');

const ids=Array.from({length:13},(_,i)=>'book'+String(i+1).padStart(2,'0'));
const makeBook=id=>({id,title:'测试书 '+id,messages:[{id:'m',text:'花园 '+id+' 的一幅画。'}],images:[]});

if(!process.versions.electron){
 const scratch=path.resolve(__dirname,'../.reader-test');
 fs.mkdirSync(scratch,{recursive:true});
 const profile=fs.mkdtempSync(path.join(scratch,'many-drawing-'));
 const archives=Object.fromEntries(ids.slice(1).map(id=>[id,{story:makeBook(id),rules:[]}]));
 fs.writeFileSync(path.join(profile,'story.json'),JSON.stringify({story:makeBook(ids[0]),rules:[],archives}));
 for(const phase of ['draw','reopen']){
  const args=[require.resolve('../scripts/shared-electron.cjs'),__filename,'--profile',profile,'--phase',phase,'--disable-gpu','--disable-renderer-accessibility'];
  const result=spawnSync(process.execPath,args,{stdio:'inherit',timeout:100000,windowsHide:true});
  if(result.status!==0){if(result.error)console.error(result.error);process.exitCode=1;break;}
 }
 return;
}

const {app,net,nativeImage}=require('electron');
const profile=process.argv[process.argv.indexOf('--profile')+1];
const reopen=process.argv[process.argv.indexOf('--phase')+1]==='reopen';
app.setPath('userData',profile);
const pending=new Map(),posts=[],expectedAssets=new Map();
let balance=10000,peak=0;
net.fetch=async(url,options={})=>{
 if(url.endsWith('/user/data'))return Response.json({tier:2,anlas:balance});
 const body=JSON.parse(options.body);
 if(url.endsWith('/chat/completions')){
  const id=body.messages.at(-1).content.match(/book\d\d/)?.[0];
  assert.ok(ids.includes(id),'prompt must identify its source book');
  const scene={prompt:'garden view '+id+', no humans',caption:id,negativePrompt:'',needsCharacters:false,characterIds:[]};
  return Response.json({choices:[{message:{content:JSON.stringify(scene)},finish_reason:'stop'}]});
 }
 assert.ok(url.endsWith('/ai/generate-image'),'unexpected service request '+url);
 assert.equal(options.method,'POST');
 const id=body.input.match(/book\d\d/)?.[0];
 assert.ok(ids.includes(id),'image must carry its book prompt');
 assert.ok(!posts.includes(id),'a queued or resumed book must never send the same image twice');
 posts.push(id);
 return new Promise((resolve,reject)=>{
  const abort=()=>{pending.delete(id);reject(new Error('Unexpected cancellation of a submitted image for '+id));};
  pending.set(id,bytes=>{
   options.signal.removeEventListener('abort',abort);
   pending.delete(id);
   balance-=9;
   resolve(new Response(bytes));
  });
  options.signal.addEventListener('abort',abort,{once:true});
  peak=Math.max(peak,pending.size);
 });
};

async function until(label,check){
 const timeout=Date.now()+12000;
 while(Date.now()<timeout){if(await check())return;await delay(25);}
 throw Error('Timed out: '+label+'; outstanding '+[...pending.keys()].join(', '));
}
app.once('browser-window-created',(_e,w)=>{
 w.hide();w.webContents.setBackgroundThrottling(false);
 w.webContents.once('did-finish-load',async()=>{
  const js=code=>w.webContents.executeJavaScript(code);
  const invoke=(action,args={})=>js(`hanama.invoke(${JSON.stringify(action)},${JSON.stringify(args)})`);
  const state=()=>invoke('state');
  const jobs=new Map();
  async function start(id){
   await invoke('story.switch',{id});
   jobs.set(id,invoke('bookJob.run',{storyId:id,kind:'draw',autoCharacters:false}).then(()=>null,error=>error));
  }
  async function waitQueued(id){
   await until(id+' queued without submitting',async()=>(await state()).activeBookJobs.some(j=>j.storyId===id&&j.waitingForImage));
   assert.ok(!posts.includes(id));
  }
  async function finish(id){
   const image=nativeImage.createFromBitmap(Buffer.from([ids.indexOf(id)+1,50,200,255]),{width:1,height:1}).toPNG();
   expectedAssets.set(id,createHash('sha256').update(image).digest('hex')+'.png');
   assert.ok(pending.has(id));
   pending.get(id)(image);
   const error=await jobs.get(id);
   assert.equal(error,null,error?.message);
  }
  const input='#bookImageConcurrency';
  const apply='#applyBookImageConcurrency';
  async function openStudio(){
   await js('document.querySelector("#bookJobsNav").click();document.querySelector("button[data-workflow=draw]").click()');
   await until('visible editable global setting',()=>js(`{const e=document.querySelector('${input}');!!e&&!e.disabled&&!!e.getClientRects().length}`));
  }
  async function enter(limit){
   await js(`{const e=document.querySelector('${input}');e.focus();e.value='${limit}';e.dispatchEvent(new Event('input',{bubbles:true}));}`);
  }
  async function save(limit){
   await until('enabled save button',()=>js(`!document.querySelector('${apply}').disabled`));
   await js(`document.querySelector('${apply}').click()`);
   await until('saved limit '+limit,async()=>(await state()).bookImageConcurrency===limit);
  }
  try{
   await until('startup',()=>js('Boolean(window.appShell && document.getElementById("startupScreen")?.hidden)'));
   const expectedLimit=reopen?12:10;
   assert.equal((await state()).bookImageConcurrency,expectedLimit);
   await openStudio();
   await until('input reflects '+expectedLimit,()=>js(`document.querySelector('${input}').value==='${expectedLimit}'`));
   if(reopen){
    assert.equal((await state()).activeBookJobs.length,0);
    const disk=JSON.parse(fs.readFileSync(path.join(profile,'story.json'),'utf8'));
    for(const id of ids){
     const book=id===disk.story.id?disk.story:disk.archives[id].story;
     assert.equal(book.bookJobs.draw.status,'completed');
     assert.equal(book.images.length,1);
    }
    console.log('PASS: new desktop process retained concurrency 12 and all thirteen completed books.');
    app.exit(0);return;
   }
   await invoke('settings.save',{baseUrl:'https://many.invalid/v1',apiKey:'fixture',model:'fixture',drawing:{apiKey:'fixture'}});
   for(const id of ids.slice(0,10)){
    await start(id);
    await until(id+' submitted',()=>pending.has(id));
   }
   assert.equal(pending.size,10);
   const [eleventh,twelfth,thirteenth]=ids.slice(10);
   await start(eleventh);await waitQueued(eleventh);
   await invoke('bookJob.pause',{storyId:eleventh});
   assert.equal(await jobs.get(eleventh),null);
   assert.equal((await state()).story.bookJobs.draw.status,'paused');
   for(const id of [twelfth,thirteenth]){await start(id);await waitQueued(id);}
   await openStudio();
   await enter(3);await save(3);
   assert.equal(pending.size,10,'lowering the limit keeps in-flight requests');
   await enter(12);
   await finish(ids[9]);
   assert.equal(pending.size,9,'old tasks drain before queued tasks start');
   assert.equal(await js(`document.querySelector('${input}').value`),'12','a task update must not overwrite a pending settings edit');
   await start(eleventh);await waitQueued(eleventh);
   assert.equal(posts.length,10);
   await openStudio();await enter(12);await save(12);
   await until('raising the limit dispatches all three queued requests',()=>pending.size===12);
   assert.equal(peak,12);
   assert.deepEqual(posts.slice(10).sort(),[eleventh,twelfth,thirteenth].sort());
   for(const id of [...pending.keys()].reverse())await finish(id);
   await until('empty task list',async()=>!(await state()).busy);
   const disk=JSON.parse(fs.readFileSync(path.join(profile,'story.json'),'utf8'));
   for(const id of ids){
    const book=id===disk.story.id?disk.story:disk.archives[id].story;
    assert.equal(book.images.length,1);
    const image=book.images[0],job=book.bookJobs.draw;
    assert.equal(job.status,'completed');assert.equal(job.cursor,1);
    assert.equal(job.units[0].imageId,image.id);
    assert.equal(image.billing.reason,'concurrent');assert.equal(image.billing.delta,null);
    const receipt=disk.gallery.find(p=>p.id===image.id);
    assert.equal(receipt.sourceStoryId,id);
    assert.equal(receipt.asset,expectedAssets.get(id));
    assert.deepEqual(receipt.billing,image.billing);
   }
   assert.equal(posts.length,13);assert.equal(expectedAssets.size,13);
   console.log('PASS: ten simultaneous image POSTs by default, queued pause/resume, live 10 → 3 → 12, reverse completion and all book-specific PNG receipts.');
   app.exit(0);
  }catch(error){console.error(error);app.exit(1);}
 });
});
setTimeout(()=>{console.error('Many-book desktop test timed out');app.exit(1);},90000).unref();
require('../desktop/main.cjs');
