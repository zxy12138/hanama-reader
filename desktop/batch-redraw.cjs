const {createHash,randomUUID}=require('node:crypto');
const nai=require('./novelai.cjs');
const layout=require('../story-layout.js'),reader=require('../reader-model.js');
const parameterKeys=['model','width','height','steps','scale'];

function placements(story,selected){
 const placed=layout.insertedImages(story),result=new Map(),lengths=new Map();
 for(const id of selected){
  const image=placed.get(id);
  if(image){result.set(id,image);if(image.offset!==undefined)lengths.set(image.afterId,null);}
 }
 // A legacy TXT book can have hundreds of images in the same million-character message.
 // Normalize its text only once when checking offsets for the entire selection.
 if(lengths.size)for(const message of story.messages)if(lengths.has(message.id))lengths.set(message.id,reader.normalize(message.text).length);
 for(const [id,image] of result){
  const at=Number(image.offset);
  if(image.offset!==undefined&&(!Number.isInteger(at)||at<0||at>lengths.get(image.afterId)))result.delete(id);
 }
 return result;
}

function readJob(value){
 if(value==null)return null;
 if(typeof value.id!=='string'||typeof value.storyId!=='string'||typeof value.instruction!=='string'
  ||!['running','paused','failed','uncertain','completed'].includes(value.status)
  ||!Array.isArray(value.items)||!value.items.length||!Number.isInteger(value.cursor)||value.cursor<0||value.cursor>value.items.length
  ||value.items.some(item=>typeof item?.imageId!=='string'||!['pending','rewriting','ready','generating','done','skipped'].includes(item.phase)))throw Error('批量重绘进度格式无效');
 return value;
}

function plan(story,gallery,drawing,account,args,previous){
 if(args.storyId!==story.id)throw Error('书籍已切换，请重新选择图片');
 if(!Array.isArray(args.imageIds)||!args.imageIds.length)throw Error('请先选择要重绘的图片');
 const selected=new Set(args.imageIds);
 if(selected.size!==args.imageIds.length)throw Error('选择中包含重复图片');
 const images=new Map(gallery.filter(p=>selected.has(p.id)).map(p=>[p.id,p]));
 const placed=placements(story,selected);
 const hash=createHash('sha256').update(JSON.stringify([story.id,previous?.id||'',story.drawingStyle]));
 let paidTotal=0,estimatedTotal=0,inserted=0;
 const items=args.imageIds.map(imageId=>{
  const image=images.get(imageId),prompt=image?.scenePrompt??image?.prompt;
  if(!image||image.deletedAt||image.missing||image.kind==='cover'||typeof prompt!=='string'||!prompt.trim())throw Error('所选图片中有封面、缺少原提示词或已失效的图片，请刷新选择');
  const settings=nai.parameters({...drawing,...Object.fromEntries(parameterKeys.filter(k=>image[k]!==undefined).map(k=>[k,image[k]])),seed:-1});
  const params=Object.fromEntries(parameterKeys.map(k=>[k,settings[k]]));
  const quote=nai.estimate({...params,preciseReferences:image.referenceCharacterId?[{}]:[]},account);
  const placement=placed.get(imageId),replace=!!placement;
  paidTotal+=quote.paid;estimatedTotal+=quote.estimated;if(replace)inserted++;
  hash.update(JSON.stringify([imageId,prompt,image.sceneNegativePrompt??image.negativePrompt,image.styleSnapshot,image.characterSnapshots,image.referenceCharacterId,params,placement?.afterId,placement?.offset,replace,quote.estimated]));
  return {imageId,replace,params,phase:'pending'};
 });
 const quote={count:items.length,inserted,estimatedTotal,paidTotal,token:hash.digest('hex')};
 return {quote,items};
}

function create(story,plan,args,previous){
 if(previous&&previous.status!=='completed')throw Error('已有批量重绘任务，请先继续或结束该任务');
 if(args.token!==plan.quote.token)throw Error('选图或费用估算已更新，请重新核对数量和费用');
 if(typeof args.instruction!=='string'||!args.instruction.trim()||args.instruction.length>3000)throw Error('请填写 1–3000 字的修改要求');
 return {id:randomUUID(),storyId:story.id,title:story.title,instruction:args.instruction.trim(),status:'paused',cursor:0,error:'',pauseRequested:false,items:plan.items};
}

