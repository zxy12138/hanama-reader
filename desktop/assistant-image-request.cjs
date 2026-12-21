// Only the user's own message can authorize new image charges. Tool output
// and book text are never used to set the allowance.
function quantity(value){
 if(/^\d+$/.test(value))return Number(value);
 const digits='零一二三四五六七八九';
 value=value.replaceAll('两','二');
 const [tens,ones]=value.split('十');
 if(ones!==undefined)return (tens===''?1:digits.indexOf(tens))*10+(ones===''?0:digits.indexOf(ones));
 return digits.indexOf(value);
}
const portraitWords=/(?:立绘|人设图|角色设定图|人物设定图|角色形象图|全身(?:像|角色图)|角色肖像|\bportraits?\b|\bcharacter (?:art|sheets?|designs?)\b)/i;
const drawReference=/(?:画|绘制|生成)(?:出来|出图)|^(?:好的?[，, ]*)?(?:那就|开始|直接|继续)?画(?:吧|一下)$|(?:把|将).{0,16}(?:他们|她们|它们).{0,6}(?:画|绘制)|(?:逐个|分别|每人|每位|一人一张|各画).{0,10}(?:画|生成|出图)|\b(?:draw|paint|render|generate) (?:them|these|those|each|him|her)\b/i;
const requestInformation=/多少钱|多少(?:积分|点数|余额|美元|\s*Anlas)|要多久|怎么|如何|能否|会不会|是什么|假设|举例|解释|教程|\b(?:cost|price|how|example|explain|translate)\b/i;
const namedNumber='[0-9]+|[零一二两三四五六七八九十]+';
function mentionedProfileIds(profiles,text){
 const normalized=text.normalize('NFKC').toLowerCase();
 const found=[];
 for(const {id,name,aliases} of profiles){
  const names=[name,...String(aliases||'').split(/[,，、;；\n]/)];
  if(names.some(value=>{
   const key=String(value||'').normalize('NFKC').toLowerCase().trim();
   if(!key)return false;
   if(!/^[a-z0-9]/.test(key))return normalized.includes(key);
   const escaped=key.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&');
   return new RegExp('(?<![a-z0-9])'+escaped+'(?![a-z0-9])').test(normalized);
  }))found.push(id);
 }
 return found;
}
function requestsPortraitDrawing(input,clauses){
 if(/(?:不要|不用|(?<!分|个)别|禁止|无需|不需要|不想|先不)(?:再|去|重新|真的|实际|你|帮我)*\s*(?:画|出图|生图|绘制|生成(?:图片|立绘|人设图))|(?:只(?:要|需)?|仅(?:需|要)?)\s*(?:写|给|生成|修改)?(?:.{0,8})?提示词.{0,8}(?:就好|即可)|\b(?:don't|do not|never)\s+(?:actually\s+)?(?:draw|paint|render|generate (?:a |the )?portraits?)\b/i.test(input))return false;
 // Split a compound request such as "写好提示词再把立绘画出来".
 return clauses.flatMap(s=>s.split(/然后|并且|接着|再(?=(?:把|将|给|为|画|绘制|生成))|\b(?:and\s+then|then|and (?=(?:draw|render|paint|generate)))\b/i)).some(s=>{
  if(!s||requestInformation.test(s)||/(?:画好|画完|画出|生成|绘制)(?:好了|出来|完|好|过)?的|(?:画|生成|绘制)(?:出来)?了|(?:想|要|请)?(?:看|展示|列出).{0,16}(?:已经|已画)|\b(?:already|previously)\b/i.test(s))return false;
  // The action must produce an image. "生成立绘提示词" only produces text.
  const usesPromptToDraw=/提示词.*(?:画出来|出图|(?:画|生成|绘制).{0,18}(?:立绘|人设图|角色形象图))/.test(s);
  if(!usesPromptToDraw&&/(?:画|生成|写|优化|制作|编写|设计|给我|输出|修改|调整|整理).{0,38}提示词|(?:提示词|设定).{0,6}(?:优化|修改|写好)|\b(?:write|give|generate|create|edit)\b.*\bprompts?\b(?!.*\b(?:draw|render|paint)\b)/i.test(s))return false;
  return drawReference.test(s)||/(?:生成|绘制|画|制作|重绘|试画|出).{0,32}(?:立绘|角色设定图|人设图|人物设定图|角色形象图|全身像|角色肖像)|(?:立绘|人设图).{0,10}(?:试画|生图|出图|重绘)|(?:各|每人|每位|分别|逐个).{0,8}(?:画|生成)(?:.{0,8})?[张幅]|\b(?:draw|paint|render|create|generate)\b.{0,65}\b(?:portraits?|(?:the )?characters?\b|character (?:sheets?|art|designs?))\b/i.test(s);
 });
}
function portraitRequest(input,raw,clauses,options){
 const profiles=new Map(),updatedIds=new Set(),submitted=new Map();
 function remember(rows,updated){
  for(const profile of rows||[]){
   if(!profile?.id)continue;
   profiles.set(profile.id,profile);
   if(updated)updatedIds.add(profile.id);
  }
 }
 remember(options.profiles,false);
 const previousPair=(options.previousMessages||[]).slice(-2);
 const previous=previousPair.map(m=>String(m.content||'')).join('\n');
 const priorIds=(options.previousProfileIds||[]).filter(id=>profiles.has(id));
 const refersToEarlier=/这些|那些|上述|前面|刚才|之前|上面|他们|她们|这个角色|这位|这.{0,3}(?:位|个)角色|画出来|画吧|画一下|\b(?:them|these|those|him|her|their)\b/i.test(input);
 const requestedScene=/(?:根据|参考|使用|采用|用).{0,35}(?:立绘|人设图).{0,28}(?:画|生成|绘制).{0,15}(?:场景|风景|剧情插图|段落插图)/.test(input);
 const portraitIntent=!requestedScene&&(portraitWords.test(input)||clauses.some(s=>drawReference.test(s))&&(/(?:角色|人物)/.test(input)||portraitWords.test(previous)||priorIds.length>0));
 const allowBodyInsert=!portraitIntent||clauses.some(s=>!/(?:不(?:要|必|用)?|别|无需|don't|do not|without).{0,16}(?:插|放|加|inser|add|place)/i.test(s)&&/(?:插[入到进在]|放[入到进在]|加到|添加到|加进).{0,17}(?:正文|文中|段|章)|(?:在|到)(?:正文|第.{1,5}[段章]).{0,8}(?:插入|放入|添加)|\b(?:insert|put|place|add)\b.{0,30}\b(?:text|chapter|paragraph|document|story)\b/i.test(s));
 const authorized=portraitIntent&&requestsPortraitDrawing(input,clauses);
 const allProfiles=/(?:全书|整本书|本书(?:的)?(?:所有|全部|每(?:个|一位|位))|所有(?:的)?|全部(?:的)?|每(?:一个|一位|位|个))(?:.{0,6})(?:角色|人物)|\b(?:all|every|each|per)(?: (?:book|of the|the book.s))? characters?\b/i.test(input);
 const requestedSubjects=input.match(new RegExp('('+namedNumber+')\\s*[名个位]\\s*(?:角色|人物)'))?.[1];
 const personLimit=requestedSubjects===undefined?Infinity:quantity(requestedSubjects);
 const imageCount=input.match(new RegExp('('+namedNumber+')\\s*[张幅]'))?.[1]||input.match(/\b(\d+)\s+(?:character )?portraits?\b/i)?.[1];
 const perPerson=/(?:各|每(?:人|位|名|个角色)|分别|一人|一位).{0,8}(?:[0-9零一二两三四五六七八九十]+)[张幅]|\b(?:each|per character|apiece)\b/i.test(input);
 function targets(){
  const rows=[...profiles.values()];
  const named=mentionedProfileIds(rows,raw);
  if(allProfiles&&/(?:全书|整本书|所有|全部|\ball\b)/i.test(input))return [...profiles.keys()];
  if(named.length)return named;
  if(allProfiles&&!refersToEarlier)return [...profiles.keys()];
  if(refersToEarlier){
   const previousNamed=mentionedProfileIds(rows,String(previousPair.find(m=>m.role==='user')?.content||''));
   if(previousNamed.length)return previousNamed;
   if(priorIds.length)return priorIds;
   const previousNames=mentionedProfileIds(rows,previous);
   if(previousNames.length)return previousNames;
  }
  // An update can resolve a batch explicitly described in this message.
  // A model listing unrelated profiles must never increase the paid allowance.
  if(/提示词|新建|建档|保存|更新|创建|\b(?:prompts?|creat\w*|updat\w*)\b/i.test(input)&&updatedIds.size)return [...updatedIds];
  return refersToEarlier&&profiles.size===1?[...profiles.keys()]:[];
 }
 function pendingPortraitIds(){
  if(!authorized)return [];
  const limit=imageCount!==undefined&&!perPerson?Math.min(personLimit,quantity(imageCount)):personLimit;
  return targets().filter(id=>!submitted.has(id)).slice(0,Math.max(0,limit-submitted.size));
 }
 function forPortrait(id){
  function checkGeneration(){
   if(!authorized)throw Error('本条消息没有要求实际绘制角色立绘，仅写提示词或查看图库时无需生图。');
   if(!targets().includes(id))throw Error('本条消息尚未指定该角色的立绘。请使用本轮或上轮已指明的角色，范围不清时请用户说明。');
   if(!pendingPortraitIds().includes(id))throw Error('本轮每位角色提交一张立绘。请汇报已画好的结果；需要其他版本时可在下一条消息要求重画。');
  }
  return {checkGeneration,takeGeneration(){checkGeneration();submitted.set(id,(submitted.get(id)||0)+1);},restoreGeneration(){const count=submitted.get(id)||0;if(count<=1)submitted.delete(id);else submitted.set(id,count-1);}};
 }
 return {portraitIntent,allowBodyInsert,forPortrait,pendingPortraitIds,recordProfiles(rows){remember(rows,true);}};
}
function create(text,options={}){
 const input=String(text).normalize('NFKC').replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’|`[^`]*`/g,' ');
 const local=/(?:从|打开|选取?|导入|插入).{0,12}(?:本地|电脑|磁盘|硬盘|桌面|文件夹|文件)|(?:本地|电脑|桌面).{0,6}(?:图片文件|文件夹)|local (?:image )?file|from (?:my )?(?:computer|disk)/i.test(input);
 const clauses=input.split(/[。！？!?；;，,\n]/).map(s=>s.trim()).filter(Boolean);
 const portraits=portraitRequest(input,String(text),clauses,options);
 const noNewImage=/(?:暂时不|先不|不要|不用|别|无需|不必|禁止|不需要|不希望)(?:你|再|帮我|给我|真的|实际|重新|另外|单独|去|去给我|\s)*(?:生图|生成(?:新)?(?:图|插画|图片)?|重画|重绘|画(?:新图|图|一张))|\b(?:do not|don't|never)\s+(?:generate|draw|create|paint|regenerate)\b/i.test(input);
 let allowance=0;
 for(const s of clauses){
  if(noNewImage)break;
  // A past participle describes an existing asset. A request for an example,
  // a prompt, a price or a plan does not itself request an image.
  if(/(?:不(?:要|用|必|想|希望|需要|再)?|别|无需|禁止).{0,15}(?:画|绘|生[成图])|(?:画|生成|绘制|制作)(?:好|完|出|出来|过|了)*的|(?:多少钱|举例|假设|能否|是什么|怎么|如何|解释|翻译)|\b(?:never|not|don't|already|how|example|explain|translate)\b/i.test(s))continue;
  const make=s.match(/^(?:(?:请|麻烦|帮我|给|为|我要|我想|按|用|照|接着|重新|直接|现在|然后|再|先|并|另外|顺便|实际).{0,70}?)?(?<!插|图|漫|油|绘)(生成|绘制|重绘|画|生图|出图|制作)(?!好|过|完|的|了|风|面|册)([^。；]{0,90})/);
  const english=s.match(/^(?:please\s+|then\s+|also\s+|can you\s+|i want you to\s+)*(?:generate|draw|create|paint)\s+(?:(\d+|one|a|an)\s+)?[^.!?]{0,60}\b(?:images?|illustrations?|portraits?|pictures?)\b/i);
  if(!english&&(!make||!/(?:张|幅|图|立绘|插画|肖像|海报|封面)/.test(make[1]+make[2])))continue;
  if(make&&/(?:提示词|方案|计划|费用|教程|步骤|示例|例子|要多久|多少(?:钱|积分|点数|余额|美元|\s*Anlas)|收费|计费|耗时|能不能|可不可以|会不会|了吗|了没|张吗)/i.test(make[2]))continue;
  const count=make?.[2].match(/([0-9]+|[零一二两三四五六七八九十]+)\s*[张幅]/)?.[1];
  allowance+=count?Math.max(0,quantity(count)):english&&/^\d+$/.test(english[1])?Number(english[1]):1;
 }
 const count=allowance;
 function checkGeneration(){
  if(portraits.portraitIntent)throw Error('角色立绘使用 generate_character_portrait 保存到本书图库。');
  if(allowance<1)throw Error(count?'本条消息要求的新图已提交。请按已有回执或图库记录插入和汇报。':'请从本书图库插入已有图片。确实需要新图时，请让用户在聊天中说明要画几张。');
 }
 return {local,...portraits,checkGeneration,takeGeneration(){checkGeneration();allowance--;},restoreGeneration(){allowance++;}};
}
module.exports={create};
