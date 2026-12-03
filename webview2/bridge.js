(() => {
  if (window.top !== window || location.href !== 'https://jotlite.local/index.html') return

  const webview = window.chrome.webview
  const integratedFrame = window.jotliteIntegratedFrame === true
  const pending = new Map()
  const closeListeners = new Set()
  let nextId = 0

  function invoke(method, ...args) {
    return new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      try {
        webview.postMessage({ type: 'invoke', id, method, args })
      } catch (error) {
        pending.delete(id)
        reject(error)
      }
    })
  }

  webview.addEventListener('message', ({ data }) => {
    if (data.type === 'window-caption') {
      document.documentElement.style.setProperty('--native-caption-width', data.width + 'px')
    } else if (data.type === 'request-close') {
      for (const callback of closeListeners) callback()
    } else if (data.type === 'result') {
      const request = pending.get(data.id)
      if (!request) return
      pending.delete(data.id)
      if (data.ok) request.resolve(data.value)
      else request.reject(new Error(data.error))
    }
  })

  if (integratedFrame) {
    Object.defineProperty(window, 'jotliteChrome', { value: Object.freeze({
      setTheme: theme => webview.postMessage({ type: 'window-theme', theme }),
    }) })
  }

  Object.defineProperties(window, {
    jotliteStore: { value: Object.freeze({
      load: () => invoke('storage-load'),
      initialize: data => invoke('storage-initialize', data),
      save: (data, changes) => invoke('storage-save', data, changes),
      saveDrafts: changes => invoke('storage-drafts', changes),
      onCloseRequest(callback) {
        closeListeners.add(callback)
        if (closeListeners.size === 1) webview.postMessage({ type: 'watch-close' })
        return () => {
          closeListeners.delete(callback)
          if (!closeListeners.size) webview.postMessage({ type: 'unwatch-close' })
        }
      },
      closeAfterSave: () => webview.postMessage({ type: 'close-after-save' }),
    }) },
    jotliteCloud: { value: Object.freeze({
      settings: () => invoke('cloud-settings'),
      test: input => invoke('cloud-test', input),
      configure: input => invoke('cloud-configure', input),
      disconnect: () => invoke('cloud-disconnect'),
      catalog: () => invoke('cloud-catalog'),
      readShared: () => invoke('cloud-read-shared'),
      backupShared: version => invoke('cloud-backup-shared', version),
      download: id => invoke('cloud-download', id),
      upload: ids => invoke('cloud-upload', ids),
    }) },
  })
})()
