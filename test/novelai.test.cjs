const {test}=require('node:test');
const assert=require('node:assert/strict');
const {deflateRawSync}=require('node:zlib');
const nai=require('../desktop/novelai.cjs'),core=require('../desktop/core.cjs');
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==','base64');
function zip(bytes){
  const data=deflateRawSync(bytes),name=Buffer.from('image_0.png'),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(8,8);local.writeUInt32LE(data.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(name.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(8,10);central.writeUInt32LE(data.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(name.length,28);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(central.length+name.length,12);end.writeUInt32LE(local.length+name.length+data.length,16);
  return Buffer.concat([local,name,data,central,name,end]);
}
test('NovelAI 分辨率、步数、种子限制和 V5/V4 提示词协议',()=>{
  assert.throws(()=>nai.parameters({width:1000}),/64/);assert.throws(()=>nai.parameters({width:2048,height:2048}),/总像素/);assert.throws(()=>nai.parameters({steps:0}),/步数/);assert.throws(()=>nai.parameters({seed:4294967296}),/种子/);
  const p=nai.payload({prompt:'girl in cherry garden',negativePrompt:'blurry',seed:42});
  assert.equal(p.parameters.seed,42);assert.equal(p.parameters.n_samples,1);assert.equal(p.parameters.v4_prompt.caption.base_caption,p.input);assert.equal(p.parameters.v4_negative_prompt.caption.base_caption,'blurry');assert.equal(p.parameters.noise_schedule,'karras');
  assert.equal(nai.payload({model:'nai-diffusion-3',prompt:'garden'}).parameters.v4_prompt,undefined);
});
test('费用区分付费、Opus 免费及未知 V5 剩余额度',()=>{
  assert.equal(nai.estimate({width:1024,height:1024,steps:28}).paid,30);
  assert.equal(nai.estimate({width:1024,height:1024,steps:28},{tier:3,usage:{percent:97,isNegative:false}}).estimated,0);
  assert.equal(nai.estimate({}, {tier:3}).conditionalFree,true);
  assert.equal(nai.estimate({}, {tier:3,usage:{percent:0,isNegative:false}}).free,false);
  assert.equal(nai.estimate({model:'nai-diffusion-4-5-full'}, {tier:3}).free,true);
  assert.equal(nai.estimate({steps:29},{tier:3}).free,false);
  assert.equal(nai.estimate({width:1536,height:1024},{tier:3}).free,false);
});
test('账户包装结构和未知余额不被误报为零',()=>{
  const a=nai.parseAccount({data:{subscription:{tier:3,trainingStepsLeft:{fixedTrainingStepsLeft:1000,purchasedTrainingSteps:7478},usage:{percent:97,isNegative:false}}}});
  assert.equal(a.balance,8478);assert.equal(a.tier,3);assert.equal(a.usage.percent,97);assert.equal(nai.parseAccount({}).balance,null);
  assert.equal(nai.parseAccount({subscription:{trainingStepsLeft:123}}).balance,123);
  assert.equal(nai.parseAccount({anlas:false}).balance,null);
  assert.equal(nai.parseAccount({anlas:' '}).balance,null);
  assert.equal(nai.parseAccount({anlas:0}).balance,0);
});
test('处理真实 PNG / deflate ZIP 并阻止超大和破损图片包',()=>{
  assert.deepEqual(nai.extractImage(image),image);assert.deepEqual(nai.extractImage(zip(image)),image);
  const broken=zip(image);broken.writeUInt32LE(40*1024*1024,broken.indexOf(Buffer.from([80,75,1,2]))+24);
  assert.throws(()=>nai.extractImage(broken),/大小/);assert.throws(()=>nai.extractImage(Buffer.from('not a zip')),/有效/);
});
test('生成发送一次请求、禁重定向，结果可插图导出，错误不泄露凭据',async()=>{
  let count=0;
  const r=await nai.generate({...nai.defaults,apiKey:'private-test-token'},{prompt:'garden',seed:123},async(url,options)=>{
    count++;assert.equal(url,'https://image.novelai.net/ai/generate-image');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer private-test-token');return new Response(zip(image));
  });
  assert.equal(count,1);assert.equal(r.seed,123);assert.match(r.dataUrl,/^data:image\/png;base64,/);
  const html=core.exportHtml({title:'test',messages:[{id:'a',name:'角色',text:'正文'}],images:[{afterId:'a',...r}]},[]);assert.ok(html.includes(r.dataUrl));
  count=0;await assert.rejects(()=>nai.generate({...nai.defaults,apiKey:'secret'},{prompt:'garden'},async()=>{count++;return new Response('secret',{status:500});}),e=>/500/.test(e.message)&&!/secret/.test(e.message));assert.equal(count,1);
});
test('Ollama 云使用 tags 模型列表且保持固定版本标识',async()=>{
  core.setFetch(async url=>{assert.equal(url,'https://ollama.com/api/tags');return new Response(JSON.stringify({models:[{name:'deepseek-v4.1-flash:1017'}]}));});
  assert.deepEqual(await core.listModels({baseUrl:'https://ollama.com/v1'}),['deepseek-v4.1-flash:1017']);core.setFetch((...args)=>fetch(...args));
});

test('绘图请求和图片读取都有截止时间，即使传输层没有响应取消',async()=>{
  const config={...nai.defaults,apiKey:'test-only'};
  for(const response of [()=>new Promise(()=>{}),()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([1]));}}))]){
    let calls=0,signal;
    await assert.rejects(nai.generate(config,{prompt:'garden'},(_url,options)=>{
      calls++;signal=options.signal;return response();
    },{timeoutMs:20}),/生图超时/);
    assert.equal(calls,1);assert.equal(signal.aborted,true);
  }
  await assert.rejects(nai.generate(config,{prompt:'garden'},()=>new Response('{"error":"queue unavailable"}')),/queue unavailable/);
});

