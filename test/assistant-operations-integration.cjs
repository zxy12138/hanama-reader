const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

// Run the installed app twice against the same synthetic library and model.
if (!process.versions.electron) {
  const scratch = path.resolve(__dirname, '../.reader-test');
  fs.mkdirSync(scratch, {recursive:true});
  const profile = fs.mkdtempSync(path.join(scratch, 'assistant-operations-'));
  const runtime = require('../scripts/shared-electron.cjs').resolveRuntime();
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  for (const phase of ['edit','reopen']) {
    const proc = spawnSync(runtime, [__filename, phase, profile, '--disable-renderer-accessibility', '--disable-gpu'], {
      env, windowsHide:true, timeout:45000, stdio:'inherit'
    });
    if (proc.error) throw proc.error;
    assert.equal(proc.status, 0, phase);
  }
  return;
}

const {app,net,dialog} = require('electron');
const [phase,profile] = process.argv.slice(2,4);
app.setPath('userData',profile);
const folder = path.join(profile, 'synthetic-folder-must-stay-local');
fs.mkdirSync(folder, {recursive:true});
dialog.showOpenDialog = async () => ({canceled:false, filePaths:[folder]});
const bookId = 'synthetic-cast', oldTitle = '海边', title = '七盏灯';
const names = ['阿岚','云夏','风遥','南舒','望星','栖月','澄明'];
const characters = names.map((name,i) => ({
  id:'cast-'+i, name, aliases:'船员'+(i+1), appearance:'原设定'+i,
  prompt:'old hair', negativePrompt:'', enabled:i!==6,
  referenceImageId:i===0?'portrait':'', strength:0.65, fidelity:0.7,
  wardrobe:[{id:'raincoat',name:'雨衣',prompt:'yellow raincoat'}], defaultOutfitId:'raincoat'
}));
const newFields = i => ({
  appearance:'银发，发尾系有'+(i+1)+'枚铜铃。', prompt:'silver hair, copper hair bell '+(i+1),
  negativePrompt:'missing bell, black hair'
});
const source = {id:bookId, title:oldTitle, characters, images:[],
  drawingStyle:{enabled:true,prompt:'ink drawing',negativePrompt:'old style tags'},
  messages:[{id:'m',name:'正文',text:'傍晚，七位船员在渡口相聚。'}]};
