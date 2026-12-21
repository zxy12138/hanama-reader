const {randomUUID}=require('node:crypto');
const wardrobe=require('./character-wardrobe.cjs');
const {stableRoleTags,cleanBackdropNegatives}=require('./character-action.cjs');
function profile(input,previous){
 const text=(key,max,required=false,fallback='')=>{const v=String(input[key]??fallback).trim();if(v.length>max||required&&!v)throw Error(`角色${key}需填写且不超过 ${max} 字`);return v;};
 const number=(key,fallback)=>{const n=Number(input[key]??fallback);if(!Number.isFinite(n)||n<0||n>1)throw Error('参考强度与保真度需为 0–1');return n;};
 const negativePrompt=text('negativePrompt',2000,false,previous?.negativePrompt??'');
 const manual=typeof input.negativePromptManual==='boolean'?input.negativePromptManual:
  previous&&input.negativePrompt!==undefined&&negativePrompt!==(previous.negativePrompt||'')?true:previous?.negativePromptManual;
 return {identity:require('./character-identity.cjs').normalize(input.identity===undefined?previous?.identity:input.identity),...wardrobe.normalize(input,previous),id:previous?.id||randomUUID(),name:text('name',80,true),aliases:text('aliases',300),appearance:text('appearance',3000),prompt:text('prompt',4000,true),outfits:input.outfits===undefined?previous?.outfits||'':text('outfits',3000),negativePrompt,...(typeof manual==='boolean'?{negativePromptManual:manual}:{}),referenceImageId:text('referenceImageId',100),strength:number('strength',.8),fidelity:number('fidelity',.8),enabled:input.enabled!==false,updatedAt:Date.now()};
}
function select(story,ids=[]){
 if(!Array.isArray(ids)||ids.length>22||ids.some(id=>typeof id!=='string'))throw Error('本张图角色列表无效，最多 22 人');
 return [...new Set(ids)].map(id=>{const c=(story.characters||[]).find(c=>c.id===id&&c.enabled!==false);if(!c)throw Error('所选角色已删除或停用，请重新选择本张图角色');return c;});
}
function compose(story,gallery,input){
 const selected=select(story,sceneIds(story,{...input,characterIds:input.characterIds||[]})),referenceId=input.needsCharacters===false||input.characterPresence&&input.characterPresence[input.referenceCharacterId]!=='physical'?'':input.referenceCharacterId||'',refs=[];
 const resolved=sceneSelection(story,{...input,characterIds:selected.map(c=>c.id)});
 if(referenceId){
  if(!input.model?.startsWith('nai-diffusion-4-5-'))throw Error('角色参考图需要 V4.5 模型；请切换模型，或选择「仅固定设定」');
  const c=selected.find(c=>c.id===referenceId);if(!c)throw Error('参考角色必须在本张图的出场角色中');
  const image=gallery.find(i=>i.id===c.referenceImageId&&!i.deletedAt&&!i.missing&&i.dataUrl);
  if(!image)throw Error('角色参考图不存在或已进回收站，请重新指定定稿图');
  // Leave room for the shot's acting unless the reader selected this reference manually.
  const cap=resolved.characterActions[c.id] && input.preserveReferenceStrength!==true ? 0.6 : 1;
  refs.push({dataUrl:image.dataUrl,strength:Math.min(c.strength??.8,cap),fidelity:Math.min(c.fidelity??.8,cap)});
 }
 const max=input.model?.startsWith('nai-diffusion-5-')?22:input.model?.startsWith('nai-diffusion-4-')?6:1;
 if(selected.length>max)throw Error(`当前模型每张图最多支持 ${max} 个角色，请调整本张图角色`);
 const snapshots=selected.map(c=>{
  const d=resolved.details[c.id];
  const negativePrompt=[cleanBackdropNegatives(c.negativePrompt),d.negativePrompt].filter(Boolean).join(', ');
  return {...structuredClone(c),basePrompt:c.basePrompt||c.prompt,baseNegativePrompt:c.baseNegativePrompt??c.negativePrompt,prompt:d.prompt,negativePrompt,sceneOutfit:d.outfit,sceneOutfitId:d.presetId,sceneOutfitName:d.name,sceneView:d.view,sceneAction:resolved.characterActions[c.id]||''};
 });
 const characterPrompts=snapshots.map(c=>({prompt:[c.prompt,c.sceneOutfit,c.sceneAction,c.sceneView==='back'?'from behind':''].filter(Boolean).join(', '),negativePrompt:c.negativePrompt}));
 return {characterPrompts,preciseReferences:refs,characterSnapshots:snapshots,referenceCharacterId:referenceId,preserveReferenceStrength:!!referenceId&&input.preserveReferenceStrength===true};
}
function sceneAppearance(brief){
 const source=String(brief||'');
 // A free-form portrait request can mix appearance and presentation across
 // clauses. Keep usable prose for older profiles whose only English tag is person.
 const portraitClause=/透明(?:背[景板]|底色?)|(?:纯白|白色|纯色|简单|空白|棋盘格)背景|背景(?:透明|纯白|留白)|(?:无|没有|去掉|移除|抠掉|不要|不需要)背景|(?:白底|纯白底)(?:立绘|背景|图片|图像)|(?:以|用)(?:透明|白色|纯白)为背景|角色(?:立绘|设定图|三视图)|抠图|展示(?:底座|台)|\b(?:(?:transparent|white|blank|simple|plain|no|empty|removed) (?:background|backdrop)|(?:has|with) alpha|alpha (?:channel|transparency)|isolated (?:on|against) white|(?:figurine|diorama|display) (?:base|stand|pedestal)|character (?:sheet|turnaround)|cut[ -]?out (?:character|sprite))\b/i;
 const clauses=source.split(/[，,。；;、\n]|\.\s+/);
 let changed=false;
 const kept=clauses.map(clause=>{
  const trimmed=clause.trim(),clean=stableRoleTags(trimmed);
  if(portraitClause.test(clean.replaceAll('_',' '))){changed=true;return '';}
  if(clean!==trimmed)changed=true;
  return clean;
 });
 return changed?kept.filter(Boolean).join('，'):source;
}
function catalog(story){return (story.characters||[]).filter(c=>c.enabled!==false).map(c=>{
 const {id,name,aliases,defaultOutfitId}=c;
 // The scene director needs the identity itself, not freeform search evidence.
 const prompt=stableRoleTags(c.prompt)||'person';
 let identity;
 if(c.identity){
  const tags=stableRoleTags(c.identity.tags);
  identity={status:c.identity.status==='confirmed'&&!tags?'candidate':c.identity.status,name:c.identity.name,work:c.identity.work,tags};
 }
 const outfits=String(c.outfits||'').split(/\r?\n/).map(stableRoleTags).filter(Boolean).join('\n');
 return {id,name,aliases,appearance:sceneAppearance(c.appearance),prompt,outfits,negativePrompt:cleanBackdropNegatives(c.negativePrompt),identity,defaultOutfitId:defaultOutfitId||'',backPrompt:stableRoleTags(c.backPrompt),wardrobe:wardrobe.list(c).map(o=>({...o,prompt:stableRoleTags(o.prompt),backPrompt:stableRoleTags(o.backPrompt),negativePrompt:cleanBackdropNegatives(o.negativePrompt)}))};
});}
function sceneIds(story,scene){
 if(scene.needsCharacters===false)return [];
 if((story.characters||[]).some(c=>c.enabled!==false)&&!Array.isArray(scene.characterIds))throw Error('场景识别未返回出场角色，请重新识别；固定角色尚未自动关联');
 const ids=scene.characterIds??[];select(story,ids);return [...new Set(ids)].filter(id=>!scene.characterPresence||scene.characterPresence[id]==='physical');
}
function sceneSelection(story,scene){const ids=sceneIds(story,scene);if(!ids.length)return {characterOutfits:{},characterOutfitIds:{},characterViews:{},characterActions:{},details:{}};const clean={...scene};for(const key of ['characterOutfitIds','characterViews','characterActions']){if(clean[key]&&typeof clean[key]==='object'&&!Array.isArray(clean[key]))clean[key]=Object.fromEntries(Object.entries(clean[key]).filter(([id])=>!scene.characterPresence||scene.characterPresence[id]==='physical'));}return wardrobe.resolve(story.characters||[],clean,ids);}
function sceneOutfits(story,scene){return sceneSelection(story,scene).characterOutfits;}
function sceneFields(story,scene){const {details,...fields}=sceneSelection(story,scene);return fields;}
const scenePolicy='先判断这张画面是否需要人物。参与对话不等于实体入镜：电话、通讯、传音的另一端，系统提示、内心声音、意识空间中的声音与抽象化身，不得注入固定实体外貌，也不能把他们说出的服装、外貌或动作转移给在场角色。先选定一个镜头视角，再逐人判断。远程对话可以只画当前镜头中的接听者；不要把远端人物放到同一房间。意识空间默认用抽象环境、光影或符号表现；只有原文明示实体形象且本镜头确实展示该实体时才关联固定角色。每个候选 characterIds 必须在 characterPresence 对象中给出类别：physical（本镜头有明确可见实体）、remote（远端对话者）、voice（只有声音）、mental（意识/抽象化身）、mentioned（仅提及）。只有 physical 可以保留在 characterIds，其他人物如需抽象表现仅写在场景 prompt，不用固定档案。characterOutfits 只填写同一个实体人物明确穿着的衣服，不根据台词内容推断。可返回 castReason 简短解释本镜头画谁以及谁不入镜。空镜、环境、建筑、物品特写不为展示角色而强行加人；仅被提及、回忆或不在画面中的人物不算出场。全局提示词或档案中的角色设定不代表必须出场。JSON 增加 needsCharacters 布尔值；无人画面必须为 false 且 characterIds:[]，prompt 明确写 no humans。只有本画面出场的人物才返回 ID。固定 prompt 只用于稳定外貌；衣服以本段正文为准，可参考 outfits，换装时用新的服装。JSON 增加 characterOutfits 对象，以出场角色 ID 为键、该人物本场景的英文服装标签为值，不能把多套衣服同时叠加。';
function context(pieces,afterId,offset){let cursor=0,center=0;const source=pieces.map(p=>{if(p.afterId===afterId&&offset>=p.start&&offset<=p.end)center=cursor+Math.min(p.text.length,offset-p.start);cursor+=p.text.length+1;return p.text;}).join('\n');return source.slice(Math.max(0,center-4000),Math.min(source.length,center+1500));}
const appearancePolicy='用户为原创角色设定的发色、发型、瞳色、五官和体貌以该角色档案的 prompt 为准，即使正文给了不同描述。实际入镜时填写 characterIds，由软件注入对应角色的正面和负面标签。角色档案中的 negativePrompt 只约束该角色，不能复制到整张画面的 negativePrompt 或其他人物身上。例如甲避免眼镜、乙戴眼镜时，仍可正常绘制戴眼镜的乙。场景 prompt 只描述环境、动作、镜头和光线，场景负面标签也不能与人物的固定特征冲突。';
module.exports={context,profile,select,compose,catalog,sceneIds,sceneOutfits,sceneFields,scenePolicy:[scenePolicy,appearancePolicy,require('./character-action.cjs').policy,wardrobe.policy,require('./character-identity.cjs').policy].join('\n')};
