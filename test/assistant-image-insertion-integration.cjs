const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

if (!process.versions.electron) {
  const scratch = path.resolve(__dirname,'../.reader-test');
  fs.mkdirSync(scratch,{recursive:true});
  const profile = fs.mkdtempSync(path.join(scratch,'assistant-insert-'));
  const runtime = require('../scripts/shared-electron.cjs').resolveRuntime();
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  for (const phase of ['edit','reopen']) {
    const process = spawnSync(runtime,[__filename,phase,profile,'--disable-gpu','--disable-renderer-accessibility'],
      {env,windowsHide:true,stdio:'inherit',timeout:45000});
    if (process.error) throw process.error;
    assert.equal(process.status,0,phase);
  }
  return;
}

const {app,dialog,net} = require('electron');
const [phase,profile] = process.argv.slice(2,4);
app.setPath('userData',profile);
const storyId = 'test-harbor', imageId = 'ready-harbor';
const messages = [
  {id:'dock',name:'正文',text:'海风吹过码头。'},
  {id:'light',name:'正文',text:'岸上亮起了灯。'}
];
const characters = [...'甲乙丙丁戊己庚'].map((name,i)=>({id:'sailor-'+i,name:'船员'+name,prompt:'black hair'}));
const outsider={id:'lighthouse-keeper',name:'守塔人',prompt:'brown eyes'};
const hairColors = ['silver','red','blue','green','white','pink','purple'];
const portraits = characters.map((character,i)=>({
  id:character.id,prompt:hairColors[i]+' hair, amber eyes',negativePrompt:'glasses'
}));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==','base64');
if (phase==='edit') {
  const image = {id:imageId,caption:'海港夕照',pending:true,sourceStoryId:storyId,dataUrl:'data:image/png;base64,'+png.toString('base64')};
  fs.writeFileSync(path.join(profile,'story.json'),JSON.stringify({
    story:{id:storyId,title:'海港',messages,characters:[...characters,outsider],images:[]},rules:[],
    gallery:[image,{...image,id:'spare',caption:'未插入的灯塔图'},{...image,id:'other-gallery',sourceStoryId:'foreign',caption:'别的书的图片'}],
    imageDirectory:path.join(profile,'images')
  }));
}

