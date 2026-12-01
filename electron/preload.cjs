const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('planaSecureStorage', {
  status: () => ipcRenderer.invoke('plana-secure-storage:status'),
  initialize: (password, data) => ipcRenderer.invoke('plana-secure-storage:initialize', password, data),
  unlock: (password) => ipcRenderer.invoke('plana-secure-storage:unlock', password),
  save: (password, data) => ipcRenderer.invoke('plana-secure-storage:save', password, data),
})

