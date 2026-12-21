// Verify the captions sent by the desktop app, without access to a real book or image service.
const {app,net}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const profile=path.resolve(__dirname,'../.reader-test/multi-character-actions-'+Date.now());
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
const characters=[
 {id:'a',name:'青禾',prompt:'black hair',enabled:true},
 {id:'b',name:'秋岚',prompt:'silver hair, arms crossed',enabled:true,defaultOutfitId:'coat',
  wardrobe:[{id:'coat',name:'外套',prompt:'blue coat, looking at viewer'}]}
];
const story={id:'poses',title:'换位练习',characters,images:[],messages:[
 {id:'m1',text:'青禾坐在长椅上，秋岚朝她挥手。'},{id:'m2',text:'秋岚坐下，青禾向她挥手。'}
]};
fs.writeFileSync(path.join(profile,'story.json'),JSON.stringify({story,rules:[]}));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==','base64');
let sceneCalls=0;
const sent=[];
net.fetch=async(url,options={})=>{
 if(url.endsWith('/chat/completions')){
  const request=JSON.parse(options.body);
  let answer;
  if(request.messages[0].content.includes('角色档案整理员'))answer={characters:[]};
  else{
   sceneCalls++;
   const first=sent.length===0;
   const characterActions=first?{a:'sitting',b:'waving'}:{b:'sitting',a:'waving'};
   if(sceneCalls===1)delete characterActions.b;
   answer={prompt:'park, bench',negativePrompt:'',needsCharacters:true,characterIds:first?['a','b']:['b','a'],
    characterPresence:{a:'physical',b:'physical'},characterOutfitIds:{b:'coat'},characterActions};
  }
  return Response.json({choices:[{message:{content:JSON.stringify(answer)},finish_reason:'stop'}]});
 }
 if(url.endsWith('/user/data'))return Response.json({tier:2,anlas:1000});
 if(url.endsWith('/ai/generate-image')){
  sent.push(JSON.parse(options.body).parameters.v4_prompt.caption.char_captions.map(c=>c.char_caption));
  return new Response(png);
 }
 throw Error('Unexpected test URL: '+url);
};
app.once('browser-window-created',(_,win)=>{
 win.hide();
 win.webContents.once('did-finish-load',async()=>{
  const invoke=(name,args)=>win.webContents.executeJavaScript(`hanama.invoke(${JSON.stringify(name)},${JSON.stringify(args)})`);
  try{
   await invoke('settings.save',{baseUrl:'https://test.invalid/v1',apiKey:'test',model:'mock',drawing:{apiKey:'test'}});
   const state=await invoke('bookJob.run',{storyId:story.id,kind:'draw',group:'paragraph',characterReviewMode:'original',autoCharacters:true});
   assert.equal(state.story.bookJobs.draw.status,'completed');
   assert.equal(sceneCalls,3,'repair the missing second action before submitting either picture');
   assert.deepEqual(sent,[['black hair, sitting','silver hair, blue coat, waving'],['silver hair, blue coat, sitting','black hair, waving']]);
   for(const [index,image] of state.story.images.entries()){
    assert.deepEqual(image.characterSnapshots.map(c=>[c.id,c.sceneAction]),index===0?[['a','sitting'],['b','waving']]:[['b','sitting'],['a','waving']]);
   }
   assert.equal(state.story.images.length,2);
   assert.deepEqual(state.story.characters[1].wardrobe,characters[1].wardrobe);
   console.log('PASS: two-actor scenes repair a missing action and swap captions by ID without carrying a portrait pose.');
   app.exit(0);
  }catch(error){console.error(error);app.exit(1);}
 });
});
setTimeout(()=>{console.error('Multi-character scene test timed out');app.exit(1);},30000).unref();
require('../desktop/main.cjs');
