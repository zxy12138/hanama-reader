const {setTimeout:delay}=require('node:timers/promises');

// A hidden Chromium window may finish loading before its first compositor frame.
module.exports=async function waitForHiddenFrame(window){
  const deadline=Date.now()+4000;
  for(;;){
    try{
      await window.webContents.capturePage({x:0,y:0,width:1,height:1},{stayHidden:true,stayAwake:true});
      return;
    }catch(error){
      if(error.message!=='UnknownVizError'||Date.now()>=deadline)throw error;
      await delay(80);
    }
  }
};