if (phase==='edit') {
  const other = {id:'another',title:'另一册',messages:[{id:'n',name:'正文',text:'来自另一册的保留正文'}],images:[]};
  const gallery = [{id:'portrait',storyId:bookId,caption:'角色定稿',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg=='}];
  fs.writeFileSync(path.join(profile,'story.json'),JSON.stringify({
    story:source,rules:[],gallery,imageDirectory:path.join(profile,'images'),archives:{[other.id]:{story:other,rules:[]}}
  }));
}

const tool = (name,args) => ({content:'',tool_calls:[{id:'op-'+(++callId),type:'function',
  function:{name,arguments:JSON.stringify(args)}}]});
let callId = 0, steps = [];
net.fetch = async(url,options) => {
  assert.equal(String(url), 'https://operations.example.invalid/v1/chat/completions');
  const body = JSON.parse(options.body);
  assert.ok(body.messages[0].content.includes('工作文件夹已授权'));
  assert.ok(!JSON.stringify(body).includes(path.basename(folder)), '不向模型自动发送本地授权路径');
  const tools = body.tools.map(x=>x.function.name);
  for (const name of ['read_character_profiles','update_character_profiles','list_books','rename_book','update_drawing_style']) {
    assert.ok(tools.includes(name),'model must receive the '+name+' schema');
  }
  const last = body.messages.at(-1);
  assert.ok(steps.length,'unexpected model request');
  const message = steps.shift()(last.role==='tool'?JSON.parse(last.content):last.content);
  return Response.json({choices:[{message:{role:'assistant',...message},finish_reason:message.tool_calls?'tool_calls':'stop'}]});
};

function checkProfiles(profiles) {
  assert.equal(profiles.length,characters.length);
  for (const [i,original] of characters.entries()) {
    const actual = profiles.find(c=>c.id===original.id);
    for (const [field,value] of Object.entries(newFields(i))) assert.equal(actual[field],value,field);
    assert.equal(actual.name,original.name);
    assert.equal(actual.aliases,original.aliases);
    assert.equal(actual.enabled,original.enabled);
    assert.equal(actual.referenceImageId,original.referenceImageId);
    assert.equal(actual.defaultOutfitId,original.defaultOutfitId);
    assert.equal(actual.wardrobe[0].prompt,'yellow raincoat');
  }
}

app.once('browser-window-created',(_event,win)=>{
  win.hide();
  win.webContents.setBackgroundThrottling(false);
  const invoke = (action,args={}) => win.webContents.executeJavaScript('hanama.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');
  async function chat(text,actions) {
    steps = actions;
    const result = await invoke('chat',{storyId:bookId,text,includeState:false});
    assert.equal(steps.length,0);
    return result;
  }
  win.webContents.once('did-finish-load', async()=>{
    try {
      if (phase==='edit') {
        await invoke('settings.save',{baseUrl:'https://operations.example.invalid/v1',model:'test'});
        await invoke('folder');
        let initialRevision;
        await chat('按我的要求统一这七位船员的外貌及正负提示词。',[
          ()=>tool('read_character_profiles',{details:true,limit:10}),
          result=>{
            assert.equal(result.storyId,bookId);
            assert.equal(result.profiles.length,7);
            initialRevision = result.revision;
            return tool('update_character_profiles',{storyId:result.storyId,revision:initialRevision,
              profiles:characters.map((c,i)=>({id:c.id,...newFields(i)}))});
          },
          result=>{assert.equal(result.updated,7);assert.equal(result.created,0);return {content:'七位角色均已保存。'};}
        ]);
        await chat('以旧版本覆盖第一位的外貌，检查冲突处理。',[
          ()=>tool('update_character_profiles',{storyId:bookId,revision:initialRevision,profiles:[{id:'cast-0',appearance:'旧版本覆盖'}]}),
          result=>{assert.ok(result.error,'a stale update must fail');return {content:'角色版本已变化。'};}
        ]);
        await chat('把本书改名为七盏灯。保持画风正面词，把负面词改为 photorealistic。',[
          ()=>tool('list_books',{}),
          result=>{
            const book=result.books.find(b=>b.storyId===bookId);
            assert.equal(book.title,oldTitle);
            assert.ok(!JSON.stringify(result).includes('来自另一册的保留正文'));
            return tool('rename_book',{storyId:book.storyId,expectedTitle:book.title,title});
          },
          result=>{assert.equal(result.title,title);return tool('update_drawing_style',{storyId:bookId,negativePrompt:'photorealistic'});},
          result=>{assert.ok(!result.error,result.error);return {content:'书名和画风已保存。'};}
        ]);
      } else {
        await chat('重新打开后，查一查七个人的正负提示词。',[
          ()=>tool('read_character_profiles',{details:true,limit:10}),
          result=>{
            assert.equal(result.profiles.length,7);
            for (const [i,c] of characters.entries()) {
              const actual=result.profiles.find(p=>p.id===c.id);
              assert.equal(actual.negativePrompt,newFields(i).negativePrompt);
              assert.equal(actual.prompt,newFields(i).prompt);
            }
            return {content:'已读到七份角色设定。'};
          }
        ]);
      }
      const state=await invoke('state');
      checkProfiles(state.story.characters);
      assert.equal(state.story.title,title);
      assert.deepEqual(state.story.drawingStyle,{enabled:true,prompt:'ink drawing',negativePrompt:'photorealistic'});
      if (phase==='reopen') {
        // Some providers choose one tool call per person instead of submitting a batch.
        const updateEach = characters.map((c,i) => result => {
          assert.equal(result.storyId,bookId,result.error);
          if (i===0) assert.equal(result.profiles.length,7);
          else assert.equal(result.updated,1);
          return tool('update_character_profiles',{storyId:bookId,revision:result.revision,
            profiles:[{id:c.id,aliases:c.aliases+'、'+c.name+'船长'}]});
        });
        const edited = await chat('逐个给七位船员添加“本名加船长”这个别名。',[
          ()=>tool('read_character_profiles',{limit:10}),
          ...updateEach,
          result=>{assert.equal(result.updated,1);return {content:'已逐个修改七名船员。'};}
        ]);
        assert.equal(edited.text,'已逐个修改七名船员。');
        assert.equal(edited.trace.filter(entry=>entry.tool==='update_character_profiles'&&entry.success).length,7);
        const current=(await invoke('state')).story.characters;
        for (const c of characters) assert.equal(current.find(p=>p.id===c.id).aliases,c.aliases+'、'+c.name+'船长');
      }
      const reply=await chat('今天我们聊写作。',[()=>({content:'可以聊聊人物的动机。'})]);
      assert.equal(reply.text,'可以聊聊人物的动机。');
      assert.deepEqual(reply.trace,[]);
      console.log('PASS assistant operations · '+phase);
      app.exit(0);
    } catch(error) {console.error(error);app.exit(1);}
  });
});
setTimeout(()=>{console.error('Timed out '+phase);app.exit(1);},40000).unref();
require('../desktop/main.cjs');