const liveCalls = {generation:0, confirm:0, picker:0};
const drawings = [];
dialog.showMessageBox = async()=>{liveCalls.confirm++;return {response:0};};
dialog.showOpenDialog = async()=>{liveCalls.picker++;return {canceled:true,filePaths:[]};};
let steps = [], callId = 0, testAssertion;
const tool = (name,args)=>({content:'',tool_calls:[{id:'step-'+(++callId),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const finish = text=>({content:text});
const newPicture = {afterId:'dock',prompt:'empty harbor at dawn, no humans',negativePrompt:'blurry',characterIds:[],referenceCharacterId:''};
const place = placements=>tool('insert_gallery_images',{storyId,placements});
net.fetch = async(url,options)=>{
  const endpoint = new URL(url);
  if (endpoint.pathname==='/user/data') return Response.json({tier:2,anlas:1000});
  if (endpoint.pathname==='/ai/generate-image') {
    liveCalls.generation++;
    drawings.push(JSON.parse(options.body));
    return new Response(png,{headers:{'content-type':'image/png'}});
  }
  assert.equal(String(url),'https://assistant-images.example.invalid/v1/chat/completions');
  const body=JSON.parse(options.body), last=body.messages.at(-1);
  assert.ok(steps.length,'unexpected extra model request');
  let message;
  try{message=steps.shift()(last.role==='tool'?JSON.parse(last.content):last.content,body);}
  catch(error){testAssertion=error;throw error;}
  return Response.json({choices:[{message:{role:'assistant',...message},finish_reason:message.tool_calls?'tool_calls':'stop'}]});
};

app.once('browser-window-created',(_event,win)=>{
  win.hide();win.webContents.setBackgroundThrottling(false);
  const js=script=>win.webContents.executeJavaScript(script);
  const invoke=(action,args={})=>js('hanama.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');
  async function chat(text,actions) {
    steps=[...actions];
    const result=await invoke('chat',{storyId,text,includeState:false});
    if(testAssertion)throw testAssertion;
    assert.equal(steps.length,0,'the assistant should finish with its response to the user. Actual reply: '+result.text);
    return result;
  }
  async function verifyBook(){
    const state=await invoke('state');
    const gallery=state.gallery.filter(image=>image.portraitDraft?.characterId);
    assert.equal(gallery.length,portraits.length,'one portrait per character should be available in the gallery');
    for(const expected of portraits){
      const portrait=gallery.find(image=>image.portraitDraft.characterId===expected.id);
      assert.ok(portrait,expected.id);
      assert.equal(portrait.sourceStoryId,storyId);
      assert.equal(portrait.portraitDraft.prompt,expected.prompt);
      assert.equal(portrait.portraitDraft.negativePrompt,expected.negativePrompt);
      assert.ok(!state.story.images.some(image=>image.id===portrait.id),'portraits belong in the gallery only');
    }
    const pictures=state.story.images.filter(image=>!image.deletedAt&&!image.pending);
    assert.equal(pictures.length,2,'both images belong in the manuscript exactly once');
    const existing=pictures.find(image=>image.id===imageId);
    assert.equal(existing.afterId,'light');
    assert.equal(existing.offset,messages[1].text.length,'place at the end of the second paragraph');
    assert.equal(pictures.find(image=>image.id!==imageId).afterId,'dock');
    await js("document.dispatchEvent(new Event('hanama:open-gallery'))");
    const expectedIds=JSON.stringify(gallery.map(image=>image.id));
    for(let i=0;i<100;i++){
      const visible=await js(`document.querySelectorAll('.story-picture').length===2 &&
        ${expectedIds}.every(id=>Array.from(document.querySelectorAll('#galleryGrid .gallery-card')).some(card=>card.dataset.galleryId===id))`);
      if(visible)return;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.fail('the reader should show its two illustrations and the gallery should list all seven portraits');
  }
  win.webContents.once('did-finish-load',async()=>{
    try{
      if(phase==='edit'){
        await invoke('settings.save',{baseUrl:'https://assistant-images.example.invalid/v1',model:'synthetic',drawing:{apiKey:'mock-image-key'}});
        await chat('把图库里已经画好的海港图插入第二段，不要重新生成。',[
          ()=>tool('generate_illustration',newPicture),
          result=>{assert.ok(result.error,'a mistaken generate request must not draw a new copy');return tool('insert_image',{afterId:'light'});},
          result=>{assert.ok(result.error,'a mistaken file-import request must not open a picker');return tool('list_gallery_images',{});},
          result=>{
            assert.ok(result.images.some(image=>image.imageId===imageId));
            assert.ok(!result.images.some(image=>image.imageId==='other-gallery'));
            assert.ok(!JSON.stringify(result).includes('base64'));
            return tool('read_chapter_anchors',{paragraphs:[2]});
          },
          result=>{
            const [{anchorId}]=result.anchors;
            return tool('insert_gallery_images',{storyId,revision:result.revision,placements:[{imageId,anchorId}]});
          },
          result=>{assert.equal(result.inserted,1,result.error);return place([{imageId,afterId:'light'}]);},
          result=>{assert.equal(result.alreadyInserted,1,result.error);return finish('海港图已插入第二段。');}
        ]);
        assert.deepEqual(liveCalls,{generation:0,confirm:0,picker:0});
        await chat('把图库的图插到指定位置，检查目标不存在时的处理。',[
          ()=>place([{imageId:'spare',afterId:'missing'}]),
          result=>{assert.ok(result.error,'an invalid message must not silently fall back to the last paragraph');return place([{imageId:'other-gallery',afterId:'light'}]);},
          result=>{assert.ok(result.error);return finish('未更改正文。');}
        ]);
        let generatedId;
        const edits = characters.map((c,i)=>result=>{
          if(i)assert.equal(result.updated,1,result.error);
          return tool('update_character_profiles',{storyId,revision:result.revision,profiles:[{id:c.id,appearance:'角色标记'+i}]});
        });
        const final='七份档案已保存，新画的海港图也已插入。';
        const outcome=await chat('先逐个更新七位角色的档案，再生成一张新的海港插图并插入正文第一段。',[
          ()=>tool('read_character_profiles',{}),...edits,
          result=>{assert.equal(result.updated,1,result.error);return tool('inspect_book',{section:'overview'});},
          result=>{assert.equal(result.imageCount,1);return tool('get_drawing_style',{});},
          result=>{assert.equal(result.storyId,storyId);return tool('generate_illustration',newPicture);},
          result=>{
            assert.equal(result.inserted,true,result.error);
            generatedId=result.imageId;
            return tool('generate_illustration',newPicture);
          },
          result=>{assert.equal(result.imageId,generatedId,'a repeated generation must reuse the successful receipt');return finish(final);}
        ]);
        assert.equal(outcome.text,final,'the generation receipt should reach the model for its final reply');
        assert.deepEqual(liveCalls,{generation:1,confirm:0,picker:0});

        await chat('先帮这七位船员写好各自的立绘提示词，这一步只保存提示词。',[
          ()=>tool('generate_character_portrait',{characterId:characters[0].id}),
          result=>{assert.ok(result.error,'prompt preparation must not authorize drawing');return tool('read_character_profiles',{query:'船员'});},
          result=>tool('update_character_profiles',{storyId,revision:result.revision,profiles:portraits}),
          result=>{assert.equal(result.updated,portraits.length,result.error);return finish('七位船员的立绘提示词已分别保存。');}
        ]);
        assert.equal(liveCalls.generation,1,'writing prompts must not submit any image request');

        const draw=character=>tool('generate_character_portrait',{characterId:character.id});
        const portraitIds=[];
        function checkPortrait(result,i){
          assert.equal(result.characterId,characters[i].id,result.error);
          assert.equal(result.characterName,characters[i].name);
          assert.equal(result.galleryOnly,true);
          assert.equal(result.inserted,false);
          assert.ok(result.imageId);
          return result.imageId;
        }
        const followup='七张角色立绘已存入本书图库。';
        const portraitTurn=await chat('把这些立绘画出来，让我在图库里看到。',[
          ()=>tool('generate_illustration',newPicture),
          result=>{assert.ok(result.error,'a gallery-only request must reject a manuscript drawing');return place([{imageId:'spare',afterId:'dock'}]);},
          result=>{assert.ok(result.error,'a portrait request must not insert an existing image either');return draw(characters[0]);},
          result=>{portraitIds.push(checkPortrait(result,0));return draw(characters[0]);},
          result=>{assert.equal(checkPortrait(result,0),portraitIds[0],'repeated calls should reuse this portrait');return finish('立绘全都画好了。');},
          (_result,body)=>{
            assert.ok(body.messages[0].content.includes(characters[1].id));
            return draw(characters[1]);
          },
          ...characters.slice(1).map((character,index)=>result=>{
            const i=index+1;
            portraitIds.push(checkPortrait(result,i));
            return i+1<characters.length?draw(characters[i+1]):draw(outsider);
          }),
          result=>{assert.ok(result.error,'the lighthouse keeper was not among the seven characters');return finish(followup);}
        ]);
        assert.equal(portraitTurn.text,followup);
        assert.equal(new Set(portraitIds).size,portraits.length);
        assert.deepEqual(liveCalls,{generation:1+portraits.length,confirm:0,picker:0});
        for(const [index,portrait] of portraits.entries()){
          assert.ok(JSON.stringify(drawings[index+1]).includes(portrait.prompt),'the image service must receive the corresponding saved appearance');
          assert.ok(JSON.stringify(drawings[index+1]).includes(portrait.negativePrompt));
        }
      }
      await verifyBook();
      if(phase==='reopen')assert.deepEqual(liveCalls,{generation:0,confirm:0,picker:0});
      console.log('PASS assistant manuscript illustrations and seven gallery-only character portraits · '+phase);
      app.exit(0);
    }catch(e){console.error(e);app.exit(1);}
  });
});
setTimeout(()=>{console.error('Assistant image test timed out · '+phase);app.exit(1);},40000).unref();
require('../desktop/main.cjs');
