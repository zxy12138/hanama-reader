// Isolated desktop / renderer / IPC / disk test. All service responses are fake.
const {app,net}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../.reader-test/wardrobe-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
const legacyPlan={afterId:'m',offset:2,castPolicyVersion:2,needsCharacters:false,characterIds:[],prompt:'garden path, white background',negativePrompt:''};
fs.writeFileSync(path.join(dir,'story.json'),JSON.stringify({story:{id:'book',title:'衣橱测试',messages:[{id:'m',name:'正文',text:'小岚穿上旅行装走进花园。'}],images:[],characters:[],plan:[legacyPlan]},rules:[]}));
const requests=[],png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
net.fetch=async(url,options={})=>{if(url.endsWith('/user/data'))return new Response(JSON.stringify({tier:2,anlas:1000}));if(url.endsWith('/ai/generate-image')){requests.push(JSON.parse(options.body));return new Response(Buffer.from(png,'base64'));}throw Error('Unexpected network '+url);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let once=false;
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.on('console-message',(_e,_level,message)=>{if(/TypeError|ReferenceError|Error:/.test(message))console.error(message);});w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 if(once)return;once=true;const js=async s=>{try{return await w.webContents.executeJavaScript(s);}catch(e){console.error('Failed script:',s);throw e;}},invoke=(a,v={})=>js(`hanama.invoke(${JSON.stringify(a)},${JSON.stringify(v)})`),until=async fn=>{for(let i=0;i<200;i++){if(await fn())return;await sleep(30);}throw Error('UI timeout');};
 try{
  await until(()=>js('!!document.querySelector(".character-wardrobe") && document.getElementById("startupScreen").hidden'));
  await invoke('settings.save',{baseUrl:'https://test.invalid/v1',model:'fake',drawing:{apiKey:'fake'}});
  await js(`document.getElementById('newCharacter').click();document.getElementById('characterName').value='小岚';document.getElementById('characterPrompt').value='black hair, amber eyes';document.querySelector('[data-wardrobe-add]').click();for(const [sel,value] of [['[data-wardrobe-name]','旅行装'],['[data-wardrobe-prompt]','green coat, boots'],['[data-wardrobe-back]','green coat, backpack'],['[data-wardrobe-negative]','red dress'],['[data-wardrobe-character-back]','black hair, hair ribbon']]){const el=document.querySelector('.character-wardrobe '+sel);el.value=value;el.dispatchEvent(new Event('input'));}document.querySelector('[data-wardrobe-default]').selectedIndex=1;document.querySelector('[data-wardrobe-default]').dispatchEvent(new Event('change'));document.getElementById('saveCharacter').click();`);
  await until(async()=>!(await invoke('state')).busy&&(await invoke('state')).story.characters.length===1);
  let s=await invoke('state'),c=s.story.characters[0],outfit=c.wardrobe[0];assert.equal(c.defaultOutfitId,outfit.id);assert.equal(outfit.name,'旅行装');assert.equal(c.backPrompt,'black hair, hair ribbon');
  await js(`document.querySelector('.character-wardrobe [data-wardrobe-trial]').click()`);assert.equal(await js("document.getElementById('characterTrialOutfit').value"),'green coat, boots');assert.equal(requests.length,0);
  await until(()=>js('!!document.querySelector("#castChoices .character-chip input")'));
  // Select a role through the real UI, then choose its wardrobe and camera direction.
  await until(()=>js('!document.querySelector("#castChoices .character-chip input").disabled'));await js(`document.querySelector('#castChoices .character-chip input').click()`);await until(()=>js('!!document.querySelector("[data-outfit-for]")'));
  await js(`{const pick=document.querySelector('[data-outfit-for]');pick.selectedIndex=2;pick.dispatchEvent(new Event('change'));const view=document.querySelector('[data-view-for]');view.value='back';view.dispatchEvent(new Event('change'));document.getElementById('promptText').value='garden';document.getElementById('promptText').dispatchEvent(new Event('input'));}`);
  await js(`{const action=document.querySelector('[data-scene-action]');action.value='running, looking back';action.dispatchEvent(new Event('input'));}`);
  await js('window.flushDrawingDraft()');s=await invoke('state');assert.equal(s.story.drawingDraft.characterActions[c.id],'running, looking back');assert.equal(s.story.drawingDraft.characterOutfitIds[c.id],outfit.id);assert.equal(s.story.drawingDraft.characterViews[c.id],'back');assert.equal(s.story.drawingDraft.characterOutfits[c.id],'green coat, backpack');
  assert.equal(await js("document.querySelector('[data-scene-outfit]').value"),'green coat, backpack');
  await js("document.getElementById('createIllustration').click()");await until(async()=>requests.length===1&&!(await invoke('state')).busy);
  const cap=requests[0].parameters.v4_prompt.caption.char_captions[0].char_caption;assert.match(cap,/black hair, hair ribbon/);assert.match(cap,/green coat, backpack/);assert.match(cap,/from behind/);assert.match(cap,/running, looking back/);assert.doesNotMatch(cap,/amber eyes/);
  s=await invoke('state');const image=s.gallery.at(-1);assert.equal(image.characterSnapshots[0].sceneOutfitName,'旅行装');
  await js(`document.dispatchEvent(new CustomEvent('hanama:edit-image',{detail:{imageId:${JSON.stringify(image.id)}}}))`);await until(()=>js('!!document.querySelector(".image-editor[open]")'));
  assert.equal(await js('document.querySelector(".image-editor [data-outfit]").value'),'green coat, backpack');assert.equal(await js('!!document.querySelector(".image-editor select[aria-label=小岚换装]")'),true);
  assert.equal(await js('document.querySelector(".image-editor [data-action]").value'),'running, looking back');
  await js(`document.querySelector(".image-editor [data-action]").value='kneeling, crying';document.querySelector(".image-editor [data-generate]").click()`);
  await until(async()=>requests.length===2 && !(await invoke('state')).busy);
  const newCaption=requests[1].parameters.v4_prompt.caption.char_captions[0].char_caption;
  assert.match(newCaption,/kneeling, crying/);assert.doesNotMatch(newCaption,/running|looking back/);
  assert.equal((await invoke('state')).gallery.at(-1).characterSnapshots[0].sceneAction,'kneeling, crying');
  await new Promise(resolve=>{w.webContents.once('did-finish-load',resolve);w.webContents.reload();});w.webContents.setBackgroundThrottling(false);await w.webContents.capturePage({x:0,y:0,width:1,height:1},{stayHidden:true,stayAwake:true});await until(()=>js('!!document.querySelector("[data-outfit-for]") && document.getElementById("startupScreen").hidden'));
  assert.equal(await js('document.querySelector("[data-outfit-for]").value'),outfit.id);assert.equal(await js('document.querySelector("[data-view-for]").value'),'back');assert.equal(await js('document.querySelector("[data-scene-action]").value'),'running, looking back');
  const disk=JSON.parse(fs.readFileSync(path.join(dir,'story.json'),'utf8'));assert.equal(disk.story.characters[0].defaultOutfitId,outfit.id);assert.equal(disk.gallery.at(-1).characterSnapshots[0].sceneOutfit,'green coat, backpack');
  w.setSize(1360,960);await js('document.dispatchEvent(new Event("hanama:open-characters"));document.querySelector(".character-item").click();document.querySelector(".character-wardrobe").scrollIntoView({block:"center"})');await sleep(200);fs.writeFileSync(path.resolve(__dirname,'../.reader-test/wardrobe-preview.png'),(await w.webContents.capturePage()).toPNG());
  await js(`document.querySelector('#scenePlans .btn').click();const offset=document.getElementById('imageOffset');offset.value='7';offset.dispatchEvent(new Event('input'));window.flushDrawingDraft()`);
  assert.equal((await invoke('state')).story.drawingDraft.drawingPurpose,'story');
  await js("document.getElementById('createIllustration').click()");
  await until(async()=>requests.length===3 && !(await invoke('state')).busy);
  assert.match(requests[2].input,/garden path/);assert.doesNotMatch(requests[2].input,/white background/);
  await js(`const field=document.getElementById('promptText');field.value='gem, transparent background';field.dispatchEvent(new Event('input'));window.flushDrawingDraft()`);
  assert.equal((await invoke('state')).story.drawingDraft.drawingPurpose,'manual');
  console.log('PASS: wardrobe, redraw, draft reload, filtered legacy scene at a new insertion point and a manually edited prompt. No real API calls.');app.exit(0);
 }catch(e){console.error(e);console.error('profile:',dir);console.error(await js('JSON.stringify({startup:document.getElementById("startupScreen")?.hidden,cast:document.getElementById("castChoices")?.textContent,errors:document.getElementById("drawingStatus")?.textContent})').catch(()=>''));app.exit(1);}
 });});setTimeout(()=>app.exit(1),60000).unref();require('../desktop/main.cjs');
