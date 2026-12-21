const model = require('../reader-model.js');
const layout = require('../story-layout.js');

// Split visible text at explicit chapter headings and standalone scene breaks.
const boundary = /^[ \t]*(?:#{1,3}[ \t]+\S[^\n]*|第[〇零一二三四五六七八九十百千万两\d]+[章节卷回部][^\n]*|Chapter[ \t]+\d+[^\n]*|(?:\*\s*){3,}|[-—─]{3,})[ \t]*$/gim;

function index(story, rules, omitted = new Map()) {
  const analysis = model.analyzeMessages(story.messages, rules);
  const spans = [], byMessage = new Map();
  let scene = 0;
  for (const [i, message] of story.messages.entries()) {
    const positions = [];
    byMessage.set(message.id, positions);
    const speaker = String(message.name || '').slice(0, 80);
    for (const part of layout.segments(message, analysis.messages[i])) {
      if (part.hidden) continue;
      let from = 0;
      function add(end) {
        if (end <= from) return;
        positions.push(spans.length);
        spans.push({messageId:message.id, start: part.from + from, end: part.from + end, speaker, scene, text: part.text.slice(from, end)});
        from = end;
      }
      for (const match of part.text.matchAll(boundary)) { add(match.index); scene++; }
      add(part.text.length);
    }
  }
  function locate(id, offset) {
    const positions = byMessage.get(id) || [];
    let lo = 0, hi = positions.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (spans[positions[mid]].end <= offset) lo = mid + 1; else hi = mid;
    }
    return positions[lo];
  }
  function nearby(at, offset, backwards, budget) {
    const rows = [], scene = spans[at].scene;
    for (let i = at; spans[i]?.scene === scene && budget > 0 && rows.length < 10; i += backwards ? -1 : 1) {
      const span = spans[i];
      let start=span.start, end=span.end, stop=false;
      if (i===at && backwards) end=offset;
      if (i===at && !backwards) start=offset;
      for (const excluded of omitted.get(span.messageId)||[]) {
        if (excluded.end<=start || excluded.start>=end) continue;
        stop=true;
        if(backwards) start=Math.max(start,excluded.end);
        else end=Math.min(end,excluded.start);
      }
      let text=span.text.slice(start-span.start, Math.max(start,end)-span.start);
      text = backwards ? text.slice(-budget) : text.slice(0,budget);
      if (text.trim()) rows.push({speaker:span.speaker,text});
      budget -= text.length;
      if(stop)break;
    }
    return backwards ? rows.reverse() : rows;
  }
  return pieces => {
    const first = pieces[0], last = pieces.at(-1);
    const a = locate(first.afterId,first.start), z = locate(last.afterId,last.end-1);
    const target = pieces.map(p => {
      const lo=locate(p.afterId,p.start), hi=locate(p.afterId,p.end-1);
      const span=spans[lo];
      const parts = [];
      for(let i=lo;i<=hi;i++){
        const row=spans[i];parts.push(row.text.slice(Math.max(0,p.start-row.start),p.end-row.start));
      }
      return {speaker:span?.speaker||'',text:parts.join('')};
    });
    const sameScene = a !== undefined && z !== undefined && spans[a].scene === spans[z].scene;
    const before=sameScene?nearby(a,first.start,true,1400):[];
    const after=sameScene?nearby(z,last.end,false,400):[];
    for(const [prefix,rows] of [['B',before],['T',target],['A',after]]){
      rows.forEach((row,i)=>{row.key=prefix+(i+1);});
    }
    return {before,target,after};
  };
}

const policy = '输入按 before（前文）、target（本张素材）、after（后文）排列，每项含酒馆消息署名 speaker。只画 target 的一个镜头。前后文仅用于消解指代，不能借用邻段的动作、衣服或场景。署名可能是叙述者；区分引号内外、发话人、受话人和被描述的人，不能把“我”一律当作署名者，也不能把“你”一律当作玩家。依据连续动作、称呼、对话轮次判断他/她/你/我及省略的主语。视角或场景切换时重新判断。若多人都有可能，不绑定固定角色，使用不露脸的局部构图或物件。推断出的角色必须实际入镜。没有档案时只能采用原文明示的特征，不随意套用相似角色。若角色姓名只在上下文或署名中出现，对每个这样的 ID 在 characterLinks 中用 targetKey 指出动作所在的 T 行，用 identityKey 指出含其姓名或别名的依据行，例如 {"c1":{"targetKey":"T1","identityKey":"B1"}}。';

function ground(scene, packet, catalog) {
  const ids = scene.characterIds || [];
  const target = packet.target.map(r=>r.text);
  const rows=[...packet.before,...packet.target,...packet.after];
  const keep = ids.filter(id=>{
    const c=catalog.find(c=>c.id===id);
    if(!c)return false;
    const names=[c.name,...String(c.aliases||'').split(/[、,，;；\n]/)].map(n=>String(n||'').trim()).filter(Boolean);
    const named=text=>names.some(n=>text.includes(n));
    if(target.some(named))return true;
    const link=scene.characterLinks?.[id];
    if(link && packet.target.some(r=>r.key && r.key===link.targetKey)){
      const row=rows.find(r=>r.key && r.key===link.identityKey);
      if(row && (named(row.speaker)||named(row.text)))return true;
    }
    return false;
  });
  scene.characterIds=keep;
  for(const key of ['characterViews','characterOutfitIds','characterOutfits','characterOutfitActions','characterActions']){
    if(scene[key])scene[key]=Object.fromEntries(Object.entries(scene[key]).filter(([id])=>keep.includes(id)));
  }
  return scene;
}
module.exports={index,ground,policy};