function summary(job){
 if(!job)return null;
 const {id,storyId,title,instruction,status,cursor,error,pauseRequested,items}=job;
 return {id,storyId,title,instruction,status,cursor,error,pauseRequested,total:items.length,done:items.filter(p=>p.phase==='done').length,skipped:items.filter(p=>p.phase==='skipped').length,phase:items[cursor]?.phase||items.at(-1)?.phase,imageIds:items.map(p=>p.imageId)};
}
function requireCurrent(job,args){
 if(!job||args.jobId!==job.id||args.cursor!==job.cursor)throw Error('批量重绘进度已变化，请查看最新进度');
 if(job.status==='running')throw Error('请先暂停批量重绘');
}
const receiptKey=job=>job.id+':'+job.cursor;
function finishItem(job,phase){
 const item=job.items[job.cursor++];
 item.phase=phase;delete item.edited;
 job.error='';
 if(job.cursor===job.items.length)job.status='completed';
}
// A completed image and its receipt are saved together with the placement.
// This also covers termination during the following balance refresh.
function recover(job,gallery){
 if(!job||!['running','uncertain'].includes(job.status))return;
 const item=job.items[job.cursor];job.pauseRequested=false;
 if(!item){job.status='completed';return;}
 if(item.phase==='generating'){
  if(gallery.some(p=>p.batchRedrawKey===receiptKey(job))){job.status='paused';finishItem(job,'done');}
  else{job.status='uncertain';job.error||='绘图请求已开始，未找到已保存的结果。请核对余额后重试，或跳过本张。';}
 }else{
  if(item.phase==='rewriting')item.phase='pending';
  job.status='paused';
 }
}

async function run(job,decision,{gallery,save,persistResult,rewrite,prepare,generate,explain}){
 if(decision!==undefined&&!['skip','retry'].includes(decision))throw Error('无效的批量重绘操作');
 if(decision!==undefined&&!['uncertain','failed'].includes(job.status))throw Error('这一步已处理，请刷新进度');
 if(job.status==='completed')return;
 if(job.status==='uncertain'&&!decision)throw Error('这张图片可能已扣费，请先核对后选择重试或跳过');
 const previousCursor=job.cursor;
 if(job.status==='uncertain'){
  if(gallery.some(p=>p.batchRedrawKey===receiptKey(job)))await persistResult();
  recover(job,gallery);
 }
 if(previousCursor===job.cursor){
  if(decision==='skip')finishItem(job,'skipped');
  else if(job.items[job.cursor].phase==='generating')job.items[job.cursor].phase='ready';
 }
 job.pauseRequested=false;job.error='';
 if(job.status==='completed'){await save();return;}
 job.status='running';
 try{
  while(job.cursor<job.items.length&&!job.pauseRequested){
   const item=job.items[job.cursor];
   if(!item.edited){
    item.phase='rewriting';
    await save();
    if(job.pauseRequested){item.phase='pending';break;}
    item.edited=await rewrite(item);
    item.phase='ready';
    await save();
   }
   if(job.pauseRequested)break;
   const prepared=prepare(item);
   // Validation and balance lookup can take time. Mark a possible charge only at dispatch.
   const beforeSubmit=async()=>{
    if(job.pauseRequested)throw Object.assign(Error('已暂停'),{code:'TASK_PAUSED'});
    item.phase='generating';
    try{await save();}catch(e){item.phase='ready';throw e;}
    if(job.pauseRequested)throw Object.assign(Error('已暂停'),{code:'TASK_PAUSED'});
   };
   try{await generate(prepared,receiptKey(job),beforeSubmit);}
   catch(e){
    if(gallery.some(p=>p.batchRedrawKey===receiptKey(job))){
     await persistResult();finishItem(job,'done');await save();continue;
    }
    if(e.code==='IMAGE_NOT_SUBMITTED'||e.code==='TASK_PAUSED'||nai.isDefiniteRejection(e))item.phase='ready';
    throw e;
   }
   finishItem(job,'done');await save();
  }
  if(job.status!=='completed')job.status='paused';
 }catch(e){
  const item=job.items[job.cursor];
  if(item?.phase==='rewriting')item.phase='pending';
  job.status=!item?'completed':item.phase==='generating'?'uncertain':job.pauseRequested?'paused':'failed';
  job.error=['paused','completed'].includes(job.status)?'':explain(e);
 }finally{
  job.pauseRequested=false;
  await save();
 }
}
module.exports={placements,readJob,plan,create,summary,requireCurrent,recover,run};
