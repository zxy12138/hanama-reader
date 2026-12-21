// Read markup as text. In particular, never load resources, evaluate HTML or
// treat every pair of angle brackets in dialogue as a tag.
const blocks=new Set(('address article aside blockquote br caption center dd details dialog div dl dt fieldset '+
  'figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead tr ul').split(' '));
const inline=new Set(('a abbr b bdi bdo big body button cite code del em font html i img ins kbd label mark q rp rt ruby '+
  's samp small span strike strong sub sup time tt u var wbr').split(' '));

// Start immediately after a known tag name. An attribute may contain a quoted
// ">" but a new "<" cannot complete a broken tag in an earlier paragraph.
function tagEnd(text,at,closing){
  const attribute=/\s+[a-z_:][\w:.-]*(?:\s*=\s*(?:"[^"<]*"|'[^'<]*'|[^\s"'=<>\x60]+))?/iy;
  if(!closing){
    attribute.lastIndex=at;
    while(attribute.exec(text))at=attribute.lastIndex;
  }
  const end=/\s*\/?>/y;
  end.lastIndex=at;
  return end.test(text)?end.lastIndex:-1;
}

function* htmlRanges(text){
  const opening=/<!--|<!-[ \t]*\n[ \t]*-(?=\s*\d+\s*-->)|<(\/?)([a-z][\w:-]*)(?=[\s/>])/ig;
  // A missing closer must not disable cleanup for the rest of a long TXT.
  // Remember failed searches to avoid repeatedly scanning to end of input.
  const unclosed=new Set();
  let match;
  while((match=opening.exec(text))){
    const from=match.index;
    if(!match[2]){
      if(unclosed.has('comment'))continue;
      const end=text.indexOf('-->',opening.lastIndex);
      if(end<0){unclosed.add('comment');continue;}
      // Keep a stray opener from swallowing text up to the next comment.
      const nested=text.slice(from,end).lastIndexOf('<!--');
      const start=nested>0?from+nested:from;
      opening.lastIndex=end+3;
      yield {from:start,to:opening.lastIndex,label:'HTML 注释'};
      continue;
    }
    const name=match[2].toLowerCase(),block=blocks.has(name);
    const raw=name==='style'||name==='script';
    if(!block&&!inline.has(name)&&!raw)continue;
    let to=tagEnd(text,opening.lastIndex,match[1]);
    if(to<0)continue;
    if(raw&&!match[1]&&text[to-2]!=='/'){
      if(unclosed.has(name))continue;
      const boundary=name==='style'?/<(?:style(?=[\s/>])|\/style\s*>)/ig:/<(?:script(?=[\s/>])|\/script\s*>)/ig;
      boundary.lastIndex=to;
      const next=boundary.exec(text);
      if(!next){unclosed.add(name);continue;}
      // If a second opener precedes the closer, leave the broken first one
      // and any intervening prose alone.
      if(next[0][1]!=='/'){opening.lastIndex=next.index;continue;}
      to=boundary.lastIndex;
    }
    opening.lastIndex=to;
    yield {from,to,block,label:raw?'样式或脚本':'HTML 标签'};
  }
}

// A run such as </span></p><p><span> separates paragraphs only when there
// is visible text on both sides, without an existing line break in between.
function markBreaks(text,ranges){
  let at=0,hasText=false,pending;
  function readUntil(end){
    if(end<=at)return;
    const gap=text.slice(at,end);
    if(pending&&/^[^\S\n]*\S/u.test(gap))pending.lineBreak=true;
    const line=gap.lastIndexOf('\n');
    if(line!==-1||/\S/u.test(gap)){
      hasText=line===-1||/\S/u.test(gap.slice(line+1));
      pending=undefined;
    }
  }
  for(const range of ranges){
    readUntil(range.from);
    if(hasText&&range.block&&!pending)pending=range;
    at=range.to;
  }
  readUntil(text.length);
}
module.exports={htmlRanges,markBreaks};
