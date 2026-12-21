const { app, net } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scratch = path.resolve(__dirname, '../.reader-test');
fs.mkdirSync(scratch, {recursive:true});
const profile = fs.mkdtempSync(path.join(scratch, 'original-appearance-'));
app.setPath('userData', profile);
const passages = [
  '阿禾来到车站，在长椅上等候。',
  '秋白穿着蓝色外套，走下站台。',
  '秋白换上白色衬衫，推开房门，阿禾正坐在里面。',
  '站台空无一人，只听到对讲机里秋白的声音。'
];
const knownPrompt = 'brown hair, hazel eyes, freckles, round glasses, 1.5::transparent background::, white background';
const knownNegative = 'facial scar';
const authorBrief = '银色短发，绿色眼睛，左眼下有一颗泪痣，不要眼镜。';
const newPrompt = 'silver hair, short hair, green eyes, mole under eye';
const suggestedNegative = 'glasses';
const approvedNegative = 'glasses, horns';
fs.writeFileSync(path.join(profile,'story.json'), JSON.stringify({
  story:{id:'train',title:'雾站来信',images:[],messages:passages.map((text,i)=>({id:'m'+i,name:'正文',text}))},
  rules:[], imageDirectory:path.join(profile,'images')
}));

const scans = [], scenes = [], renders = [], lookups = [];
let holdNextRender=false, finishRender, failNextRender=false, holdNextCompile=false, finishCompile;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64');
net.fetch = async (url, options={}) => {
  const {pathname, hostname} = new URL(url);
  if (hostname.endsWith('.wikipedia.org')) { lookups.push(url); return Response.json({query:{pages:{}}}); }
  if (pathname.endsWith('/user/data')) return Response.json({tier:2, anlas:1000});
  if (pathname.endsWith('/ai/generate-image')) {
    renders.push(JSON.parse(options.body));
    if(holdNextRender){
      holdNextRender=false;
      await new Promise(resolve=>{finishRender=resolve;});
      finishRender=null;
    }
    if(failNextRender){failNextRender=false;return Response.json({message:'synthetic trial failure'},{status:401});}
    return new Response(png, {headers:{'Content-Type':'image/png'}});
  }
  assert.equal(hostname, 'text.example.invalid');
  assert.ok(pathname.endsWith('/chat/completions'));
  const body = JSON.parse(options.body);
  const system = body.messages[0].content, user = body.messages.at(-1).content;
  let data;
  if (system.includes('小说角色档案整理员')) {
    const [{text,key}] = JSON.parse(user);
    assert.ok(passages.includes(text));
    scans.push(text);
    // Even if a later scan proposes another look, the accepted portrait must win.
    data = {characters:[{name:text===passages[0]?'阿禾':'秋白', appearance:'金发红瞳',
      prompt:'blonde hair, red eyes', identity:{status:'original'}, evidenceKey:key}]};
  } else if (system.includes('将用户提供的角色外貌设定转换')) {
    assert.equal(user, authorBrief);
    if(holdNextCompile){
      holdNextCompile=false;
      await new Promise(resolve=>{finishCompile=resolve;});
      finishCompile=null;
    }
    data = {prompt:newPrompt,negativePrompt:suggestedNegative,outfits:''};
  } else {
    assert.ok(system.includes('你是插画导演'));
    const index = passages.indexOf(user);
    assert.notEqual(index,-1);
    const catalog = JSON.parse(system.split('角色档案：').at(-1));
    const role = catalog.find(c=>c.name===(index===0?'青禾':'秋白'));
    assert.ok(role);
    scenes.push(index);
    const outfit = index===1?'blue coat':'white shirt';
    const castIds = index===2 ? [role.id,catalog.find(c=>c.name==='青禾').id] : [role.id];
    data = index===3
      ? {needsCharacters:false, characterIds:[], characterPresence:{[role.id]:'remote'}, prompt:'empty station, radio, no humans', negativePrompt:''}
      : {needsCharacters:true, characterIds:castIds, characterPresence:Object.fromEntries(castIds.map(id=>[id,'physical'])),
        characterOutfits:{[role.id]:outfit},characterOutfitActions:{[role.id]:'change'},
        characterActions:Object.fromEntries(castIds.map((id,i)=>[id, i===1?'sitting, reading':index===1?'stepping down, smiling':index===2?'pushing door, surprised':'waiting'])),
        prompt:'railway station, soft light, transparent background',negativePrompt:''};
  }
  return Response.json({choices:[{message:{content:JSON.stringify(data)}, finish_reason:'stop'}]});
};

