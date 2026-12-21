const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {app,net,BrowserWindow}=require('electron');
const {WorkspaceStore}=require('../desktop/workspace-store.cjs');

const scratch=path.resolve(__dirname,'../.reader-test');
fs.mkdirSync(scratch,{recursive:true});
const profile=fs.mkdtempSync(path.join(scratch,'assistant-composer-'));
app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'story.json'),JSON.stringify({
  story:{id:'test',title:'雨天',messages:[{id:'m',text:'门前下着细雨。'}],images:[]},rules:[]
}));

// A plain assistant answer is already durable in its own transcript. A delayed
// library checkpoint must not hold its input or next message hostage.
let checkpointGate;
const save=WorkspaceStore.prototype.save;
WorkspaceStore.prototype.save=async function(...args){
  if(checkpointGate)await checkpointGate;
  return save.apply(this,args);
};
const requests=[];
let finishCleanup;
net.fetch=async(url,options)=>{
  assert.equal(String(url),'https://assistant.example.invalid/v1/chat/completions');
  const body=JSON.parse(options.body),last=body.messages.at(-1);
  if(body.messages[0].content.includes('小说排版清理员')){
    return new Promise(resolve=>{finishCleanup=()=>resolve(response(JSON.stringify({remove:[]})));});
  }
  return new Promise(resolve=>requests.push({text:last.content,resolve}));
};
const response=text=>Response.json({choices:[{message:{role:'assistant',content:text},finish_reason:'stop'}]});

async function until(predicate,label){
  const deadline=Date.now()+6000;
  while(Date.now()<deadline){
    if(await predicate())return;
    await delay(25);
  }
  assert.fail('等待超时：'+label);
}
function controls(win){
  const js=source=>win.webContents.executeJavaScript(source);
  return {
    js,
    invoke:(name,args={})=>js('hanama.invoke('+JSON.stringify(name)+','+JSON.stringify(args)+')'),
    async type(text,{focus=true}={}){
      if(focus)await js('document.querySelector("#chatInput").focus()');
      assert.equal(await js(`(() => {
        const input=document.querySelector('#chatInput');
        return input===document.activeElement&&!input.disabled&&!input.readOnly&&!!input.getClientRects().length;
      })()`),true,'当前窗口的助手输入框应能接受文字');
      await win.webContents.insertText(text);
      await until(()=>js('document.querySelector("#chatInput").value==='+JSON.stringify(text)),'键盘输入 '+text);
    },
    value:()=>js('document.querySelector("#chatInput").value'),
    send:()=>js('(() => {const button=document.querySelector("#sendChat");button.focus();button.click();})()'),
    canSend:()=>js('!document.querySelector("#sendChat").disabled'),
    shows:text=>js('document.querySelector("#chatLog").textContent.includes('+JSON.stringify(text)+')')
  };
}

app.once('browser-window-created',(_,win)=>{
  win.hide();
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',async()=>{
    const main=controls(win);
    try{
      await until(()=>main.js('!!window.appShell&&document.querySelector("#startupScreen").hidden'),'工作台启动');
      await main.invoke('settings.save',{baseUrl:'https://assistant.example.invalid/v1',model:'mock'});
      await main.js('document.querySelector("#assistantNav").click()');
      await main.type('第一条');
      await until(main.canSend,'首次可发送');await main.send();
      await until(()=>requests.length===1,'第一条已提交');
      await main.type('第二条',{focus:false});
      assert.equal(await main.canSend(),false,'已有请求时保留草稿，避免重复发送');
      let releaseCheckpoint;
      checkpointGate=new Promise(resolve=>{releaseCheckpoint=resolve;});
      try{
        requests[0].resolve(response('第一条已答复'));
        await until(()=>main.shows('第一条已答复'),'已呈现第一条答复');
        await until(main.canSend,'第一条答复出现后可以继续发送');
        assert.equal(await main.value(),'第二条');
        await main.send();
        await until(()=>requests.length===2,'后续消息可在书架慢保存期间提交');
      }finally{checkpointGate=null;releaseCheckpoint();}

      // Open a second real renderer while the main window awaits its answer.
      await main.invoke('panel.open',{id:'assistant'});
      const child=BrowserWindow.getAllWindows().find(other=>other!==win);
      child.webContents.setBackgroundThrottling(false);
      const detached=controls(child);
      await until(()=>detached.js('!!document.querySelector(".native-pane #chatInput")&&document.querySelector("#startupScreen").hidden'),'独立助手已载入');
      await detached.type('第三条');
      await until(async()=>(await main.invoke('chat.draft',{storyId:'test'})).text==='第三条','独立窗口草稿已同步');
      requests[1].resolve(Response.json({error:{message:'模拟凭据错误'}},{status:401}));
      await until(()=>detached.shows('401'),'独立窗口显示服务错误');
      await until(detached.canSend,'独立窗口失败后可以继续发送');
      assert.equal(await detached.value(),'第三条','上轮的失败不得覆盖新草稿');
      const cleanup=main.invoke('bookJob.run',{storyId:'test',kind:'clean'}).then(()=>null,error=>error);
      await until(()=>!!finishCleanup,'同一本书的后台整理已开始');
      await detached.send();
      await until(()=>requests.length===3,'后台整理运行时独立助手仍能发送');
      requests[2].resolve(response('第三条已答复'));
      await until(()=>detached.shows('第三条已答复'),'独立窗口显示最后回复');
      await detached.type('未发送草稿',{focus:false});
      await until(detached.canSend,'独立窗口回复后可继续');
      finishCleanup();
      assert.equal(await cleanup,null,'关闭聊天回合不会中断后台整理');
      await until(async()=>(await detached.value())==='未发送草稿','后台完成后仍保留草稿');
      assert.deepEqual(requests.map(r=>r.text),['第一条','第二条','第三条']);
      const history=await detached.invoke('chat.history',{storyId:'test'});
      assert.equal(history.turns.length,3);
      assert.equal(history.turns.some(t=>t.pending),false);
      console.log('PASS: real typing while waiting, immediate follow-up during slow storage, draft retention after errors, and detached conversation during background cleanup.');
      app.exit(0);
    }catch(error){console.error(error);app.exit(1);}
  });
});
setTimeout(()=>{console.error('Assistant composer test timed out');app.exit(1);},45000).unref();
require('../desktop/main.cjs');
