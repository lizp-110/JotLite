const { contextBridge, ipcRenderer } = require('electron')

if (process.platform === 'win32') {
  contextBridge.exposeInMainWorld('jotliteWindow', {
    action: action => ipcRenderer.send('jotlite:window-action', action),
  })
}

contextBridge.exposeInMainWorld('jotliteStore', {
  load: () => ipcRenderer.invoke('jotlite:storage-load'),
  initialize: data => ipcRenderer.invoke('jotlite:storage-initialize', data),
  save: (data, changes) => ipcRenderer.invoke('jotlite:storage-save', data, changes),
  saveDrafts: changes => ipcRenderer.invoke('jotlite:storage-drafts', changes),
  onCloseRequest: callback => {
    const receive = () => callback()
    ipcRenderer.on('jotlite:storage-request-close', receive)
    ipcRenderer.send('jotlite:storage-watch-close')
    return () => ipcRenderer.removeListener('jotlite:storage-request-close', receive)
  },
  closeAfterSave: () => ipcRenderer.send('jotlite:storage-close-after-save'),
})

contextBridge.exposeInMainWorld('jotliteCloud', {
  settings: () => ipcRenderer.invoke('jotlite:cloud-settings'),
  test: input => ipcRenderer.invoke('jotlite:cloud-test', input),
  configure: input => ipcRenderer.invoke('jotlite:cloud-configure', input),
  disconnect: () => ipcRenderer.invoke('jotlite:cloud-disconnect'),
  catalog: () => ipcRenderer.invoke('jotlite:cloud-catalog'),
  readShared: () => ipcRenderer.invoke('jotlite:cloud-read-shared'),
  backupShared: version => ipcRenderer.invoke('jotlite:cloud-backup-shared', version),
  download: id => ipcRenderer.invoke('jotlite:cloud-download', id),
  upload: ids => ipcRenderer.invoke('jotlite:cloud-upload', ids),
})