async function run(win) {
  const web = win.webContents;
  const js = code=>web.executeJavaScript(code);
  const invoke = (action,args={})=>js('hanama.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');
  const click = id=>js('document.getElementById('+JSON.stringify(id)+').click()');
  const open = id=>js('document.getElementById('+JSON.stringify(id)+')?.open');
  const value = id=>js('document.getElementById('+JSON.stringify(id)+')?.value');
  const input = (id,text,type='input')=>js('(()=>{const field=document.getElementById('+JSON.stringify(id)+'); field.value='+JSON.stringify(text)+';field.dispatchEvent(new Event('+JSON.stringify(type)+',{bubbles:true}));})()');
  async function until(label,condition) {
    const end=Date.now()+12000;
    do { if(await condition())return; await new Promise(r=>setTimeout(r,40)); } while(Date.now()<end);
    const status=await js('document.querySelector("#reviewCharacterStatus")?.textContent || document.querySelector("#drawJobStatus")?.textContent');
    throw Error('等待超时：'+label+' · '+status);
  }
  async function mouse(selector) {
    const point=await js(`(async()=>{
      const el=document.querySelector(${JSON.stringify(selector)});
      if(!el||!el.getClientRects().length||el.disabled) throw Error('无法点击：'+${JSON.stringify(selector)});
      el.scrollIntoView({block:'center',behavior:'instant'});
      await new Promise(requestAnimationFrame);
      const rect=el.getBoundingClientRect();
      const x=Math.floor(rect.left+rect.width/2),y=Math.floor(rect.top+rect.height/2);
      const hit=document.elementFromPoint(x,y);
      if(!el.contains(hit))throw Error('目标被其他控件遮挡：'+el.outerHTML.slice(0,90)+'，命中 '+hit?.outerHTML.slice(0,100));
      return {x,y};
    })()`);
    web.sendInputEvent({type:'mouseMove',...point});
    for(const type of ['mouseDown','mouseUp'])web.sendInputEvent({type,...point,button:'left',clickCount:1});
  }
  async function quote(dialog,confirm){
    const button='#'+dialog+' [data-trial-'+(confirm?'confirm':'cancel')+']';
    await until('在角色窗口显示试画费用',()=>js(`!!document.querySelector(${JSON.stringify(button)})?.getClientRects().length`));
    assert.match(await js(`document.querySelector('#${dialog} [data-trial-quote]').textContent`),/Anlas/);
    await mouse(button);
  }
  await until('启动',()=>js('!!window.appShell && document.getElementById("startupScreen").hidden'));
  await invoke('settings.save',{baseUrl:'https://text.example.invalid/v1',model:'mock-text',drawing:{apiKey:'integration-token'}});
  await invoke('tags.configure',{enabled:false});
  await click('bookJobsNav');
  await until('在一键配图中直接设定角色',()=>js('document.querySelector("#setupCharacterLooks")?.getBoundingClientRect().width>0'));
  await click('setupCharacterLooks');
  assert.ok(await open('setupCharacterDialog'));
  await input('setupCharacterName','青禾');
  await input('setupCharacterAliases','阿禾');
  await input('setupCharacterPrompt',knownPrompt);
  await input('setupCharacterNegative',knownNegative);
  await click('saveSetupCharacter');
  await until('预建角色已保存',async()=>!(await open('setupCharacterDialog')) && (await invoke('state')).story.characters?.[0]?.prompt===knownPrompt);

  await input('bookCharacterReview','original-review','change');
  assert.equal(await value('bookCharacterReview'),'original-review');
  holdNextRender=true;
  await click('runDrawJob');
  await until('绘图任务正在生成第一张图',()=>!!finishRender);
  await mouse('#setupCharacterLooks');
  await until('后台任务期间打开外貌设定',()=>open('setupCharacterDialog'));
  finishRender();
  await until('后台产生待指认角色',async()=>(await invoke('state')).story.bookJobs?.draw?.pendingCharacters?.length>0);
  assert.equal(await open('characterReviewDialog'),false);
  await mouse('#setupCharacterName');
  await until('设定窗口仍能获得焦点',()=>js('document.activeElement.id==="setupCharacterName"'));
  await mouse('#setupCharacterDialog [data-close]');
  await until('新原创角色暂停',()=>open('characterReviewDialog'));
  assert.deepEqual(scenes,[0]);
  assert.equal(renders.length,1);
  assert.match(renders[0].parameters.v4_prompt.caption.char_captions[0].char_caption,/brown hair/);
  assert.doesNotMatch(renders[0].parameters.v4_prompt.caption.char_captions[0].char_caption,/transparent background|white background/);
  assert.doesNotMatch(renders[0].input,/transparent background/);
  assert.match(renders[0].input,/railway station/);
  assert.equal(renders[0].parameters.v4_negative_prompt.caption.char_captions[0].char_caption,knownNegative);
  const readJob=async()=>(await invoke('state')).story.bookJobs.draw;
  assert.equal((await readJob()).status,'paused');
  assert.equal((await readJob()).characterReviewMode,'original-review');
  assert.equal(await js('document.querySelector("#searchReviewCharacter").getClientRects().length'),0);
  await click('deferCharacterReview');
  await until('稍后处理',async()=>!(await open('characterReviewDialog')));
  const loaded = new Promise(resolve=>web.once('did-finish-load',resolve));
  web.reload();await loaded;
  await until('待定稿的角色在重新加载后仍等待',()=>open('characterReviewDialog'));
  await input('reviewCharacterAppearance',authorBrief);
  await click('compileReviewAppearance');
  await until('按中文外貌转换标签',async()=>await value('reviewCharacterPrompt')===newPrompt);
  assert.equal(await value('reviewCharacterNegative'), suggestedNegative);
  assert.equal(renders.length,1);
  if(process.argv.includes('--capture-guide')){
    await js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))');
    const rect=await js('(()=>{const d=document.getElementById("characterReviewDialog");d.scrollTop=0; const r=d.getBoundingClientRect();return {x:Math.floor(r.left),y:Math.floor(r.top),width:Math.ceil(r.width),height:Math.ceil(r.height)};})()');
    const shot=await web.capturePage(rect,{stayHidden:true,stayAwake:true});
    assert.ok(!shot.isEmpty());
    fs.writeFileSync(path.resolve(__dirname,'../docs/images/original-character-appearance.png'),shot.toPNG());
  }
  // Trying a portrait from the review dialog must never approve it or consume a book slot.
  await js("void (window.confirm=()=>{throw Error('试画窗口意外使用系统确认弹窗');})");
  await mouse('#reviewAppearancePreview');
  await quote('characterReviewDialog',false);
  await until('取消试画后恢复编辑',()=>js('!document.getElementById("confirmReviewCharacter").disabled'));
  assert.equal(renders.length,1);
  await click('reviewTransparentTrial');
  await mouse('#reviewAppearancePreview');
  await quote('characterReviewDialog',true);
  await until('试图只收入图库',async()=>{
    const s=await invoke('state');
    return !s.busy && s.gallery.some(p=>p.portraitDraft?.prompt===newPrompt && p.portraitDraft.negativePrompt===suggestedNegative);
  });
  assert.equal((await readJob()).status,'paused');
  assert.equal((await invoke('state')).story.images.length,1);
  assert.equal(renders.length,2);
  assert.match(renders[1].input,/silver hair/);
  assert.match(renders[1].input,/transparent background/);
  assert.doesNotMatch(renders[1].input,/simple background/);
  assert.doesNotMatch(renders[1].input,/glasses/);
  assert.match(renders[1].parameters.uc,/glasses/);
  await until('试图后可继续编辑',()=>js('!document.getElementById("confirmReviewCharacter").disabled'));
  assert.ok(await js('document.querySelector("#reviewAppearanceImage").getBoundingClientRect().height>0'));
  await input('reviewCharacterNegative',approvedNegative);
  assert.equal(await js('document.querySelector("#reviewAppearanceImage").getBoundingClientRect().height'),0);
  await click('compileReviewAppearance');
  await until('重新转换后保留手写负面',()=>js('!document.getElementById("compileReviewAppearance").disabled && document.getElementById("reviewCharacterStatus").textContent.includes("标签已填入")'));
  assert.equal(await value('reviewCharacterNegative'),approvedNegative);
  const approvedPrompt=newPrompt+', small earrings';
  holdNextCompile=true;
  await click('compileReviewAppearance');
  await until('已开始再次转换',()=>!!finishCompile);
  await input('reviewCharacterPrompt',approvedPrompt);
  await click('confirmReviewCharacter');
  finishCompile();
  await until('定稿后继续到结尾',async()=>{const state=await invoke('state');return !state.busy&&state.story.bookJobs.draw.status==='completed';});
  assert.equal(lookups.length,0);
  assert.deepEqual(scenes,[0,1,2,3]);
  assert.deepEqual(scans,passages);
  assert.equal(renders.length,5);
  const captions=renders.filter((_,i)=>i!==1).map(p=>p.parameters.v4_prompt.caption.char_captions.map(c=>c.char_caption));
  const storyRenders=renders.filter((_,i)=>i!==1);
  for(const payload of storyRenders){
    assert.doesNotMatch(payload.input,/transparent background|white background/);
    assert.ok(payload.parameters.v4_prompt.caption.char_captions.every(c=>!/transparent background|white background/.test(c.char_caption)));
  }
  const negatives=storyRenders.map(p=>p.parameters.v4_negative_prompt.caption.char_captions.map(c=>c.char_caption));
  assert.deepEqual(negatives,[[knownNegative],[approvedNegative],[approvedNegative,knownNegative],[]]);
  for(const p of storyRenders)assert.doesNotMatch(p.parameters.v4_negative_prompt.caption.base_caption,/glasses|horns|facial scar/);
  assert.equal(captions[0].length,1);
  assert.match(captions[1][0],/stepping down, smiling/);
  assert.match(captions[2][0],/pushing door, surprised/);
  assert.doesNotMatch(captions[2][0],/smiling|sitting|reading/);
  assert.match(captions[2][1],/sitting, reading/);
  assert.doesNotMatch(captions[2][1],/pushing door|surprised/);
  for(const index of [1,2]){
    assert.equal(captions[index].length,index===1?1:2);
    assert.match(captions[index][0],/silver hair/);
    assert.match(captions[index][0],/mole under eye/);
    assert.match(captions[index][0],/small earrings/);
    assert.doesNotMatch(captions[index][0],/blonde hair|red eyes/);
    assert.doesNotMatch(captions[index][0],/glasses|horns/);
  }
  assert.match(captions[2][1],/round glasses/);
  assert.match(captions[1][0],/blue coat/);
  assert.match(captions[2][0],/white shirt/);
  assert.deepEqual(captions[3],[]);
  const saved=JSON.parse(fs.readFileSync(path.join(profile,'story.json'),'utf8'));
  assert.equal(saved.story.characters.length,2);
  assert.equal(saved.story.characters.find(c=>c.name==='青禾').prompt,knownPrompt);
  const approved=saved.story.characters.find(c=>c.name==='秋白');
  assert.equal(approved.appearance,authorBrief);
  assert.equal(approved.prompt,approvedPrompt);
  assert.equal(approved.negativePrompt,approvedNegative);
  assert.equal(approved.autoCreated,false);
  assert.equal(saved.story.images.length,4);
  // Reopen the quick editor, test an unsaved negative edit, then explicitly clear it.
  const knownId=saved.story.characters.find(c=>c.name==='青禾').id;
  await click('bookJobsNav');
  await click('setupCharacterLooks');
  await input('setupCharacterSelect',knownId,'change');
  assert.equal(await value('setupCharacterNegative'),knownNegative);
  await input('setupCharacterNegative','face tattoo');
  await mouse('#setupAppearancePreview');
  await quote('setupCharacterDialog',true);
  await until('预设试画使用尚未保存的负面词',async()=>!(await invoke('state')).busy && renders.length===6 && await js('!document.getElementById("saveSetupCharacter").disabled'));
  assert.match(renders[5].parameters.negative_prompt,/face tattoo/);
  assert.doesNotMatch(renders[5].parameters.negative_prompt,/facial scar/);
  assert.doesNotMatch(renders[5].input,/face tattoo/);
  assert.match(renders[5].input,/transparent background/,'直接试画仍保留角色试图要求的透明背景');
  await mouse('#setupCharacterNegative');
  await until('试画后可用鼠标进入输入框',()=>js('document.activeElement.id==="setupCharacterNegative"'));
  await web.insertText(' retained');
  await until('试画结束后可继续打字',async()=>(await value('setupCharacterNegative')).includes('retained'));
  await input('setupCharacterNegative','');
  await mouse('#saveSetupCharacter');
  await until('清空负面词后已保存',async()=>!(await open('setupCharacterDialog')) && (await invoke('state')).story.characters.find(c=>c.id===knownId).negativePrompt==='');
  await click('setupCharacterLooks');
  await input('setupCharacterSelect',knownId,'change');
  assert.equal(await value('setupCharacterNegative'),'');
  await input('setupCharacterAppearance',authorBrief);
  await click('compileSetupAppearance');
  await until('重新编译只建议新负面词，保留上次手动清空',async()=>await value('setupCharacterPrompt')===newPrompt && await js('!document.getElementById("saveSetupCharacter").disabled'));
  assert.equal(await value('setupCharacterNegative'),'');
  await input('setupCharacterSelect',approved.id,'change');
  await mouse('#setupCharacterDialog [data-discard-confirm]');
  await until('换角后打开新档案',async()=>await value('setupCharacterNegative')===approvedNegative);
  assert.equal(await value('setupCharacterNegative'),approvedNegative);
  failNextRender=true;
  await input('setupCharacterPrompt','amber eyes, short hair');
  await mouse('#setupAppearancePreview');
  await quote('setupCharacterDialog',true);
  await until('试画失败后回到编辑状态',async()=>!failNextRender && !(await invoke('state')).busy &&
    (await js('document.querySelector("#setupCharacterDialog [data-status]").textContent')).includes('401'));
  assert.equal(await value('setupCharacterPrompt'),'amber eyes, short hair');
  await mouse('#setupCharacterAliases');
  await until('试画失败后能点击角色字段',()=>js('document.activeElement.id==="setupCharacterAliases"'));
  holdNextRender=true;
  await mouse('#setupAppearancePreview');
  await quote('setupCharacterDialog',true);
  await until('重新试画已提交',()=>!!finishRender);
  await mouse('#setupCharacterDialog [data-close]');
  await mouse('#setupCharacterDialog [data-discard-confirm]');
  await until('试画未返回时已离开外貌设定',async()=>!await open('setupCharacterDialog'));
  await mouse('#setupCharacterLooks');
  await until('试画尚在后台时可重新打开',()=>open('setupCharacterDialog'));
  await mouse('#setupCharacterName');
  await until('重开窗口可编辑',()=>js('document.activeElement.id==="setupCharacterName"'));
  await web.insertText('新草稿');
  finishRender();
  await until('旧试画已收入图库',async()=>!(await invoke('state')).busy);
  assert.equal(await value('setupCharacterName'),'新草稿');
  assert.equal(await js('document.querySelector("#setupAppearanceImage").getClientRects().length'),0);
  await mouse('#setupCharacterDialog [data-close]');
  await mouse('#setupCharacterDialog [data-discard-cancel]');
  assert.ok(await open('setupCharacterDialog'));
  assert.equal(await value('setupCharacterName'),'新草稿');
  await input('setupCharacterPrompt','braided black hair, green eyes');
  holdNextRender=true;
  await mouse('#setupAppearancePreview');
  await quote('setupCharacterDialog',true);
  await until('另一笔试画正在服务端等待',()=>!!finishRender);
  await mouse('#setupCharacterAliases');
  await until('出图期间可以输入',()=>js('document.activeElement.id==="setupCharacterAliases"'));
  await web.insertText('等图时修改');
  await mouse('#saveSetupCharacter');
  await until('试画仍在进行时可以提交编辑',async()=>(await invoke('state')).story.characters.some(
    c=>c.name==='新草稿'&&c.aliases==='等图时修改'));
  assert.ok(finishRender);
  finishRender();
  await until('后台试画收尾',async()=>!(await invoke('state')).busy);
  console.log('PASS: one-click setup and manual negative edits survive reopen and clear, portrait previews use draft negatives, Chinese tag conversion, separate positive/negative captions per visible character and an empty offscreen cast.');
}
app.once('browser-window-created',(_event,win)=>{
  win.hide();
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',()=>run(win).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);}));
});
setTimeout(()=>{console.error('原创外貌端到端测试超时');app.exit(1);},65000).unref();
require('../desktop/main.cjs');
