const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('settingsApi', {
  get: () => ipcRenderer.invoke('settings:get'),
  save: next => ipcRenderer.invoke('settings:save', next),
  detect: texBin => ipcRenderer.invoke('settings:detect', texBin),
  pickTex: () => ipcRenderer.invoke('settings:pick-tex'),
  installTex: () => ipcRenderer.invoke('settings:install-tex'),
  onProgress: listener => ipcRenderer.on('settings:install-progress', (event, value) => listener(value)),
  onError: listener => ipcRenderer.on('miraleaf:settings-error', (event, value) => listener(value)),
})
