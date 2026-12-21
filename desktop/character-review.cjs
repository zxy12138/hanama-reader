const characters=require('./characters.cjs');
const names=c=>[c.name,...String(c.aliases||'').split(/[、,，;；\n]/)].map(s=>s.trim()).filter(Boolean);
const nameKey=name=>name.trim().normalize('NFKC').toLowerCase();
function hasName(character,name){const key=nameKey(name);return names(character).some(value=>nameKey(value)===key);}
function required(c){return c.enabled!==false&&(c.identity?.reviewRequired||c.autoCreated&&!c.reviewedAt);}
function mode(value){
 if(value===undefined)return 'all';
 if(!['all','mixed','original','original-review'].includes(value))throw Error('未知角色指认方式');
 return value;
}
function originalOnly(policy){return policy==='original'||policy==='original-review';}
function discoverNew(policy,enabled){return policy==='original-review'||enabled===true;}
function needsSearch(policy,identity){
 if(originalOnly(policy))return false;
 if(policy==='mixed')return ['candidate','confirmed'].includes(identity?.status)||!!identity?.lookup;
 return true;
}
function pending(story,source,ids=[],policy='all'){
 const passage=nameKey(source);
 return (story.characters||[]).filter(c=>required(c)&&(policy==='original-review'||needsSearch(policy,c.identity))&&(ids.includes(c.id)||names(c).some(n=>passage.includes(nameKey(n)))));
}
// A paused search may already have suggested a known identity. An original-only
// job must not use that suggestion until the reader explicitly confirms it.
function castStory(story,policy){
 if(!originalOnly(policy))return story;
 return {...story,characters:(story.characters||[]).map(c=>required(c)?{...c,identity:undefined}:c)};
}
function generic(prompt){return !String(prompt||'').split(',').map(s=>s.trim().toLowerCase().replaceAll('_',' ')).some(s=>s&&!/^(?:\d+\s*(?:girls?|boys?|persons?|people)|one (?:girl|boy|person)|girl|boy|woman|man|female|male|person|human|solo|portrait|full body|upper body|standing|looking at viewer|anime(?: style)?|beautiful|cute|best quality|masterpiece)$/.test(s));}
function validate(value){
 if(value.identity.status==='candidate')throw Error('请明确选择「使用已有角色」或「按原创形象处理」，再确认。');
 if(value.enabled!==false&&value.identity.status==='confirmed'&&generic(value.identity.tags))throw Error('身份标签不能只写人数和性别，请填写具体角色与作品标签。');
 if(value.enabled!==false&&value.identity.status!=='confirmed'&&generic(require('./character-action.cjs').stableAppearance(value.prompt)))throw Error('只有 1girl / one girl / person 不能确定角色形象。请填写具体外貌标签，或选择已有角色身份。参考图是补充，不能省略外貌设定。');
 return value;
}
function checkDistinctNames(story,profile){
 const entered=new Set(names(profile).map(nameKey));
 for(const other of story.characters||[]){
  if(other.id===profile.id)continue;
  const duplicate=names(other).find(n=>entered.has(nameKey(n)));
  if(duplicate)throw Error('「'+duplicate+'」已用于角色「'+other.name+'」的姓名或别名，请选择已有档案或修改称呼。');
 }
}
function invalidatePrompt(job){
 const unit=job?.units[job.cursor];
 if(unit&&!['uncertain','generating','done','skipped'].includes(unit.phase)){delete unit.prompt;unit.phase='pending';}
}
function confirm(story,args){
 const job=story.bookJobs?.draw;
 if(!job||job.id!==args.jobId||job.status!=='paused'||!job.pendingCharacters?.includes(args.profile?.id))throw Error('待确认任务已变化，请重新打开确认窗口。');
 const previous=story.characters?.find(c=>c.id===args.profile.id);
 if(!previous||previous.updatedAt!==args.expectedUpdatedAt)throw Error('角色已在其他窗口修改，请重新打开确认窗口。');
 const identity=job.characterReviewMode==='original-review'?{status:'original'}:{...args.profile.identity,reviewRequired:false};
 const value=validate(characters.profile({...args.profile,identity},previous));
 Object.assign(previous,value,{autoCreated:false,reviewedAt:Date.now()});
 job.pendingCharacters=job.pendingCharacters.filter(id=>id!==previous.id);
 if(!job.pendingCharacters.length)job.error='';
 // A prompt cached before confirmation may contain a stale cast or outfit choice.
 invalidatePrompt(job);
 return previous;
}
module.exports={names,hasName,castStory,mode,originalOnly,discoverNew,needsSearch,required,pending,generic,validate,checkDistinctNames,invalidatePrompt,confirm};
