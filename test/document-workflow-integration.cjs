const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');

const parent=path.resolve(__dirname,'../.reader-test');
if(!process.versions.electron){
 fs.mkdirSync(parent,{recursive:true});
 const profile=fs.mkdtempSync(path.join(parent,'document-workflow-'));
 for(const phase of ['edit','reopen']){
  const args=[require.resolve('../scripts/shared-electron.cjs'),__filename,'--phase',phase,'--profile',profile,'--disable-gpu','--disable-renderer-accessibility'];
  if(process.argv.includes('--capture-guide'))args.push('--capture-guide');
  const result=spawnSync(process.execPath,args,{stdio:'inherit',timeout:55000,windowsHide:true});
  if(result.status!==0){if(result.error)console.error(result.error);process.exitCode=1;break;}
 }
 return;
}
const {app,dialog,net}=require('electron');
const profile=process.argv[process.argv.indexOf('--profile')+1],reopened=process.argv.includes('reopen');
app.setPath('userData',profile);
const source=path.join(profile,'纸船.jsonl'),output=path.join(profile,'手稿.txt');
const bound=path.join(profile,'同步净稿.txt');let destination=output;
const sourceText=['清晨，下着雨。','河岸边有一艘纸船。','我打开了信。'].map((mes,i)=>JSON.stringify({name:['林','安','林'][i],mes})).join('\n');
const edited='清晨，河岸边有一盏灯。\n\n我打开了信。';
const ending='\n信上画着一颗星。';
if(!reopened)fs.writeFileSync(source,sourceText);
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});
dialog.showSaveDialog=async()=>({canceled:false,filePath:destination});
net.fetch=async()=>{throw Error('unexpected network request');};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.on('browser-window-created',(_,win)=>{
 const web=win.webContents;
 win.hide();web.setBackgroundThrottling(false);
 const js=code=>web.executeJavaScript(code);
 const until=async(check,label)=>{
  for(let i=0;i<250;i++){if(await check())return;await sleep(30);}
  throw Error('timeout: '+label);
 };
 web.once('did-finish-load',async()=>{
  try{
   await until(()=>js('document.getElementById("startupScreen").hidden && !!document.getElementById("editDocument")'),'startup');
   if(reopened){
    await js('document.getElementById("editDocument").click()');
    await until(()=>js('!document.getElementById("documentEditor").hidden'),'reopen');
    assert.equal(await js('document.getElementById("documentBody").value'),edited+ending);
    assert.equal(fs.readFileSync(bound,'utf8'),edited+ending);
    await js('var field=document.getElementById("documentBody");field.focus();field.setSelectionRange(field.textLength,field.textLength)');
    await web.insertText('次日。');
    await until(()=>fs.readFileSync(bound,'utf8')===edited+ending+'次日。','sync after restart');
    console.log('PASS: saved manuscript and bound TXT reopen and continue syncing after the source moves.');
    app.exit(0);return;
   }
   await js('document.getElementById("importTop").click()');
   await until(()=>js('document.getElementById("importDialog").open'),'import dialog');
   await js('document.getElementById("confirmBookImport").click()');
   await until(()=>js('!document.getElementById("documentEditor").hidden'),'editor opened after import');
   const rect=await js(`(()=>{const e=document.getElementById('documentBody'),r=e.getBoundingClientRect();return {width:r.width,height:r.height,visible:document.elementFromPoint(r.left+15,r.top+15)===e};})()`);
   assert.ok(rect.visible&&rect.width>160&&rect.height>60,'editable paper must be visible and clickable: '+JSON.stringify(rect));
   if(process.argv.includes('--capture-guide')){
    const crop=await js(`(()=>{const r=document.getElementById('documentEditor').getBoundingClientRect(),x=Math.max(0,Math.ceil(r.left)),y=Math.max(0,Math.ceil(r.top));return {x,y,width:Math.floor(Math.min(innerWidth,r.right))-x,height:Math.floor(Math.min(innerHeight,r.bottom))-y};})()`);
    await web.capturePage(crop,{stayHidden:true,stayAwake:true});
    await sleep(350);
    const screenshot=await web.capturePage(crop,{stayHidden:true,stayAwake:true});
    fs.writeFileSync(path.resolve(__dirname,'../docs/images/document-editor.png'),screenshot.toPNG());
   }
   assert.equal(await js('document.getElementById("documentBody").value'),'清晨，下着雨。\n河岸边有一艘纸船。\n我打开了信。');
   await js('document.getElementById("documentBody").select()');
   await web.insertText(edited);
   await until(()=>js('document.querySelector("#documentEditor [data-status]").textContent==="已保存到本机"'),'autosave');
   await js('document.execCommand("undo")');
   assert.match(await js('document.getElementById("documentBody").value'),/纸船/);
   await js('document.execCommand("redo")');
   assert.equal(await js('document.getElementById("documentBody").value'),edited);
   await js('document.getElementById("documentSaveAs").click()');
   await until(()=>fs.existsSync(output)&&fs.readFileSync(output,'utf8')===edited,'save as');
   assert.equal(fs.readFileSync(source,'utf8'),sourceText);
   fs.renameSync(source,source+'.moved');
   await until(()=>js('!document.getElementById("documentBody").readOnly'),'export completed');
   destination=bound;await js('document.getElementById("editorBindClean").click()');
   await until(()=>fs.existsSync(bound)&&js('!document.getElementById("editorBindClean").disabled'),'bind before close');
   await js('var field=document.getElementById("documentBody");field.focus();field.setSelectionRange(field.textLength,field.textLength)');
   await web.insertText(ending);
   win.once('closed',()=>app.exit(0));
   win.close();
  }catch(error){console.error(error);app.exit(1);}
 });
});
setTimeout(()=>{console.error('document workflow timed out');app.exit(1);},45000).unref();
require('../desktop/main.cjs');