test('HTTP/2 在响应前或收图中途断开时分别说明失败阶段且不会重新提交',async()=>{
  const config={...nai.defaults,apiKey:'test-secret'};
  const error=Error('net::ERR_HTTP2_PROTOCOL_ERROR test-secret');
  function interruptedResponse(){
    return new Response(new ReadableStream({
      start(controller){controller.enqueue(image.subarray(0,24));},
      pull(controller){controller.error(error);}
    }));
  }
  for(const [reply,reason] of [
    [()=>{throw error;},/未收到服务响应/],
    [interruptedResponse,/未收到完整图片/],
  ]){
    let calls=0;
    await assert.rejects(nai.generate(config,{prompt:'garden'},()=>{
      calls++;
      return reply();
    }),e=>reason.test(e.message)&&/扣费/.test(e.message)&&/ERR_HTTP2_PROTOCOL_ERROR/.test(e.message)&&!e.message.includes(config.apiKey)&&!nai.isDefiniteRejection(e));
    assert.equal(calls,1);
  }
  await assert.rejects(nai.account(config,interruptedResponse),e=>/余额信息/.test(e.message)&&!e.message.includes('扣费'));
});

test('截断的 PNG 与不完整的响应均不作为已完成图片，压缩传输按解码结果读取',async()=>{
  const config={...nai.defaults,apiKey:'test-only'},truncated=image.subarray(0,-4);
  for(const raw of [truncated,zip(truncated)]){
    await assert.rejects(nai.generate(config,{prompt:'garden'},()=>new Response(raw)),/扣费待核对.*PNG 图片数据不完整/);
  }
  await assert.rejects(nai.generate(config,{prompt:'garden'},()=>new Response(image,{
    headers:{'Content-Length':String(image.length+5)}
  })),/未收到完整图片.*数据长度/);
  const result=await nai.generate(config,{prompt:'garden'},()=>new Response(image,{
    headers:{'Content-Encoding':'gzip','Content-Length':String(image.length-5)}
  }));
  assert.ok(result.dataUrl.endsWith(image.toString('base64')));
});

test('明确拒绝的 HTTP 状态与网关超时、服务端错误和传输中断分开',async()=>{
  const config={...nai.defaults,apiKey:'test-only'};
  for(const status of [400,401,402,403,404,422,429,408,500,502,503,504]){
    await assert.rejects(nai.generate(config,{prompt:'garden'},()=>new Response('',{status})),e=>
      e.status===status&&nai.isDefiniteRejection(e)===![408,500,502,503,504].includes(status));
  }
  assert.equal(nai.isDefiniteRejection(Error('net::ERR_HTTP2_PROTOCOL_ERROR')),false);
});
