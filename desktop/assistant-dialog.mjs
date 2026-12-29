import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {BrowserWindow,ipcMain,shell} from 'electron'
import {apiTargets} from './api-chat.mjs'
import {apiClients} from '../shared/writing-cli.js'

// 只接收来自本地静态设置页主框架的操作，禁止导航和远程资源。
const dialogs=new Map()
export function registerAssistantDialog() {
  ipcMain.handle('assistant-keys',async(event,action,value)=>{
    const context=dialogs.get(event.sender)
    if (!context || event.senderFrame!==event.sender.mainFrame || event.senderFrame.url!==context.url) throw Error('forbidden')
    const {keys,origin,user,name,window,valid,changed,zh}=context
    if (action==='info') {
      return {...await keys.info(origin,user,name),name,label:apiClients[name],origin,host:apiTargets[name].host,zh}
    }
    if (action==='portal') return shell.openExternal(apiTargets[name].portal)
    if (context.busy) return
    if (action==='cancel') { window.close();return }
    if (action!=='save') throw Error('invalid')
    context.busy=true
    try {
      if (!await valid() || window.isDestroyed()) return 'account'
      await keys.save(origin,user,name,value)
      changed(name)
      context.saved=true
      window.close()
    } catch(error) { return ['invalid','key','storage'].includes(error.message) ? error.message : 'failed' }
    finally {context.busy=false}
  })
}

export function openAssistantDialog(parent,options) {
  const file=path.join(import.meta.dirname,'assistant.html')
  const window=new BrowserWindow({
    parent,modal:true,show:false,width:468,height:514,useContentSize:true,resizable:false,title:'Miraleaf',
    webPreferences:{preload:path.join(import.meta.dirname,'assistant-preload.cjs'),contextIsolation:true,
      nodeIntegration:false,sandbox:true,spellcheck:false,partition:'miraleaf-assistant-settings'},
  })
  const sender=window.webContents
  const entry={...options,window,url:pathToFileURL(file).href}
  dialogs.set(sender,entry)
  sender.setWindowOpenHandler(()=>({action:'deny'}))
  sender.on('will-navigate',event=>event.preventDefault())
  if (process.platform!=='darwin') window.removeMenu()
  window.once('ready-to-show',()=>window.show())
  return new Promise(resolve=>{
    window.once('closed',()=>{
      dialogs.delete(sender)
      resolve({status:entry.saved?'done':'cancelled'})
    })
    window.loadFile(file).catch(()=>{if(!window.isDestroyed())window.destroy()})
  })
}
