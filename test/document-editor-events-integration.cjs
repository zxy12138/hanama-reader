const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const profile=path.resolve(__dirname,'../.reader-test/editor-events-'+Date.now());
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
 const js=script=>win.webContents.executeJavaScript(script);
 try{
  await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<!doctype html><main id="reader"><div id="readingView"><div class="view-switch"></div></div></main><div id="selectionMenu"></div>'));
  await js(fs.readFileSync(path.join(__dirname,'../document-editor.js'),'utf8')+';void 0');
  await js(`window.story={id:'one',title:'第一本',messages:[{}]};window.calls=[];window.notes=[];
  window.data={one:{text:'十',title:'第一本',revision:'1'},two:{text:'雨',title:'第二本',revision:'1'}};
  window.hold=false;window.release=null;window.fail=false;
  window.editor=DocumentEditorUI.create({getState:()=>({story}),render:()=>{},notify:m=>notes.push(m),run:async(action,arg)=>{
   if(action==='document.read'){
    const current={...data[arg.storyId]};
    if(window.holdRead){holdRead=false;await new Promise(resolve=>window.releaseRead=resolve);}
    return current;
   }
   if(action==='document.saveDraftAs'){window.exported=arg;return {filePath:'草稿.txt',canceled:false};}
   if(action==='document.bindClean'){
    window.bindCalls=(window.bindCalls||0)+1;
    if(window.cancelBind)return {canceled:true};
    const doc=data[arg.storyId];if(arg.revision!==doc.revision)throw Error('绑定版本错误');
    doc.revision=String(1+Number(doc.revision));doc.isManuscript=doc.canRestore=true;
    doc.cleanFile=story.cleanFile={path:'测试净稿.txt'};
    return {...doc,canceled:false,filePath:doc.cleanFile.path};
   }
   if(action==='document.restore'){
    const doc=data[arg.storyId];if(!arg.confirm||arg.revision!==doc.revision)throw Error('恢复版本错误');
    doc.revision=String(1+Number(doc.revision));doc.text='转换前的净稿视图';
    doc.cleanFile=story.cleanFile=null;doc.canRestore=doc.isManuscript=false;return doc;
   }
   if(action==='document.save'){
    calls.push(arg);if(hold){hold=false;await new Promise(resolve=>release=resolve);}
    if(fail||arg.revision!==data[arg.storyId].revision)throw Error('版本有变化');
    data[arg.storyId]={...data[arg.storyId],text:arg.text,revision:String(1+Number(arg.revision))};
    return {revision:data[arg.storyId].revision};
   }
  }});
  window.inputText=(part,composing=false)=>{
   const field=document.getElementById('documentBody'),type=composing?'insertCompositionText':'insertText';
   field.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,data:part,inputType:type}));
   field.setRangeText(part,field.selectionStart,field.selectionEnd,'end');
   field.dispatchEvent(new InputEvent('input',{bubbles:true,data:part,inputType:type}));
  };
  editor.open('one')`);
  assert.equal(await js("hasDocumentDraft('one')"),false);
  await js("documentBody.dispatchEvent(new CompositionEvent('compositionstart'))");
  assert.equal(await js("hasDocumentDraft('one') && !hasDocumentDraft('two')"),true);
  assert.match(await js("flushDocumentEditor('one').then(()=>'',e=>e.message)"),/输入法/);
  await js("flushDocumentEditor('two')");
  await js("documentBody.dispatchEvent(new CompositionEvent('compositionend'))");
  await js(`documentBody.setSelectionRange(1,1);documentBody.dispatchEvent(new CompositionEvent('compositionstart'));inputText('一',true);`);
  await new Promise(r=>setTimeout(r,1000));assert.equal(await js('calls.length'),0);
  assert.equal(await js("flushDocumentEditor().then(()=>'',e=>e.message)"),'请先完成输入法选字，再保存书稿');
  await js("documentBody.dispatchEvent(new CompositionEvent('compositionend'));flushDocumentEditor('two')");
  assert.equal(await js("calls.length===0 && hasDocumentDraft('one')"),true);
  await js("flushDocumentEditor('one')");
  assert.equal(await js("hasDocumentDraft('one')"),false);
  assert.equal(await js('data.one.text'),'十一');
  await js("hold=true;inputText('月');window.firstSave=flushDocumentEditor();void 0");
  await js("inputText('的雨。');window.secondSave=flushDocumentEditor();release();Promise.all([firstSave,secondSave])");
  assert.deepEqual(await js('calls.map(item=>item.text)'),['十一','十一月','十一月的雨。']);
  assert.deepEqual(await js('calls.slice(1).map(item=>item.changes)'),[[{from:2,to:2,text:'月'}],[{from:3,to:3,text:'的雨。'}]]);
  await js("fail=true;inputText('草稿');story={id:'two',title:'第二本',messages:[{}]};editor.sync();editor.open('two')");
  assert.equal(await js('documentBody.value'),'十一月的雨。草稿');
  assert.equal(await js("editor.isEditing('one')"),true);
  assert.equal(await js("document.querySelector('.document-recovery').hidden"),false);
  await js("fail=false;editor.open('two')");
  assert.equal(await js('data.one.text'),'十一月的雨。草稿');assert.equal(await js('documentBody.value'),'雨');
  assert.equal(await js('data.two.revision'),'1');
  await js(`documentBody.focus();documentBody.setSelectionRange(1,1);
   data.two={...data.two,text:'雨停了',revision:'2'};story.contentRevision=2;editor.sync();`);
  assert.equal(await js('documentBody.value'),'雨停了');
  assert.equal(await js('document.activeElement===documentBody && documentBody.selectionStart===1'),true);
  await js(`window.holdRead=true;data.two={...data.two,text:'另一窗口的正文',revision:'3'};story.contentRevision=3;editor.sync();
   inputText('夜');releaseRead();`);
  assert.equal(await js('documentBody.value'),'雨夜停了');
  assert.equal(await js("flushDocumentEditor().then(()=>'',e=>e.message)"),'版本有变化');
  await js("document.querySelector('[data-save-draft]').click()");
  assert.equal(await js('exported.text'),'雨夜停了');
  assert.equal(await js('data.two.text'),'另一窗口的正文');
  await js("window.confirm=()=>true;document.querySelector('[data-reload]').click()");
  assert.equal(await js('documentBody.value'),'另一窗口的正文');
  assert.equal(await js("document.querySelector('.document-recovery').hidden"),true);
  await js("document.getElementById('closeDocumentEditor').click()");
  await js("window.cancelBind=true;document.getElementById('readerBindClean').click()");
  assert.equal(await js('document.getElementById("documentEditor").hidden'),true);
  await js("window.cancelBind=false;document.getElementById('readerBindClean').click()");
  assert.equal(await js('document.getElementById("documentEditor").hidden'),false);
  assert.match(await js('documentBindingStatus.textContent'),/自动同步至.*测试净稿/);
  assert.equal(await js('restoreDocumentVersion.hidden'),false);
  await js("story.cleanFile={path:'测试净稿.txt',issue:'外部修改'};editor.sync()");
  assert.match(await js('readerBindClean.textContent'),/同步已暂停/);
  assert.match(await js('documentBindingStatus.textContent'),/外部修改/);
  await js("editorBindClean.click()");
  assert.match(await js('documentBindingStatus.textContent'),/自动同步至/);
  await js("documentBody.setSelectionRange(0,0);inputText('续');flushDocumentEditor()");
  assert.equal(await js('data.two.text'),'续另一窗口的正文');
  await js("window.confirm=()=>false;restoreDocumentVersion.click()");
  assert.equal(await js('data.two.isManuscript'),true);
  await js("window.confirm=()=>true;restoreDocumentVersion.click()");
  assert.equal(await js('documentBody.value'),'转换前的净稿视图');
  assert.equal(await js('restoreDocumentVersion.hidden'),true);
  assert.match(await js('documentBindingStatus.textContent'),/当前显示净稿/);
  const interrupted=await js(`(async()=>{
   documentBody.setSelectionRange(0,0);hold=true;inputText('已确定');
   const save=flushDocumentEditor().catch(e=>e.message);
   const beforeChat=flushDocumentEditor('two').catch(e=>e.message);
   documentBody.dispatchEvent(new CompositionEvent('compositionstart'));inputText('未确定',true);
   release();
   return [await save,await beforeChat,data.two.text,documentBody.value];
  })()`);
  assert.match(interrupted[0],/输入法/);assert.match(interrupted[1],/输入法/);
  assert.equal(interrupted[2],'已确定转换前的净稿视图');
  assert.equal(interrupted[3],'已确定未确定转换前的净稿视图');
  console.log('PASS: clean manuscript binding, restore, IME, overlapping saves, cross-book drafts, external refresh and conflict rescue.');app.exit(0);
 }catch(error){console.error(error);app.exit(1);}
});
setTimeout(()=>app.exit(1),18000).unref();
