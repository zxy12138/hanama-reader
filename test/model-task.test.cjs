const {test}=require('node:test'),assert=require('node:assert/strict'),c=require('../desktop/model-contracts.cjs'),{run}=require('../desktop/model-task.cjs');
const response=content=>({choices:[{message:{content},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:5}}),body={messages:[{role:'system',content:'任务'},{role:'user',content:'原文'}]};
test('角色编译不能遗漏明确的发色眼色，未知描述不强填',()=>{assert.throws(()=>c.roleFor('黑色双马尾，紫色眼睛').validate({prompt:'twintails, purple eyes'}),/漏掉/);assert.equal(c.roleFor('棕色齐肩发，灰眼睛').validate({prompt:'brown hair, grey eyes'}).prompt,'brown hair, grey eyes');assert.equal(c.roleFor('发色未知').validate({prompt:'person'}).prompt,'person');});
test('原创外貌转标签时必须把颜色用于对应部位，发夹和排除项不充当发色',()=>{
 const look=c.roleFor('银色齐耳短发，琥珀色眼睛，红色发夹，不要黑发');
 assert.throws(()=>look.validate({prompt:'amber hair, silver eyes, red hairclip'}),/银头发/);
 assert.equal(look.validate({prompt:'short silver_hair, amber_eyes, red hairclip'}).prompt,'short silver_hair, amber_eyes, red hairclip');
});
test('角色可列出多个排除项，局部特征不扩展成对整个发色的限制',()=>{
 const grouped=c.roleFor('银发，不要眼镜、红发和绿眼睛').validate({prompt:'silver hair',negativePrompt:'glasses, red hair, green eyes'});
 assert.equal(grouped.negativePrompt,'glasses, red hair, green eyes');
 const ponytail=c.roleFor('棕眼，不要红色马尾').validate({prompt:'brown eyes',negativePrompt:'red ponytail'});
 assert.equal(ponytail.negativePrompt,'red ponytail');
});
test('多个角色证据编号逐一核验，只保留确含姓名的原文；任何伪造编号仍拒绝',()=>{const scan=c.scan('陈月有银色长发。她穿白裙走过长廊。');for(const evidenceKey of [['a1','a2'],'a1,a2'])assert.equal(scan.validate({characters:[{name:'陈月',evidenceKey}]}).characters[0].evidence,'陈月有银色长发。');assert.throws(()=>scan.validate({characters:[{name:'陈月',evidenceKey:['a1','fake']}]}),/编号/);});
test('编号还原重复句的准确位置；单元素编号列表可兼容，多编号不得猜测',()=>{const pieces=[{afterId:'m',start:10,text:'天亮了。天亮了。'}],a=require('../desktop/model-source.cjs').anchors(pieces);assert.equal(a.length,2);const v=c.plan(pieces).validate({scenes:[{anchorKey:['a2'],prompt:'sunrise',needsCharacters:false}]});assert.equal(v.scenes[0].anchorOffset,18);assert.equal(v.scenes[0].anchorText,'天亮了。');assert.throws(()=>c.plan(pieces).validate({scenes:[{anchorKey:['a1','a2'],prompt:'sunrise',needsCharacters:false}]}),/anchorKey/);const scan=c.scan('第一章\n叶晴来到码头。');assert.equal(scan.validate({characters:[{name:'叶晴',evidenceKey:['a2'],outfits:[]}]}).characters[0].evidence,'叶晴来到码头。');});
test('仅对已知标签字段兼容字符串列表，保留内容，不把对象转成字符串',()=>{assert.deepEqual(c.role.validate({prompt:['black hair','blue eyes'],outfits:['white coat','red dress']}),{prompt:'black hair, blue eyes',outfits:'white coat\nred dress'});assert.throws(()=>c.role.validate({prompt:'black hair',outfits:[{arbitrary:'white coat'}]}),/字符串/);assert.throws(()=>c.role.validate({prompt:'black hair, white coat'}),/服装/);assert.match(c.scene([]).validate({prompt:'landscape',needsCharacters:false}).prompt,/no humans/);});
test('保守提取单一 JSON，不修补截断，不选择多结果，不改变引号',()=>{assert.equal(c.parse('结果：\n{"prompt":"a { b }"}\n以上。').prompt,'a { b }');for(const s of ['{"prompt":"a"','{"a":1}{"a":2}','[]','{"a":}'])assert.throws(()=>c.parse(s),/JSON|对象/);});
test('姓名只在唯一精确匹配时转 ID；歧义、无档案编造 ID 均拒绝',()=>{const catalog=[{id:'a',name:'小岚',aliases:'阿岚'},{id:'b',name:'小泽'}];assert.deepEqual(c.match(catalog).validate({needsCharacters:true,characterIds:['阿岚'],characterOutfits:{'阿岚':'white coat'}}).characterOutfits,{a:'white coat'});assert.throws(()=>c.match([...catalog,{id:'c',name:'阿岚'}]).validate({needsCharacters:true,characterIds:['阿岚']}),/歧义/);assert.throws(()=>c.match([]).validate({needsCharacters:true,characterIds:['invented']}),/档案/);assert.deepEqual(c.match(catalog).validate({needsCharacters:false,characterIds:['a']}).characterIds,[]);});
test('插图落点必须精确且唯一；不回退到段尾或误选同名句',()=>{const batch=[{afterId:'0',text:'天亮了。天亮了。雨停了。'}],contract=c.plan(batch,[],2);assert.throws(()=>contract.validate({scenes:[{afterId:'0',prompt:'sunrise',needsCharacters:false,anchorText:'天亮了。'}]}),/唯一/);assert.throws(()=>contract.validate({scenes:[{afterId:'0',prompt:'sunrise',needsCharacters:false,anchorText:'他站起来。'}]}),/唯一/);assert.equal(contract.validate({scenes:[{afterId:0,prompt:'sunrise',needsCharacters:false,anchorText:'雨停了。'}]}).scenes[0].afterId,'0');});
test('格式失败有限纠正，复用原素材，兼容单 system，统计一次最终结果并累加用量',async()=>{const sent=[],finished=[],corrections=[];const result=await run({body,contract:c.role,request:async b=>{sent.push(b);return response(sent.length===1?'not json':'{"prompt":"black hair","outfits":"white coat"}');},onCorrection:e=>corrections.push(e),onFinish:r=>finished.push(r)});assert.equal(sent.length,2);assert.equal(sent[1].messages.filter(m=>m.role==='system').length,1);assert.equal(sent[1].messages.at(-1).content,'原文');assert.equal(body.messages[0].content,'任务');assert.equal(finished.length,1);assert.equal(finished[0].ok,true);assert.equal(result.usage.prompt_tokens,20);assert.equal(result.validation.attempts,2);assert.equal(corrections.length,1);});
test('失败最多两次调用，服务错误不盲目重试，取消不进入第二次',async()=>{let calls=0;await assert.rejects(run({body,contract:c.role,request:async()=>{calls++;return response('{}');}}),/纠正 1 次/);assert.equal(calls,2);calls=0;await assert.rejects(run({body,contract:c.role,request:async()=>{calls++;throw Error('HTTP 401');}}),/401/);assert.equal(calls,1);const control=new AbortController();calls=0;await assert.rejects(run({body,contract:c.role,signal:control.signal,request:async()=>{calls++;control.abort();return response('{}');}}));assert.equal(calls,1);});
test('扫描证据必须包含姓名且来自本批原文，不能伪造角色',()=>{const contract=c.scan('小岚望着远山。');assert.throws(()=>contract.validate({characters:[{name:'小泽',evidence:'小岚望着远山。'}]}),/证据/);assert.equal(contract.validate({characters:[{name:'小岚',evidence:'小岚望着远山。'}]}).characters[0].prompt,'person');});
test('一键配图：限流等待可取消，账户错误不连发，身份字符串可安全纠正',async()=>{
 const control=new AbortController(),rate=Object.assign(Error('HTTP 429'),{status:429,retryAfterMs:10000});
 let attempts=0;
 await assert.rejects(run({body,contract:c.role,retryDrawText:true,signal:control.signal,
   request:async()=>{attempts++;throw rate;},
   onCorrection:(_,step)=>{assert.equal(step.wait,10000);control.abort();}
 }),{name:'AbortError'});
 assert.equal(attempts,1);
 for(const error of [Object.assign(Error('FreeUsageLimitError'),{status:429}),Object.assign(Error('invalid key'),{status:401})]){
   attempts=0;await assert.rejects(run({body,contract:c.role,retryDrawText:true,request:async()=>{attempts++;throw error;}}),error);
   assert.equal(attempts,1);
 }
 const scan=c.scan('小舟出门。');
 const character={name:'小舟',evidence:'小舟出门。'};
 assert.equal(scan.validate({characters:[{...character,identity:'原创'}]}).characters[0].identity.status,'original');
 assert.throws(()=>scan.validate({characters:[{...character,identity:'一段人物介绍'}]}),{code:'MODEL_OUTPUT_INVALID'});
});
