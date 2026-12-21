const {app,net}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../.reader-test/settings-clear-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
const settingsFile=path.join(dir,'settings.json'), legacyPrompt='为自动配图输出标签', assistantPrompt='讨论故事时先简短回答';
fs.writeFileSync(settingsFile,JSON.stringify({globalPrompt:legacyPrompt,assistantEpoch:'old-chat-scope'}));
const epoch=()=>JSON.parse(fs.readFileSync(settingsFile,'utf8')).assistantEpoch;
net.fetch=async()=>{throw Error('No network expected');};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.on('browser-window-created',(_,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),invoke=(a,p={})=>js(`hanama.invoke(${JSON.stringify(a)},${JSON.stringify(p)})`),until=async f=>{for(let i=0;i<200;i++){if(await f())return;await sleep(25);}throw Error('timeout');};
 try{
  await until(()=>js('!!document.getElementById("settingsNav") && document.getElementById("startupScreen").hidden'));
  const legacy=(await invoke('state')).config;
  assert.equal(legacy.assistantRoundLimit,32);
  assert.equal(legacy.globalPrompt,legacyPrompt);assert.equal(legacy.assistantPrompt,'');assert.equal(epoch(),'old-chat-scope');
  await invoke('settings.save',{baseUrl:'https://example.invalid/v1',apiKey:'test-model-key',model:'test',drawing:{baseUrl:'https://image.novelai.net',apiKey:'test-drawing-key'}});
  await js('document.getElementById("settingsNav").click();window.confirm=()=>false;document.getElementById("clearNaiKey").checked=true;document.getElementById("saveSettings").click()');
  await until(()=>js('document.getElementById("settingsStatus").textContent.includes("已取消清除")'));
  let state=await invoke('state');assert.equal(state.drawing.hasKey,true);assert.equal(state.config.hasKey,true);
  await js('window.confirm=()=>true;document.getElementById("clearNaiKey").checked=true;document.getElementById("saveSettings").click()');
  await until(async()=>!(await invoke('state')).drawing.hasKey);
  state=await invoke('state');assert.equal(state.config.hasKey,true);
  const previousEpoch=epoch();
  assert.equal(await js('document.getElementById("globalPrompt").value'),legacyPrompt);
  assert.equal(await js('document.getElementById("assistantPrompt").value'),'');
  for(const provider of ['local','cloud']){
   await js(`(()=>{const picker=document.getElementById("modelProvider");picker.value=${JSON.stringify(provider)};picker.dispatchEvent(new Event("change"));})()`);
   assert.equal(await js('["globalPrompt","assistantPrompt","assistantRoundLimit"].every(id=>document.getElementById(id).getClientRects().length>0)'),true);
  }
  await js(`document.getElementById("assistantPrompt").value=${JSON.stringify(assistantPrompt)};document.getElementById("saveSettings").click()`);
  await until(async()=>(await invoke('state')).config.assistantPrompt===assistantPrompt);
  const chatEpoch=epoch();assert.notEqual(chatEpoch,previousEpoch);
  await js('document.getElementById("assistantRoundLimit").value=64;document.getElementById("saveSettings").click()');
  await until(async()=>(await invoke('state')).config.assistantRoundLimit===64);
  assert.equal(JSON.parse(fs.readFileSync(settingsFile,'utf8')).assistantRoundLimit,64);
  await js('document.getElementById("assistantRoundLimit").value=0;document.getElementById("saveSettings").click()');
  await until(()=>js('document.getElementById("settingsStatus").textContent.includes("1–128")'));
  assert.equal((await invoke('state')).config.assistantRoundLimit,64);
  const config=(await invoke('settings.save',{globalPrompt:'新的配图规则'})).config;
  assert.equal(config.assistantRoundLimit,64);
  assert.equal(config.baseUrl,'https://example.invalid/v1');assert.equal(config.model,'test');assert.equal(config.assistantPrompt,assistantPrompt);assert.equal(epoch(),chatEpoch);
  await invoke('settings.save',{assistantPrompt:''});assert.equal((await invoke('state')).config.globalPrompt,'新的配图规则');assert.notEqual(epoch(),chatEpoch);
  console.log('PASS: credential clear confirmation, separate visible chat and task settings, legacy default, partial writes and chat context scope.');app.exit(0);
 }catch(e){console.error(e);app.exit(1);}
});});setTimeout(()=>app.exit(1),20000).unref();require('../desktop/main.cjs');
