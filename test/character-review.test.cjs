const {test}=require('node:test'),assert=require('node:assert/strict');const review=require('../desktop/character-review.cjs'),jobs=require('../desktop/book-jobs.cjs'),characters=require('../desktop/characters.cjs');
function fixture(){const c={...characters.profile({name:'心华',prompt:'1girl',identity:{status:'confirmed',name:'Xin Hua',work:'VOCALOID',tags:'xin hua, vocaloid'}}),autoCreated:true};const story={id:'s',messages:[{id:'m',text:'心华走来。'}],images:[],characters:[c]};const job=jobs.create(story,[],'draw');job.autoCharacters=true;story.bookJobs={draw:job};job.units[0].charactersScanned=true;return {c,story,job};}
test('原创定稿忽略未确认的作品身份，保留已提交绘图的检查点，别名冲突提示选择已有档案',()=>{
 const {story,job,c}=fixture();
 job.characterReviewMode='original-review';
 job.status='paused';job.pendingCharacters=[c.id];
 job.units[0].phase='uncertain';
 job.units[0].prompt={prompt:'station'};
 assert.equal(review.needsSearch(job.characterReviewMode,c.identity),false);
 review.confirm(story,{jobId:job.id,expectedUpdatedAt:c.updatedAt,profile:{...c,prompt:'brown eyes'}});
 assert.equal(c.identity.status,'original');
 assert.equal(c.identity.tags,'');
 assert.equal(job.units[0].phase,'uncertain');
 assert.equal(job.units[0].prompt.prompt,'station');
 c.aliases='月、Ｓｏｒａ';
 assert.throws(()=>review.checkDistinctNames(story,{id:'new',name:'sora'}),/已有档案/);
 assert.doesNotThrow(()=>review.checkDistinctNames(story,c));
});
test('搜索已确认的角色也必须人工确认；缓存提示词无法绕过；重启后仍等待',async()=>{
 let {c,story,job}=fixture();job.units[0].prompt={prompt:'1girl',characterIds:[c.id],castPolicyVersion:2};let generated=0,called=0;const ctx={story,rules:[],save:async()=>{},call:async()=>{called++;throw Error('not expected');},generate:async()=>{generated++;}};
 await jobs.run(job,ctx);assert.equal(job.status,'paused');assert.deepEqual(job.pendingCharacters,[c.id]);assert.equal(generated,0);assert.equal(called,0);job=JSON.parse(JSON.stringify(job));story.bookJobs.draw=job;await jobs.run(job,ctx);assert.equal(generated,0);
 assert.throws(()=>review.confirm(story,{jobId:'old',expectedUpdatedAt:c.updatedAt,profile:c}),/任务已变化/);assert.throws(()=>review.confirm(story,{jobId:job.id,expectedUpdatedAt:0,profile:c}),/其他窗口/);
 review.confirm(story,{jobId:job.id,expectedUpdatedAt:c.updatedAt,profile:c});assert.equal(c.autoCreated,false);assert.ok(c.reviewedAt);assert.equal(job.units[0].prompt,undefined);assert.equal(job.cursor,0);assert.deepEqual(job.pendingCharacters,[]);
 const payload=characters.compose(story,[],{model:'nai-diffusion-4-5-full',characterIds:[c.id],needsCharacters:true,characterPresence:{[c.id]:'physical'}});assert.match(payload.characterPrompts[0].prompt,/xin hua, vocaloid/);
});
test('通用人数性别词不能独立作为原创形象或已有身份；停用可明确放弃此角色',()=>{
 for(const prompt of ['1girl','one girl','person','1girl, solo, portrait','1boy, best quality'])assert.throws(()=>review.validate(characters.profile({name:'角色',prompt})),/不能确定/);
 assert.throws(()=>review.validate(characters.profile({name:'角色',prompt:'blue hair',identity:{status:'candidate'}})),/明确选择/);
 assert.throws(()=>review.validate(characters.profile({name:'角色',prompt:'1girl',identity:{status:'confirmed',name:'角色',work:'作品',tags:'one girl'}})),/身份标签/);
 assert.doesNotThrow(()=>review.validate(characters.profile({name:'角色',prompt:'1girl, silver hair, amber eyes'})));assert.doesNotThrow(()=>review.validate(characters.profile({name:'角色',prompt:'person',enabled:false})));
});
test('只检查当前段与缓存引用的自动角色，不阻止其他书或仅已完成人物',()=>{const {c,story}=fixture();assert.equal(review.pending(story,'风景').length,0);assert.equal(review.pending(story,'风景',[c.id]).length,1);c.enabled=false;assert.equal(review.pending(story,'心华').length,0);c.enabled=true;c.autoCreated=false;assert.equal(review.pending(story,'心华').length,0);});
test('多个角色逐个确认，未确认完不能恢复；确认结果在序列化后保留',async()=>{const {c,story,job}=fixture(),other={...characters.profile({name:'小林',prompt:'black hair'}),autoCreated:true};story.characters.push(other);job.units[0].newCharacterIds=[c.id,other.id];let requests=0;const ctx={story,rules:[],save:async()=>{},call:async()=>{requests++;throw Error('must not call');},generate:async()=>{requests++;}};await jobs.run(job,ctx);assert.equal(job.pendingCharacters.length,2);review.confirm(story,{jobId:job.id,expectedUpdatedAt:c.updatedAt,profile:c});await jobs.run(job,ctx);assert.equal(job.status,'paused');assert.deepEqual(job.pendingCharacters,[other.id]);assert.equal(requests,0);review.confirm(story,{jobId:job.id,expectedUpdatedAt:other.updatedAt,profile:other});const copy=JSON.parse(JSON.stringify(story));assert.equal(review.required(copy.characters[0]),false);assert.equal(review.required(copy.characters[1]),false);});
