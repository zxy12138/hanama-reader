const {parse}=require('./model-contracts.cjs');
const {setTimeout:delay}=require('node:timers/promises');

function retryable(error){
  if(error.code==='MODEL_EMPTY_RESPONSE')return true;
  if(error.code==='MODEL_CONTENT_REFUSED'||error.code==='TASK_PAUSED')return false;
  if(error.status){
    if(/insufficient_quota|quota exceeded|FreeUsageLimitError|balance|billing|allowance exhausted/i.test(error.message))return false;
    return [408,429,500,502,503,504,529].includes(error.status);
  }
  return /ERR_CONNECTION_(?:CLOSED|RESET|TIMED_OUT)|ECONNRESET|ETIMEDOUT|socket hang up|fetch failed|网络连接中断|模型连接提前结束|TimeoutError|operation was aborted due to timeout/i.test(error.message);
}

async function run({body,contract,request,signal,retryDrawText=false,onCorrection=()=>{},onFinish=()=>{}}){
  const limit=retryDrawText?3:2,usage={};
  let next=body,attempts=0,normalized=false;
  try{
    while(attempts<limit){
      signal?.throwIfAborted();
      let response;
      try{
        response=await request(next,attempts++);
      }catch(error){
        signal?.throwIfAborted();
        if(!retryDrawText||!retryable(error))throw error;
        if(attempts===limit)throw Error('本步骤已自动重试 2 次，仍未成功：'+error.message,{cause:error});
        const wait=Math.max(attempts*2000,error.retryAfterMs||0);
        if(wait>60000)throw error;
        await onCorrection(error.message,{attempt:attempts+1,limit,wait});
        await delay(wait,undefined,{signal});
        continue;
      }
      for(const k of ['prompt_tokens','completion_tokens','total_tokens']){
        if(Number.isFinite(response.usage?.[k]))usage[k]=(usage[k]||0)+response.usage[k];
      }
      const raw=response.choices?.[0]?.message?.content||'';
      let value;
      try{value=contract.validate(parse(raw));}
      catch(error){
        if(error.code!=='MODEL_OUTPUT_INVALID')throw error;
        signal?.throwIfAborted();
        if(attempts===limit)throw Error((retryDrawText?'已自动重试 ':'已自动纠正 ')+(limit-1)+' 次，结果仍未通过校验：'+error.message+'；未应用这份结果');
        await onCorrection(error.message,{attempt:attempts+1,limit,wait:0});
        const messages=body.messages.map(m=>({...m}));
        const correction='\n\n上一轮结果未通过校验：'+error.message+'\n请重新完成原任务，只返回符合格式的完整 JSON。'+contract.hint;
        if(messages[0]?.role==='system')messages[0].content+=correction;
        else messages.unshift({role:'system',content:correction});
        next={...body,messages};continue;
      }
      const content=JSON.stringify(value);normalized=content!==raw.trim();
      await onFinish({kind:contract.kind,ok:true,attempts,normalized,usage});
      return {...response,usage:{...response.usage,...usage},choices:[{...response.choices[0],message:{...response.choices[0].message,content}}],validation:{kind:contract.kind,attempts,normalized}};
    }
  }catch(error){
    await onFinish({kind:contract.kind,ok:false,attempts,normalized:false,usage,canceled:signal?.aborted===true});
    throw error;
  }
}
module.exports={run};
