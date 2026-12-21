// Per user message. Receipts come from the application after the tool runs,
// never from the model's description of what it thinks it accomplished.
function sortedValue(value){
  if(Array.isArray(value))return value.map(sortedValue);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,sortedValue(value[k])]));
  return value;
}
function create(){
  const roles=new Set(),generated=new Set(),inserted=new Set(),already=new Set();
  const portraits=new Map();
  const draws=new Map();
  let uncertain='',persistenceIssue='';
  function key(storyId,args,toolName){
    const subject=toolName==='generate_character_portrait'?args.characterId:sortedValue(args);
    return JSON.stringify([storyId,toolName,subject]);
  }
  function previousDraw(storyId,args,toolName='generate_illustration'){
    const result=draws.get(key(storyId,args,toolName));
    if(result)return {...result,reused:true,note:'本轮已完成这次生图，沿用同一张图的回执。'};
    if(uncertain)return {error:'上一笔生图可能已扣费，本轮已停止提交新的生图请求。'+uncertain};
  }
  function rememberDraw(storyId,args,result,toolName='generate_illustration'){
    if(result.imageId)draws.set(key(storyId,args,toolName),result);
  }
  function record(name,result){
    if(result.error)return;
    if(name==='update_character_profiles'){
      for(const profile of result.profiles||[])if(profile.changed)roles.add(profile.id);
    }else if((name==='generate_illustration'||name==='generate_character_portrait')&&result.imageId){
      if(name==='generate_character_portrait')portraits.set(result.imageId,result.characterName);
      else {
        generated.add(result.imageId);
        if(result.inserted)inserted.add(result.imageId);
      }
      if(result.billingSaveIssue)persistenceIssue=result.billingSaveIssue;
    }else if(name==='insert_gallery_images'){
      for(const p of result.placements||[]){
        if(p.inserted)inserted.add(p.imageId);
        else if(!inserted.has(p.imageId))already.add(p.imageId);
      }
    }
  }
  function summary(){
    const lines=[];
    if(roles.size)lines.push('已保存 '+roles.size+' 位角色的档案。');
    if(portraits.size){
      const names=[...portraits.values()].filter(Boolean).join('、');
      lines.push('已将 '+portraits.size+' 张角色立绘存入本书图库'+(names?'（'+names+'）':'')+'。');
    }
    if(generated.size)lines.push('已生成 '+generated.size+' 张图片并存入图库。');
    if(inserted.size)lines.push('已将 '+inserted.size+' 张图片插入正文。');
    if(already.size)lines.push('有 '+already.size+' 张图片已在正文中，已保留原位置。');
    if(uncertain)lines.push('另有一笔生图的完成或扣费情况需要核对。'+uncertain);
    if(persistenceIssue)lines.push(persistenceIssue);
    return lines.join('\n');
  }
  return {previousDraw,rememberDraw,record,summary,
    markUncertain(message){uncertain=String(message).slice(0,600);},
    get hasImageOutcome(){return !!(generated.size||portraits.size||inserted.size||already.size||uncertain);}
  };
}
module.exports={create};
