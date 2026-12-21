function validateLimit(value){
 if(!Number.isSafeInteger(value)||value<1)throw Error('同时绘图的书籍数必须是正整数');
 return value;
}

// Jobs acquire one position per picture and return to the back for the next one.
function create(initialLimit=10){
 const waiting=new Set();
 let limit=validateLimit(initialLimit);
 let active=0;
 function grantWaiting(){
  while(active<limit&&waiting.size){
   const item=waiting.values().next().value;
   waiting.delete(item);
   item.signal.removeEventListener('abort',item.cancel);
   active++;
   let released=false;
   item.resolve(()=>{
    if(released)return;
    released=true;active--;grantWaiting();
   });
  }
 }
 function setLimit(value){
  limit=validateLimit(value);
  grantWaiting();
 }
 function acquire(signal){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
   const item={signal,resolve,cancel(){
    waiting.delete(item);
    reject(signal.reason);
   }};
   waiting.add(item);
   signal.addEventListener('abort',item.cancel,{once:true});
   grantWaiting();
  });
 }
 return {get limit(){return limit;},get full(){return active>=limit;},setLimit,acquire};
}

// The service supplies an account balance, not a receipt for each request.
// Mark a measurement when another charge could fall between its two reads.
function createBillingTracker(){
 const open=new Set();
 function begin(){
  const attempt={pending:false,rejected:false};
  const sample={attempt,overlaps:new Set()};
  for(const other of open)if(other.attempt.pending)sample.overlaps.add(other.attempt);
  open.add(sample);
  return {
   get concurrent(){
    for(const other of sample.overlaps)if(!other.rejected)return true;
    return false;
   },
   submit(){
    attempt.pending=true;
    for(const other of open)if(other!==sample)other.overlaps.add(attempt);
   },
   received(){attempt.pending=false;},
   end(definitelyRejected=false){
    attempt.rejected=definitelyRejected;
    open.delete(sample);
   }
  };
 }
 return {begin};
}
module.exports={create,createBillingTracker,validateLimit};
