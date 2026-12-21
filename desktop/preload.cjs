const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('hanama', {
  performanceEnabled: process.argv.includes('--hanama-performance'),
  performanceEvent: value => {if(process.argv.includes('--hanama-performance'))ipcRenderer.send('hanama:performance',value);},
  invoke: async (action, payload) => {
    try{return await ipcRenderer.invoke('hanama', action, payload);}
    catch(error){throw Error(error.message.replace(/^Error invoking remote method 'hanama': (?:Error: )?/,''));}
  },
  onQuality: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:quality',fn);return ()=>ipcRenderer.removeListener('hanama:quality',fn);},
  onChatChanged: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:chat-changed',fn);return ()=>ipcRenderer.removeListener('hanama:chat-changed',fn);},
  onChatDraft: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:chat-draft',fn);return ()=>ipcRenderer.removeListener('hanama:chat-draft',fn);},
  onTagInsert: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:tag-insert',fn);return ()=>ipcRenderer.removeListener('hanama:tag-insert',fn);},
  onBookJob: callback => {const listener=(_event,value)=>callback(value);ipcRenderer.on('hanama:book-job',listener);return ()=>ipcRenderer.removeListener('hanama:book-job',listener);},
  onBatchRedraw: callback => {const listener=(_event,value)=>callback(value);ipcRenderer.on('hanama:batch-redraw',listener);return ()=>ipcRenderer.removeListener('hanama:batch-redraw',listener);},
  onConsole: callback => {const listener=(_event,entry)=>callback(entry);ipcRenderer.on('hanama:console',listener);return ()=>ipcRenderer.removeListener('hanama:console',listener);},
  onState: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:state',fn);return ()=>ipcRenderer.removeListener('hanama:state',fn);},
  onSave: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:save',fn);return ()=>ipcRenderer.removeListener('hanama:save',fn);},
  onBusy: callback => {const fn=(_e,busy,tasks)=>callback(busy,tasks);ipcRenderer.on('hanama:busy',fn);return ()=>ipcRenderer.removeListener('hanama:busy',fn);},
  onPanelClosed: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:panel-closed',fn);return ()=>ipcRenderer.removeListener('hanama:panel-closed',fn);},
  onImageLocation: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:image-location',fn);return ()=>ipcRenderer.removeListener('hanama:image-location',fn);},
  onPick: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:pick',fn);return ()=>ipcRenderer.removeListener('hanama:pick',fn);},
  onSelection: callback => {const fn=(_e,data)=>callback(data);ipcRenderer.on('hanama:selection',fn);return ()=>ipcRenderer.removeListener('hanama:selection',fn);},
});
