const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('assistantKeys',{
  info:()=>ipcRenderer.invoke('assistant-keys','info'),
  portal:()=>ipcRenderer.invoke('assistant-keys','portal'),
  save:fields=>ipcRenderer.invoke('assistant-keys','save',fields),
  cancel:()=>ipcRenderer.invoke('assistant-keys','cancel'),
})
