const {parentPort,workerData}=require('node:worker_threads');
const {readBooks}=require('./book-files.cjs');
const {storyId}=require('./core.cjs');

async function addedMessages(source){
  const [book]=await readBooks([source.path],{encoding:source.encoding||'auto'});
  const count=source.messageCount;
  if(!Number.isSafeInteger(count)||count<1||book.messages.length<count||
      storyId(book.messages.slice(0,count))!==source.contentId){
    throw Error('源文件中的旧消息已修改或删除。已保留当前正文，可重新导入为另一本书进行比较。');
  }
  return {messages:book.messages.slice(count),source:book.sources[0]};
}
if(parentPort&&workerData?.task==='live-chat'){
  addedMessages(workerData.source).then(result=>parentPort.postMessage({result}),
    error=>parentPort.postMessage({error:error.message}));
}
module.exports={addedMessages};
