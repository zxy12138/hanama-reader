const {scan,describe}=require('./book-dedup.cjs');
const story={messages:[]};
let chunks=[];
process.on('disconnect',()=>process.exit());
process.on('message',packet=>{
 try{
  if(packet.scan){
   const review=scan(story);
   process.send({result:{review,preview:describe(story,review)}},()=>process.disconnect());
   return;
  }
  if(packet.rows)story.messages.push(...packet.rows);
  else if(packet.endRow){story.messages.push({...packet.endRow,text:chunks.join('')});chunks=[];}
  else chunks.push(packet.chunk);
  process.send({ready:true});
 }catch(error){process.send({error:error.message},()=>process.disconnect());}
});
process.send({ready:true});
