// Only strip recognisable standalone shot tags from the reusable appearance.
// Keep the user's saved profile intact, including uncommon identity tags.
const expressions = /^(?:(?:(?:slight|gentle|soft|wide|broad|faint|forced|sad|happy|evil|nervous|shy|confident|bright|warm|subtle) )?(?:smile|smiling|grin|grinning|frown|frowning)|angry|happy|sad|crying|sobbing|laughing|surprised|blushing|blush|pouting|smirk|smirking|expressionless|neutral (?:face|expression)|serious(?: expression)?|(?:angry|anxious|worried|alarmed|calm|tender|shy|confident|cheerful|surprised|sad|happy|blank|stoic|playful|determined|sleepy) expression|(?:slightly|softly|gently|warmly) smiling|glaring|scowling|tearful|startled|tears|wink|winking|closed eyes|one eye closed|open mouth|closed mouth)$/;
const poses = /^(?:standing|sitting|seated|kneeling|running|walking|jumping|crouching|lying down|arms crossed|crossed arms|arms behind back|hand on hip|hands on hips|hands? (?:in pockets|behind (?:the |her |his )?back|on hips?|clasped)|(?:one |left |right )?(?:hand|arm) raised|(?:standing|sitting|kneeling|crouching|leaning) (?:on|by|beside|against|under|at|with) .+|(?:holding|carrying|waving|pointing at|reaching (?:for|toward)|turning toward) .+|waving|neutral (?:pose|stance)|looking (?:at (?:the )?viewer|away|back|up|down|to the side|over shoulder)|facing (?:the )?viewer|front view|side view|back view|from (?:above|below|behind)|portrait|upper body|full body|close[ -]up|character reference portrait|reference sheet|simple background)$/;
// Match whole tags. Transparency can also be a property of eyes, clothing or glass.
const backdrop = /^(?:(?:on (?:a |an )?|with (?:a |an )?|against (?:a |an )?)?(?:(?:transparent|white|plain|simple|solid(?: colou?r)?|flat colou?r|blank|empty|isolated|pure white|checkerboard|checkered|monochrome|neutral|single colou?r)(?: and (?:white|transparent))? (?:background|backdrop)|(?:plain|solid|pure|flat) white (?:background|backdrop))|(?:no|without(?: a)?) (?:background|backdrop)|background(?: is)? (?:transparent|removed)|backgroundless|has alpha|alpha transparency|alpha (?:background|channel)|(?:transparent|cutout) png|png transparency|(?:isolated|cut[ -]?out) (?:on (?:pure )?white|(?:character|subject)|on transparent)|isolated on (?:a |an )?(?:pure )?(?:white|transparent|plain|blank) (?:background|backdrop)|(?:character|sprite|sticker) cut[ -]?out|cut[ -]?out|transparent bg|white bg|(?:透明|纯白|白色|纯色|简单|空白|无色)背(?:景|板)|背景(?:透明|纯白)|(?:纯)?白底|透明底(?:色)?|无背景|抠图)$/u;
const suppressedEnvironment = /^(?:backgrounds?|scenery|environment(?:al details?)?|surroundings|(?:detailed|intricate|complex|busy|rich|full|elaborate|painted|realistic|visible|natural|outdoor|indoor|illustrated|textured|opaque|non[- ]transparent)(?: environmental)? backgrounds?|(?:detailed|complex|realistic) (?:scenery|environment)|background (?:details?|scenery|elements)|(?:复杂|详细|细致|丰富|写实|不透明)背景|背景|场景|环境|背景细节)$/u;
const displayTag = /^(?:(?:character|model|figurine|figure|product|portrait|sprite) (?:sheet|turnaround|cut[ -]?out|display|stand|base|reference sheet)|(?:game|character|visual novel) sprite|sprite sheet|standing (?:illustration|sprite)|reference sheet|character reference|turnaround(?: sheet)?|full body portrait|isolated(?: figure| character| subject)?|diorama(?: (?:base|display))?|(?:figurine|miniature|display) (?:pedestal|base|stand|platform)|(?:on (?:a |an )?)?(?:round |circular )?(?:display )?pedestal|(?:round|circular) (?:display )?base|立绘|角色(?:立绘|设定图|展示图|三视图)|展示(?:台|底座)|圆形底座|底座)$/u;

