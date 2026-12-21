const {app, dialog, net} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {WorkspaceStore} = require('../desktop/workspace-store.cjs');

const parent = path.resolve(__dirname, '../.reader-test');
fs.mkdirSync(parent, {recursive:true});
const dir = fs.mkdtempSync(path.join(parent, 'continue-illustrations-'));
app.setPath('userData', dir);
const storyFile = path.join(dir, 'story.json');
const extra = path.join(dir, '续章.txt');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
const storyId = 'shore';
const other = {id:'other', title:'另一册', messages:[{id:'m', text:'路旁有树。\n山脚起雾。'}], images:[]};
const story = {
  id:storyId, title:'岸边', messages:[{id:'m', text:'清晨海面平静。'}],
  images:['manual','unused'].map((id,i)=>({id, afterId:'m', offset:2, pending:!!i, dataUrl:'data:image/png;base64,'+png}))
};
fs.writeFileSync(storyFile, JSON.stringify({
  imageDirectory:path.join(dir,'generated-images'),story,rules:[],archives:{other:{story:other,rules:[]}}
}));
fs.writeFileSync(extra, '远方有一座灯塔。');
dialog.showOpenDialog = async()=>({canceled:false,filePaths:[extra]});
let requests = 0, holdNext = true, releaseImage;
net.fetch = async url=>{
  if(url.endsWith('/chat/completions')){
    const content = JSON.stringify({prompt:'seascape, sunrise', negativePrompt:'', needsCharacters:false, characterIds:[]});
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  }
  if(url.endsWith('/user/data'))return Response.json({tier:2,anlas:1000});
  if(url.endsWith('/ai/generate-image')){
    requests++;
    if(holdNext){
      holdNext=false;
      await new Promise(resolve=>{releaseImage=resolve;});
      releaseImage=null;
    }
    return new Response(Buffer.from(png,'base64'));
  }
  throw Error('Unexpected service URL');
};
const placements = book=>book.images.filter(p=>!p.pending&&!p.deletedAt).map(({id,afterId,offset})=>({id,afterId,offset}));
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label){
  for(let i=0;i<180;i++){if(await check())return;await delay(40);}
  throw Error('Timed out: '+label);
}
app.once('browser-window-created',(_,w)=>{
  w.hide();
  w.webContents.setBackgroundThrottling(false);
  const js = script=>w.webContents.executeJavaScript(script);
  const invoke = (action,args={})=>js('hanama.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');
  const click = id=>js('document.getElementById('+JSON.stringify(id)+').click()');
  const hasCount = n=>js('document.getElementById("bookInsertedImageCount")?.textContent').then(t=>new RegExp('(?:^|\\D)'+n+'(?:\\D|$)').test(t));
  w.webContents.once('did-finish-load',async()=>{
    try{
      await until(()=>js('document.getElementById("startupScreen").hidden && !!document.getElementById("bookJobsNav")'),'reader startup');
      await invoke('settings.save',{baseUrl:'https://mock.invalid/v1',apiKey:'fake',model:'fake',drawing:{apiKey:'fake'}});
      const running = invoke('bookJob.run',{storyId,kind:'draw',autoCharacters:false});
      await until(()=>!!releaseImage,'first drawing request');
      const [renamed] = await Promise.all([
        invoke('story.rename',{storyId,title:'潮声'}),
        invoke('story.files',{id:storyId}),
        invoke('bookmark.add',{storyId,start:{messageId:'m',offset:0},end:{messageId:'m',offset:2}})
      ]);
      assert.equal(renamed.books.find(b=>b.id===storyId).title,'潮声');
      releaseImage();
      await running;
      let state = await invoke('state');
      const savedPlacements = placements(state.story), jobId = state.story.bookJobs.draw.id;
      assert.equal(savedPlacements.length,2);
      assert.equal(state.story.bookJobs.draw.cursor,1);

      // Converting the imported text to an editable manuscript and adding a
      // paragraph in a single edit used to lose the completed drawing job.
      const document = await invoke('document.read',{storyId});
      await invoke('document.save',{storyId,revision:document.revision,text:document.text+'\n傍晚海风起。'});
      const draft = await invoke('import.prepare');
      await invoke('import.commit',{storyId,token:draft.token,order:[0],mode:'append'});
      await invoke('story.switch',{id:other.id});
      await invoke('story.switch',{id:storyId});
      state = await invoke('state');
      assert.equal(state.story.bookJobs.draw.id,jobId);
      assert.deepEqual(placements(state.story),savedPlacements);

      await click('bookJobsNav');
      await until(()=>hasCount(2),'current manuscript count');
      await until(()=>js('!!document.getElementById("extendDrawJob")?.getClientRects().length && !document.getElementById("extendDrawJob").disabled'),'continue from studio');
      const request = {storyId,kind:'draw',extend:true,expectedJobId:jobId};
      const preview = await invoke('bookJob.preview',request);
      assert.equal(preview.extension.count,2);
      assert.equal(preview.estimate.remaining,2);
      assert.equal(requests,1);
      await click('extendDrawJob');
      await until(async()=>{
        const current=await invoke('state');
        return requests===3&&!current.busy&&current.story.bookJobs.draw.status==='completed';
      },'new chapter drawings complete');
      await until(()=>hasCount(4),'new manuscript count');
      const store = new WorkspaceStore(storyFile);
      const onDisk = (await store.load()).story;
      assert.deepEqual(placements(onDisk).slice(0,2),savedPlacements);
      assert.equal(placements(onDisk).length,4);
      assert.equal(onDisk.bookJobs.draw.id,jobId);
      assert.equal(onDisk.title,'潮声');
      assert.equal(onDisk.bookmarks.length,1);
      assert.equal((await invoke('bookJob.preview',request)).extension.count,0);
      await invoke('image.remove',{storyId,imageId:'manual'});
      await until(()=>hasCount(3),'manual removal');
      assert.equal(requests,3);

      await js('document.querySelector("[data-open=gallery]").click()');
      await until(()=>js('!!document.getElementById("gallerySearch")'),'gallery open');
      await js('var search=document.getElementById("gallerySearch");search.value="潮声";search.dispatchEvent(new Event("input"))');
      assert.equal(await js('document.querySelectorAll("#galleryGrid .gallery-card").length'),5);
      // An append after pausing should not force a reader to repeat paid work.
      await invoke('story.switch',{id:other.id});
      holdNext=true;
      const otherRun=invoke('bookJob.run',{storyId:other.id,kind:'draw',autoCharacters:false});
      await until(()=>!!releaseImage,'pause boundary');
      await invoke('bookJob.pause');
      releaseImage();
      await otherRun;
      const paused=(await invoke('state')).story;
      assert.equal(paused.bookJobs.draw.status,'paused');
      assert.equal(paused.bookJobs.draw.cursor,1);
      const originalAnchors=placements(paused);
      const otherDraft=await invoke('document.read',{storyId:other.id});
      await invoke('document.save',{storyId:other.id,revision:otherDraft.revision,text:otherDraft.text+'\n山顶飘雪。'});
      const resume={storyId:other.id,kind:'draw',expectedJobId:paused.bookJobs.draw.id};
      await invoke('bookJob.run',resume);
      const finished=(await invoke('state')).story;
      assert.equal(finished.bookJobs.draw.cursor,2);
      assert.equal(placements(finished).length,2);
      assert.deepEqual(placements(finished)[0],originalAnchors[0]);
      assert.equal(requests,5);
      const afterPause=await invoke('bookJob.preview',{...resume,extend:true});
      assert.equal(afterPause.extension.count,1);
      await invoke('bookJob.run',{...resume,extend:true,extensionToken:afterPause.extension.token});
      assert.equal(requests,6);
      assert.equal(placements((await invoke('state')).story).length,3);
      console.log('PASS: rename, per-book placements, append in editor/import, studio continuation, persisted anchors, gallery search and pause/append/resume. Six simulated drawing requests across two books, no duplicates.');
      app.exit(0);
    }catch(error){console.error(error);app.exit(1);}
  });
});
setTimeout(()=>{console.error('Continue illustrations test timed out');app.exit(1);},60000).unref();
require('../desktop/main.cjs');
