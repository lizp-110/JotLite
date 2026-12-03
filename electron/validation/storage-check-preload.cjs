const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('jotliteStorageCheck', {
  run: () => ipcRenderer.invoke('jotlite:a03:run'),
})
