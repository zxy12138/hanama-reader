const { app, net } = require('electron');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const jobs = require('../desktop/book-jobs.cjs');

const base = path.resolve(__dirname, '../.reader-test');
fs.mkdirSync(base, { recursive: true });
const dir = fs.mkdtempSync(path.join(base, 'continue-paused-'));
app.setPath('userData', dir);
const storyFile = path.join(dir, 'story.json'), imageDirectory = path.join(dir, 'images');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==','base64');
fs.mkdirSync(imageDirectory);
const asset = createHash('sha256').update(png).digest('hex') + '.png';
fs.writeFileSync(path.join(imageDirectory, asset), png);

const oldText = '晨风穿过山林。'.repeat(60000).slice(0, 419000);
const tail = ['潮'.repeat(500), '星'.repeat(500), '舟'.repeat(150)];
const story = { id:'shore', title:'山海绘卷（测试书）', messages:[{id:'text',text:oldText+tail.join('')}],
  images:Array.from({length:762},(_,i)=>({id:'old-'+i,afterId:'text',offset:Math.floor(oldText.length*(i+1)/762),asset})) };
const oldJob = jobs.create(story, [], 'draw', {group:'passage',charsPerImage:2000});
story.images[0].offset = oldJob.units[0].pieces.at(-1).end;
Object.assign(story.images[0], { bookJobKey:oldJob.id+':0', billing:{delta:17} });
Object.assign(oldJob.units[0], { phase:'done', imageId:story.images[0].id, billing:{delta:17} });
Object.assign(oldJob,{ cursor:1, autoCharacters:false, drawing:{model:'nai-diffusion-5-full',width:1216,height:832,steps:28,scale:6,seed:-1} });
story.bookJobs = {draw:oldJob};
const gallery = story.images.map(image=>({...image,sourceStoryId:story.id,sourceTitle:story.title}));
fs.writeFileSync(storyFile,JSON.stringify({story,rules:[],gallery,imageDirectory}));