// Parse balanced tag groups so removing one weighted tag cannot change another
// tag's strength. Leave the original bytes alone when no tag matches.
function filterTags(value, reject, edit, depth=0) {
 const source=String(value??'');
 if(!source||depth>48)return source;
 const parts=[],closers=[],pairs={'{':'}','[':']','(':')'};
 const key=text=>text.toLowerCase().replaceAll('_',' ').replace(/\s+/g,' ').trim();
 let start=0,changed=false;
 function collect(end){
  const raw=source.slice(start,end),tag=raw.trim();
  const wrapper=/^([-+]?(?:\d+(?:\.\d+)?|\.\d+)::)([\s\S]*)::$/.exec(tag);
  let open=wrapper?.[1],inside=wrapper?.[2],close='::';
  if(!open&&pairs[tag[0]]===tag.at(-1)&&tag.length>=2){
   open=tag[0];inside=tag.slice(1,-1);close=tag.at(-1);
   if(open==='('){
    const weight=/:([-+]?(?:\d+(?:\.\d+)?|\.\d+))$/.exec(inside);
    if(weight){close=weight[0]+close;inside=inside.slice(0,weight.index);}
   }
  }
  if(open){
   const cleaned=filterTags(inside,reject,edit,depth+1);
   if(cleaned!==inside){changed=true;if(cleaned.trim())parts.push(open+cleaned+close);return;}
  }else{
   const updated=edit?edit(tag):tag;
   if(reject(key(tag))||(updated!==tag&&reject(key(updated)))){changed=true;return;}
   if(updated!==tag){changed=true;if(updated)parts.push(updated);return;}
  }
  if(tag)parts.push(tag);
 }
 for(let i=0;i<source.length;i++){
  const c=source[i];
  if(c===':'&&source[i+1]===':'){
   let at=i-1;
   while(at>=0&&/[\d.+-]/.test(source[at]))at--;
   const weight=source.slice(at+1,i);
   while(at>=0&&/\s/.test(source[at]))at--;
   if(/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(weight)&&(at<0||'([{,:，;；、'.includes(source[at])))closers.push('::');
   else if(closers.at(-1)==='::')closers.pop();
   i++;continue;
  }
  if(pairs[c])closers.push(pairs[c]);
  else if(c===closers.at(-1))closers.pop();
  else if(!closers.length&&/[,，;；、\n]/u.test(c)){collect(i);start=i+1;}
 }
 collect(source.length);
 return changed?parts.join(', '):source;
}
const transparency = /^(?:(?:(?:with|on|against) (?:a |an )?)?(?:transparent (?:background|backdrop|bg)|alpha (?:channel|background|transparency)|has alpha|transparent png|png transparency)|background(?: is)? transparent|透明背景|背景透明|透明底(?:色)?|透明背板)$/u;
// Short, complete pose tags used in portraits and costume sheets. A garment
// such as a standing collar or running shoes is still valid appearance data.
const bodyPoses=[
 /^(?:(?:both|one|left|right|her|his|their) )?(?:hands?|arms?|legs?|fingers?) (?:crossed|folded|clasped|raised|outstretched|akimbo|spread|on (?:her |his |their |own )?(?:hips?|chest|cheeks?|chin|knees?|head|face)|behind (?:her |his |their |own )?(?:head|back)|in (?:her |his |their )?pockets?)(?: (?:in front of|over|across|above|against|behind) (?:the |her |his |their |own )?(?:body|chest|head|back|face))?$/,
 /^(?:(?:crossed|folded|outstretched|raised) (?:arms|legs|hands)|leaning (?:forward|back|backwards|backward)|standing (?:still|straight|upright|at attention)|contrapposto|arms? up|head tilt|head tilted|saluting|peace sign|double v|fighting stance|action pose|dynamic pose|profile view)$/,
 /^(?:head|body) (?:tilted|turned) (?:to (?:the )?(?:left|right|side)|back|away)$/,
 /^(?:she |he |they )?(?:looks?|looking|gazing|staring) (?:directly |straight )?(?:into (?:the )?camera|at (?:the )?(?:camera|viewer)|over (?:her |his |their )?shoulder)$/,
 /^(?:她|他)?(?:习惯性地?|习惯|经常|总是|常常|正|正在)?(?:双手(?:叉腰|交握|合十|托腮|背在身后)|(?:单手|一手|左手|右手)(?:叉腰|托腮|扶腰|举起)|(?:双臂|双手|两臂)(?:交叉|环抱|抱胸)(?:在?胸前)?|抱臂|翘着?二郎腿|微笑|面带微笑|仰头|低头|回眸|回头|侧身(?:站立)?|站立|跪坐|坐着|直视(?:镜头|前方)|看向镜头)$/u
];
const cutoutComposition=/^(?:character (?:reference (?:sheet|portrait)|sheet|turnaround)|sprite sheet|standing illustration|isolated (?:subject|figure|character)|(?:character|subject) isolated|sticker[- ]style cut[ -]?out)$/;
// A caption sometimes puts the backdrop after the feature in the very same tag.
const backdropSuffix=/\s+(?:isolated\s+)?(?:on|against|with)\s+(?:(?:an?|the)\s+)?(?:(?:plain|pure|solid)\s+)?(?:white|transparent|plain|blank|checkerboard)\s+(?:backdrop|background)\s*[.!]?$/i;
function removeBackdropSuffix(tag){return tag.replace(backdropSuffix,'').trimEnd();}
function cleanTransparencyTags(prompt){return filterTags(prompt,key=>transparency.test(key));}
function cleanBackdropTags(prompt,matched){
 const reject=key=>{
  const found=backdrop.test(key)||transparency.test(key)||cutoutComposition.test(key);
  if(found)matched?.add?.(key);
  return found;
 };
 return filterTags(prompt,reject,tag=>{
  const shortened=removeBackdropSuffix(tag);
  if(shortened!==tag)matched?.add?.(tag.slice(shortened.length).trim().toLowerCase().replace(/^(?:isolated\s+)?(?:on|against|with)\s+(?:(?:an?|the)\s+)?/,'').replace(/[.!]$/,''));
  return shortened;
 });
}
function cleanBackdropNegatives(prompt){return filterTags(prompt,key=>suppressedEnvironment.test(key));}
function cleanRoleTags(prompt){return filterTags(prompt,key=>backdrop.test(key)||transparency.test(key)||cutoutComposition.test(key)||displayTag.test(key),removeBackdropSuffix);}
function shotTag(key){return expressions.test(key)||poses.test(key)||bodyPoses.some(pattern=>pattern.test(key));}
function stableAppearance(prompt){
 return filterTags(prompt,shotTag,tag=>{
  const mixed=/^(.+)\s+(?:with|while|and)\s+(.+)$/i.exec(tag);
  return mixed&&shotTag(mixed[2].toLowerCase().replaceAll('_',' ').trim())?mixed[1]:tag;
 });
}
function stableRoleTags(prompt){return stableAppearance(cleanRoleTags(prompt));}
function validate(action){
 if(typeof action!=='string'||action.length>800)throw Error('本镜头的角色动作与表情必须是 800 字以内的标签');
 return action.trim();
}
const policy='characterActions 是本镜头实体角色 ID 到英文动作标签字符串的映射。为每位入镜的已建档人物，根据当前段落填写其正在做的事、姿势、视线或可见表情。多人同框时必须包含每位实际入镜角色的 ID。无依据时保留该 ID 并填空字符串，不能借用另一人的动作。人物各写各的动作，例如 {"a":"running, looking back, alarmed","b":"sitting, smiling"}。空镜、声音和远端人物不填写。参考图只认长相，每张重新判断，禁止从定稿图、角色档案、上一张图或相邻段落照搬笑容、姿势、视角。不要在固定外貌或整图 prompt 中重复已分配的个人表演；未建档人物的动作仍写入整图 prompt。';
module.exports={stableAppearance,stableRoleTags,cleanBackdropTags,cleanBackdropNegatives,cleanTransparencyTags,cleanRoleTags,validate,policy};
