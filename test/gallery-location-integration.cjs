const {app,net}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../.reader-test/gallery-location-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
const dataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
const pic=(id,pending=false)=>({id,pending,dataUrl,caption:id,afterId:'m',offset:8000,width:500,height:300});
const book=id=>({id,title:id,messages:[{id:'m',name:'正文',text:'正文上下文。'.repeat(2000)}],images:[]});
const story=book('book');story.images=[pic('here'),pic('pending',true),{...pic('orphan'),afterId:'absent'},{...pic('cover'),kind:'cover'}];const other=book('other');other.images=[pic('elsewhere')];
fs.writeFileSync(path.join(dir,'story.json'),JSON.stringify({story,rules:[],archives:{other:{story:other,rules:[]}},gallery:[...story.images,...other.images]}));
net.fetch=async()=>{throw Error('No network expected');};let main,child;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);if(main){child=w;return;}main=w;w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),invoke=(a,v={})=>js(`hanama.invoke(${JSON.stringify(a)},${JSON.stringify(v)})`),until=async f=>{for(let i=0;i<200;i++){if(await f())return;await sleep(30);}throw Error('UI timeout');};
 try{
  await until(()=>js('!!document.querySelector("[data-locate-image]") && document.getElementById("startupScreen").hidden'));
  assert.match(await js('document.getElementById("gallerySummary").textContent'),/· 1 张已插入当前故事/);
  assert.match(await js('document.getElementById("bookInsertedImageCount").textContent'),/正文已插入 1 张/);
  assert.match(await js('document.querySelector(".story-heading #progress").innerText'),/1 条消息 · 1 张正文配图/);
  await js('window.beforeRename=document.querySelector(".story-picture")');
  await invoke('story.rename',{storyId:'book',title:'新书名'});
  await until(()=>js('document.getElementById("chapterTitle").textContent==="新书名"'));
  assert.equal(await js('document.getElementById("exportName").value'),'新书名');
  assert.equal(await js('window.beforeRename===document.querySelector(".story-picture")'),true);
  await js('document.querySelector("[data-locate-image=here]").click()');
  await until(()=>js('!!document.querySelector(".located-picture[data-image-id=here]")'));
  await sleep(450);
  const panelRects=()=>js('(()=>{const reader=document.getElementById("reader");return {reader:reader.getBoundingClientRect().toJSON(),image:document.querySelector(".located-picture").getBoundingClientRect().toJSON(),scrollTop:reader.scrollTop,height:reader.scrollHeight,route:window.appShell?.route}})()');
  assert.equal(await js('(()=>{const r=document.getElementById("reader").getBoundingClientRect(),p=document.querySelector(".located-picture").getBoundingClientRect();return p.top<r.bottom&&p.bottom>r.top})()'),true,JSON.stringify(await panelRects()));
  await assert.rejects(invoke('image.locate',{imageId:'pending'}),/尚未插入/);
  assert.equal((await invoke('state')).story.id,'book');
  await invoke('panel.open',{id:'gallery'});await until(async()=>child&&!child.webContents.isLoading()&&await child.webContents.executeJavaScript('!!document.querySelector("[data-locate-image=elsewhere]")'));
  assert.match(await child.webContents.executeJavaScript('document.getElementById("gallerySummary").textContent'),/· 1 张已插入当前故事/);
  await child.webContents.executeJavaScript('document.querySelector("[data-locate-image=elsewhere]").click()');
  await until(()=>js('!!document.querySelector(".located-picture[data-image-id=elsewhere]")'));
  assert.equal((await invoke('state')).story.id,'other');
  await sleep(450);
  assert.equal(await js('(()=>{const r=document.getElementById("reader").getBoundingClientRect(),p=document.querySelector(".located-picture").getBoundingClientRect();return p.top<r.bottom&&p.bottom>r.top})()'),true);
  assert.equal(await js('JSON.parse(localStorage.getItem("hanama.reading.other")).scrollTop>0'),true);
  async function checkInlinePreview(execute){
   await until(()=>execute('Boolean(document.querySelector(".story-picture .image-enlarge")?.getClientRects().length)'));
   const before=await execute('document.getElementById("reader").scrollTop');
   await execute('document.querySelector(".story-picture .image-enlarge").click()');
   assert.equal(await execute('document.querySelector(".gallery-lightbox[open] img").src===document.querySelector(".story-image").src'),true);
   assert.equal(await execute('Boolean(document.querySelector(".image-editor[open]"))'),false);
   await execute('document.querySelectorAll(".gallery-lightbox button")[1].click()');
   assert.equal(await execute('Boolean(document.querySelector(".lightbox-viewport.original-size"))'),true);
   await execute('document.querySelector(".gallery-lightbox button").click()');
   await until(()=>execute('!document.querySelector(".gallery-lightbox")'));
   assert.equal(await execute('document.getElementById("reader").scrollTop'),before);
  }
  for(const view of ['readingBtn','reviewBtn','sourceBtn']){
   await js(`document.getElementById("${view}").click()`);await sleep(250);
   await checkInlinePreview(js);
  }
  const galleryWindow=child;
  await invoke('panel.open',{id:'reader'});
  await until(()=>child!==galleryWindow&&!child.webContents.isLoading());
  await checkInlinePreview(code=>child.webContents.executeJavaScript(code));
  console.log('PASS: gallery location, reading position, and inline image enlargement in three reading modes and the detached reader.');app.exit(0);
 }catch(e){console.error(e);app.exit(1);}
 });});setTimeout(()=>app.exit(1),25000).unref();require('../desktop/main.cjs');