let drawCalls = 0;
const sceneTexts = [];
net.fetch = async (url, options) => {
  if (url.endsWith('/chat/completions')) {
    const {messages} = JSON.parse(options.body);
    const packet = JSON.parse(messages.at(-1).content);
    sceneTexts.push(packet.target.map(row=>row.text).join(''));
    return Response.json({choices:[{message:{content:JSON.stringify({prompt:'mountain landscape',needsCharacters:false,characterIds:[]})},finish_reason:'stop'}]});
  }
  if (url.endsWith('/user/data')) return Response.json({tier:2,anlas:1000-drawCalls*30});
  if (url.endsWith('/ai/generate-image')) {drawCalls++;return new Response(png);}
  throw Error('Unexpected network request');
};
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label){
  const end=Date.now()+25000;
  while(Date.now()<end){if(await check())return;await delay(60);}
  throw Error('Timed out: '+label);
}
const placements=book=>book.images.map(({id,afterId,offset})=>[id,afterId,offset]);
app.once('browser-window-created',(_,window)=>{
  window.hide();
  const web=window.webContents;
  web.setBackgroundThrottling(false);
  const js=code=>web.executeJavaScript(code);
  const el=id=>'document.getElementById('+JSON.stringify(id)+')';
  const invoke=(action,args={})=>js('hanama.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');
  const click=id=>js(el(id)+'.click()');
  const dialog=el('afterImageTakeoverDialog');
  const button=el('continueAfterImage');
  const estimate=el('afterImageEstimate');
  async function showConfirmation(){
    await until(()=>js('!!'+button+'?.getClientRects().length && !'+button+'.disabled'),'enabled tail action');
    await js(button+'.click();'+button+'.click()');
    await until(()=>js(dialog+'?.open'),'takeover confirmation');
  }
  async function captureGuide(){
    await js(`(()=>{
      const panel=document.getElementById('afterImagePanel');
      const budget=document.getElementById('simpleDrawingSummary');
      panel.scrollIntoView({block:'nearest',behavior:'instant'});
      for(let parent=budget.parentElement;parent;parent=parent.parentElement){
        if(!['auto','scroll'].includes(getComputedStyle(parent).overflowY)||parent.scrollHeight<=parent.clientHeight)continue;
        parent.scrollBy({top:Math.max(0,budget.getBoundingClientRect().bottom-innerHeight+150),behavior:'instant'});
        break;
      }
      panel.style.outline='3px solid #ac205e';
      panel.style.outlineOffset='3px';
    })()`);
    try{
      await web.capturePage(undefined,{stayHidden:true,stayAwake:true});
      await delay(200);
      const shot=await web.capturePage(undefined,{stayHidden:true,stayAwake:true});
      fs.writeFileSync(path.resolve(__dirname,'../docs/images/continue-paused-workspace.png'),shot.toPNG());
    }finally{
      await js(el('afterImagePanel')+'.style.removeProperty("outline");'+el('afterImagePanel')+'.style.removeProperty("outline-offset")');
    }
  }

  web.once('did-finish-load',async()=>{
    try{
      await until(()=>js('window.appShell && document.getElementById("startupScreen").hidden'),'startup');
      await invoke('settings.save',{baseUrl:'https://mock.invalid/v1',apiKey:'fake',model:'fake',drawing:{apiKey:'fake'}});
      await click('bookJobsNav');
      await until(()=>js(el('bookJobChars')+'.value==="2000"'),'original settings');
      await js(el('bookJobChars')+'.value="500";'+el('bookJobChars')+'.dispatchEvent(new Event("input",{bubbles:true}))');
      await until(()=>js('/3\\s*张/.test('+estimate+'.textContent) && /841\\s*张/.test('+el('simpleDrawingSummary')+'.textContent)'),'tail and whole-book quotes');
      assert.match(await js(el('bookInsertedImageCount')+'.textContent'),/762 张/);
      assert.match(await js(estimate+'.textContent'),/90\s*Anlas/);
      assert.match(await js(el('simpleDrawingSummary')+'.textContent'),/25,230\s*Anlas/);
      if(process.argv.includes('--capture-guide'))await captureGuide();

      await showConfirmation();
      await click('cancelAfterImageTakeover');
      await until(()=>js('!'+dialog+'.open'),'cancel');
      assert.equal(drawCalls,0);
      let state=await invoke('state');
      assert.deepEqual(state.story.bookJobs.draw,oldJob);
      assert.deepEqual(placements(state.story),placements(story));

      await showConfirmation();
      await js(el('confirmAfterImageTakeover')+'.click();'+el('confirmAfterImageTakeover')+'.click()');
      await until(async()=>drawCalls===3&&await js('hanama.invoke("state").then(s=>!s.busy && s.story.bookJobs.draw.status==="completed")'),'three saved tail images');
      state=await invoke('state');
      const finished=state.story.bookJobs.draw;
      assert.notEqual(finished.id,oldJob.id);
      assert.equal(finished.charsPerImage,500);
      assert.equal(finished.cursor,4);
      assert.equal(finished.units.length,4);
      assert.equal(finished.units[0].imageId,oldJob.units[0].imageId);
      assert.deepEqual(jobs.billing(finished),{known:4,unknown:0,total:107});
      assert.equal(state.account.balance,910);
      assert.deepEqual(sceneTexts,tail);
      assert.deepEqual(placements(state.story).slice(0,762),placements(story));
      assert.deepEqual(state.story.images.slice(762).map(p=>p.offset),[419500,420000,420150]);
      const disk=JSON.parse(fs.readFileSync(storyFile,'utf8')).story;
      assert.deepEqual(placements(disk),placements(state.story));
      assert.deepEqual(jobs.billing(disk.bookJobs.draw),jobs.billing(finished));
      console.log('PASS: 762 existing illustrations, paused task, 500-character draft. Full book 841 vs 3 after the last image. Cancel preserved task; takeover made exactly three simulated requests; old placements and billing persisted.');
      app.exit(0);
    }catch(error){console.error(error);app.exit(1);}
  });
});
setTimeout(()=>{console.error('Paused tail workflow timed out');app.exit(1);},85000).unref();
require('../desktop/main.cjs');
