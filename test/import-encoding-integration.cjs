const {app,dialog,net}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../.reader-test/import-encoding-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
const file=path.join(dir,'编码测试.txt');let picked=[file];fs.writeFileSync(file,Buffer.from('c4e3bac3a3accac0bde7a3a1','hex'));dialog.showOpenDialog=async()=>({canceled:false,filePaths:picked});net.fetch=async()=>{throw Error('No network');};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const childProcess=require('node:child_process'),fork=childProcess.fork;
let interruptScan=false;
childProcess.fork=function(module,...args){
 const child=fork.call(this,module,...args);
 if(interruptScan&&module.endsWith('dedup-worker.cjs')){interruptScan=false;child.kill();}
 return child;
};
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),invoke=(a,p={})=>js(`hanama.invoke(${JSON.stringify(a)},${JSON.stringify(p)})`),until=async f=>{for(let i=0;i<180;i++){if(await f())return;await sleep(25);}throw Error('UI timeout');};
 try{
 await until(()=>js('document.getElementById("startupScreen").hidden'));
 await js('document.getElementById("importTop").click()');await until(()=>js('document.getElementById("importDialog").open'));
 assert.equal(await js('document.querySelector(".book-encoding-preview").textContent'),'你好，世界！');
 await js('document.querySelector("[data-file-encoding]").value="utf-8";document.querySelector("[data-file-encoding]").dispatchEvent(new Event("change"))');
 await until(()=>js('document.getElementById("bookImportFiles").textContent.includes("读取失败")'));
 assert.equal(await js('document.getElementById("confirmBookImport").disabled'),true);
 await js('document.querySelector("[data-file-encoding]").value="gb18030";document.querySelector("[data-file-encoding]").dispatchEvent(new Event("change"))');
 await until(()=>js('!document.getElementById("confirmBookImport").disabled'));
 assert.equal(await js('document.querySelector(".book-encoding-preview").textContent'),'你好，世界！');
 await js('document.getElementById("reviewImportDuplicates").click()');
 await until(()=>js('!!document.querySelector(".dedup-dialog[open]")'));
 assert.match(await js('document.querySelector(".dedup-dialog [data-count]").textContent'),/0 组/);
 await js('document.querySelector(".dedup-dialog [data-confirm]").click()');
 await until(()=>js('!document.getElementById("confirmBookImport").disabled'));
 await js('document.getElementById("confirmBookImport").click()');await until(()=>js('!document.getElementById("importDialog").open'));
 const state=await invoke('state');assert.equal(state.story.messages[0].text,'你好，世界！');assert.equal(state.story.sources[0].encoding,'gb18030');assert.equal(fs.readFileSync(file).toString('hex'),'c4e3bac3a3accac0bde7a3a1');
 const shared='雨后的街道逐渐安静。'.repeat(160),first=path.join(dir,'01.txt'),second=path.join(dir,'02.jsonl');
 const large='石桥上的积雪。'.repeat(60000);
 fs.writeFileSync(first,large+'\n'+shared);fs.writeFileSync(second,JSON.stringify({name:'正文',mes:shared+'\n新一章。'}));
 picked=[first,second];
 async function reviewMerge(mode){
  await js('document.getElementById("importTop").click()');
  await until(()=>js('document.getElementById("importDialog").open'));
  if(mode==='new'){
   interruptScan=true;
   await js('document.getElementById("reviewImportDuplicates").click()');
   await until(()=>js('!document.getElementById("reviewImportDuplicates").disabled && /退出|关闭|closed/i.test(document.getElementById("importDedupStatus").textContent)'));
   assert.equal(await js('document.getElementById("importDialog").open && !document.getElementById("confirmBookImport").disabled'),true);
  }
  await js(`document.getElementById("bookImportMode").value=${JSON.stringify(mode)};document.getElementById("bookImportMode").dispatchEvent(new Event("change",{bubbles:true}));document.getElementById("reviewImportDuplicates").click()`);
  await until(()=>js('!!document.querySelector(".dedup-dialog[open]")'));
  assert.equal(await js('document.querySelectorAll(".dedup-candidate").length'),1);
  assert.match(await js('document.querySelector(".dedup-candidate pre").textContent'),/…$/);
  await js('document.querySelector(".dedup-candidate input").click();document.querySelector(".dedup-dialog [data-confirm]").click()');
  await until(()=>js('!document.getElementById("confirmBookImport").disabled'));
  await js('document.getElementById("confirmBookImport").click()');
  await until(()=>js('!document.getElementById("importDialog").open'));
 }
 await reviewMerge('new');
 const merged=(await invoke('state')).story;
 assert.equal(merged.sources.length,2);assert.equal(merged.messages[1].dedupExcluded[0].to,shared.length+1);
 const third=path.join(dir,'03.txt');fs.writeFileSync(third,shared+'\n第三卷。');picked=[third];
 await reviewMerge('append');
 const appended=(await invoke('state')).story;assert.equal(appended.id,merged.id);assert.equal(appended.sources.length,3);
 assert.equal(appended.messages[2].dedupExcluded[0].to,shared.length+1);
 console.log('PASS: encoding, interrupted scan and retry in the same dialog, multi-file merge, positive dedup review, append and confirmed ranges.');app.exit(0);
 }catch(e){console.error(e,await js('["importDedupStatus","bookImportStatus","bookImportFiles"].map(id=>document.getElementById(id).textContent.slice(0,160))'));app.exit(1);}
 });});setTimeout(()=>app.exit(1),25000).unref();require('../desktop/main.cjs');
