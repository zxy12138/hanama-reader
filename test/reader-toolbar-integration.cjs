const {app,net}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../.reader-test/app-shell-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
const story={id:'shell-book',title:'雨后书店',messages:[{id:'m1',name:'正文',text:Array.from({length:90},(_,i)=>'第'+i+'段。雨后的书店透出温暖的灯光，她将那封信留在桌边。').join('\n\n')}],images:[]};
fs.writeFileSync(path.join(dir,'story.json'),JSON.stringify({story,rules:[]}));net.fetch=async()=>{throw Error('No network expected');};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let started=false;
app.on('browser-window-created',(_,w)=>{if(started)return;started=true;w.hide();w.setSize(1500,1000);w.webContents.setBackgroundThrottling(false);const errors=[];w.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});w.webContents.once('did-finish-load',async()=>{
 const js=async s=>{try{return await w.webContents.executeJavaScript(s);}catch(e){console.error('Script:',s);throw e;}},until=async f=>{for(let i=0;i<220;i++){if(await f())return;await sleep(30);}throw Error('timeout');},click=s=>js(`document.querySelector(${JSON.stringify(s)}).click()`),visible=s=>js(`(()=>{const e=document.querySelector(${JSON.stringify(s)});return !!e&&e.getBoundingClientRect().height>0&&getComputedStyle(e).display!=='none'})()`);
 const shot=async name=>{await w.webContents.capturePage({x:0,y:0,width:1,height:1},{stayHidden:true,stayAwake:true});await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');fs.writeFileSync(path.join(dir,name+'.png'),(await w.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());};
 try{
  await until(()=>js('!!window.appShell && !document.getElementById("startupScreen").hidden===false'));

  await click('#readNav');await shot('toolbar');
  assert.equal(await visible('#searchBar'),false,'closed search must not leave a box');
  assert.equal(await js('document.querySelectorAll(".reader-header").length'),1);
  assert.equal(await js('document.getElementById("readingBookJobs").closest(".reader-more-menu")!==null'),true);
  await click('.reader-more summary');await shot('menu');await click('#fontBtn');
  // Use a pointer event for outside dismissal, as a real user would.
  await js('document.getElementById("appearanceClose").click();document.querySelector(".story").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}))');
  assert.equal(await js('document.querySelector(".reader-more").open'),false);
  await js('document.getElementById("reader").scrollTop=1800');await click('#searchOpen');
  await js('document.getElementById("searchQuery").value="书店";document.getElementById("searchQuery").dispatchEvent(new Event("input"))');await sleep(450);
  const bounds=await js('(()=>{let t=document.querySelector(".reader-toolbar").getBoundingClientRect(),s=document.getElementById("searchBar").getBoundingClientRect();return {bottom:t.bottom,top:s.top}})()');assert.ok(bounds.top>=bounds.bottom-1,'search must be below toolbar');
  await shot('search');await js('document.getElementById("searchQuery").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');assert.notEqual(await js('document.getElementById("searchCount").textContent'),'0 / 0');
  await click('#searchClose');assert.equal(await visible('#searchBar'),false);
  await js('document.querySelector(".reader-header").style.width="410px"');await shot('narrow');
  assert.equal(await js('(()=>{const h=document.querySelector(".reader-header"),t=h.querySelector(".reader-toolbar");return t.scrollWidth<=h.clientWidth})()'),true);
  await click('.reader-more summary');await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');assert.equal(await js('document.querySelector(".reader-more").open'),false);
  assert.deepEqual(errors,[]);
  console.log('PASS: reader toolbar, hidden search, overflow actions, search alignment/Enter, narrow layout and Escape; screenshots: '+dir);app.exit(0);
 }catch(e){console.error(e);console.error(errors);app.exit(1);}
});});setTimeout(()=>app.exit(1),30000).unref();require('../desktop/main.cjs');
