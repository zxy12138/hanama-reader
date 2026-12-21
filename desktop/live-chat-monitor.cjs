const {Worker}=require('node:worker_threads');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {BOOK_LIMIT}=require('./book-files.cjs');

function readChanges(source){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(require.resolve('./live-chat.cjs'),{workerData:{task:'live-chat',source}});
    worker.once('message',reply=>reply.error?reject(Error(reply.error)):resolve(reply.result));
    worker.once('error',reject);
    worker.once('exit',()=>reject(Error('同步读取已结束')));
  });
}

function start({current,idle,save,publish,beforeAppend}){
  let checking=false,lastBook;
  const reports=new Map();
  async function tick(){
    if(checking||!idle())return;
    checking=true;
    try{
      const book=current();
      if(book!==lastBook){reports.clear();lastBook=book;}
      if(book.liveChat===false)return;
      for(const source of book.sources||[]){
        if(!/\.jsonl?$/i.test(source.path))continue;
        let signature='missing';
        try{
          const stat=await fs.stat(source.path);
          signature=stat.size+':'+stat.mtimeMs;
          if(stat.size===source.size&&stat.mtimeMs===source.modifiedAt){reports.delete(source.path);continue;}
          if(reports.get(source.path)?.signature===signature)continue;
          const delta=await readChanges(source);
          if(!idle()||current()!==book||book.liveChat===false||!book.sources.includes(source))return;
          if(delta.source.size!==stat.size||delta.source.modifiedAt!==stat.mtimeMs)continue;
          if(book.sources.reduce((n,s)=>n+(s===source?stat.size:s.size||0),0)>BOOK_LIMIT)throw Error('源文件合计超过 128 MB');
          if(delta.messages.length)beforeAppend?.(book);
          for(const message of delta.messages)book.messages.push({...message,id:randomUUID()});
          Object.assign(source,{messageCount:delta.source.messageCount,contentId:delta.source.contentId,size:stat.size,modifiedAt:stat.mtimeMs});
          if(delta.messages.length)book.contentRevision=(book.contentRevision||0)+1;
          await save();
          reports.delete(source.path);
          publish();
        }catch(error){reports.set(source.path,{signature,message:error.code==='ENOENT'?'源文件暂时不存在':error.message});}
      }
    }finally{checking=false;}
  }
  const timer=setInterval(()=>tick().catch(()=>{}),2500);
  timer.unref();
  return {stop:()=>clearInterval(timer),status:file=>reports.get(file)?.message||''};
}
module.exports={start};
