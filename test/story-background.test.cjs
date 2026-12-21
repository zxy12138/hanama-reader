const test = require('node:test');
const assert = require('node:assert/strict');
const background = require('../desktop/story-background.cjs');
const redraw = require('../desktop/image-redraw.cjs');
const promptEdit = require('../desktop/image-prompt-edit.cjs');
const nai = require('../desktop/novelai.cjs');

const style = {enabled:true,prompt:'ink drawing, white background, has alpha',negativePrompt:'blur, scenery'};
const book = {id:'book',images:[],drawingStyle:style};
const cast = {characterPrompts:[]};
const raw = {afterId:'m',prompt:'snowy courtyard, transparent glass, 1.3::transparent background::',negativePrompt:'glasses, detailed background'};

test('正文与已缓存场景从实际绘图请求排除抠图背景，不改白雪、材质、原画风', () => {
  for(const source of [{...raw,bookJobKey:'job:0'},raw]) {
    const result=background.prepare(source,{...book,plan:[raw]},cast);
    assert.equal(result.drawingPurpose,'story');
    const payload=nai.payload({...nai.defaults,...result.styled});
    assert.match(payload.input,/snowy courtyard, transparent glass/);
    assert.match(payload.input,/detailed background/);
    assert.doesNotMatch(payload.input,/has alpha|transparent background|white background/);
    assert.equal(payload.parameters.v4_prompt.caption.base_caption,payload.input);
    assert.match(payload.parameters.negative_prompt,/transparent background/);
    assert.doesNotMatch(payload.parameters.negative_prompt,/detailed background|scenery/);
    assert.match(payload.parameters.negative_prompt,/glasses/);
    assert.equal(style.prompt,'ink drawing, white background, has alpha');
    assert.match(raw.prompt,/transparent background/);
  }
});

test('单张手工、试画、画风测试和图库去向分别处理', () => {
  const user={prompt:'silver hair, transparent background',negativePrompt:'blur'};
  const manual=background.prepare({...user,portraitPreview:true},book,cast);
  assert.equal(manual.drawingPurpose,'manual');
  assert.match(manual.styled.prompt,/transparent background/);
  assert.doesNotMatch(manual.styled.prompt,/white background|has alpha/);
  const explicit=background.prepare({...user,portraitDraft:{prompt:'silver hair'},transparentTrial:true,negativePrompt:'has alpha, transparent veil',
    style:{enabled:true,prompt:'ink drawing, white background',negativePrompt:'transparent background, bad anatomy'}},book,cast);
  assert.equal(explicit.drawingPurpose,'portrait');
  assert.match(explicit.styled.prompt,/transparent background/);
  assert.doesNotMatch(explicit.styled.prompt,/white background/);
  assert.equal(explicit.styled.negativePrompt,'transparent veil, bad anatomy');
  assert.match(background.prepare({...user,drawingPurpose:'style-trial'},book,cast).styled.prompt,/white background/);
});

test('未插入的旧正文图重绘继续过滤，编辑器新增背景标签仍能手动指定', () => {
  const old={id:'old',prompt:'courtyard, white background',negativePrompt:'',characterSnapshots:[],pending:true};
  const quick=redraw.quick(book,[old],{imageId:'old'});
  function prepared(args) {
    const value=redraw.prepare(book,[old],nai.defaults,args);
    assert.equal(value.args.portraitPreview,true);
    return background.prepare(value.args,book,value.cast);
  }
  assert.doesNotMatch(prepared(quick).styled.prompt,/white background|has alpha/);
  assert.equal(prepared({...quick,prompt:' white_background , sunset '}).drawingPurpose,'story');
  assert.equal(prepared({...quick,prompt:'courtyard, white background, transparent background'}).drawingPurpose,'manual');
});

test('模型编辑背景意图来自用户，旧批量缓存不能自行改为透明模式', () => {
  const old={id:'i',prompt:'snowy courtyard',negativePrompt:'',characterSnapshots:[]};
  const args=redraw.quick(book,[old],{imageId:'i'});
  const completion={...args,style,prompt:'snowy courtyard, transparent background',negativePrompt:'scenery'};
  const clean=promptEdit.prepare(book,[old],nai.defaults,{...args,instruction:'改为夕阳光线'}).contract.validate(completion);
  assert.doesNotMatch(clean.prompt,/transparent background/);
  assert.doesNotMatch(clean.negativePrompt,/scenery/);
  assert.equal(clean.backgroundIntent,undefined);
  const explicit=promptEdit.prepare(book,[old],nai.defaults,{...args,instruction:'把背景改成透明背景'}).contract.validate(completion);
  assert.equal(explicit.backgroundIntent,'cutout');
  assert.match(explicit.prompt,/transparent background/);
  const cached=redraw.prepare(book,[old],nai.defaults,completion,{modelEdited:true});
  assert.equal(cached.args.drawingPurpose,'story');
  assert.doesNotMatch(background.prepare(cached.args,book,cached.cast).styled.prompt,/transparent background/);
  assert.equal(background.requestsCutout('请不要使用透明背景'),false);
});
