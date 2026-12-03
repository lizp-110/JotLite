const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron')
const { createDesktopService } = require('../desktop/service.cjs')

const editorValidation = process.argv.includes('--validate-editor')
const entry = editorValidation
  ? path.join(__dirname, '..', 'validation', 'editor', 'dist', 'index.html')
  : path.join(__dirname, '..', 'dist', 'index.html')
const entryUrl = pathToFileURL(entry).href
const customFrame = process.platform === 'win32' && !editorValidation
const flushOnClose = new WeakSet()
const service = createDesktopService(app.getPath('userData'), {
  async encrypt(password) {
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('系统凭据存储不可用')
    return (await safeStorage.encryptStringAsync(password)).toString('base64')
  },
  async decrypt(encrypted) {
    return (await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'))).result
  },
})

function senderWindow(event) {
  const frame = event.senderFrame
  if (editorValidation || !frame || frame.parent !== null || frame.url !== entryUrl) return null
  return BrowserWindow.fromWebContents(event.sender)
}

for (const [method, handler] of service.handlers) {
  ipcMain.handle('jotlite:' + method, (event, ...args) => {
    if (!senderWindow(event)) throw new Error('无法访问桌面接口')
    return handler(...args)
  })
}

ipcMain.on('jotlite:storage-watch-close', event => {
  const window = senderWindow(event)
  if (window) flushOnClose.add(window)
})
ipcMain.on('jotlite:storage-close-after-save', event => {
  const window = senderWindow(event)
  if (window && flushOnClose.delete(window)) window.close()
})

ipcMain.on('jotlite:window-action', (event, action) => {
  const window = senderWindow(event)
  if (!window) return

  switch (action) {
    case 'minimize':
      window.minimize()
      break
    case 'maximize':
      if (window.isMaximized()) window.unmaximize()
      else window.maximize()
      break
    case 'close':
      window.close()
      break
  }
})

function createWindow() {
  const window = new BrowserWindow({
    title: editorValidation ? 'JotLite · 编辑器验证' : 'JotLite',
    width: 1080,
    height: 720,
    minWidth: 480,
    minHeight: 360,
    frame: !customFrame,
    webPreferences: {
      ...(!editorValidation ? { preload: path.join(__dirname, 'preload.cjs') } : {}),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('render-process-gone', () => flushOnClose.delete(window))
  window.on('close', event => {
    if (!flushOnClose.has(window)) return
    event.preventDefault()
    window.webContents.send('jotlite:storage-request-close')
  })
  return window.loadFile(entry)
}

function openWindow() {
  return createWindow().catch((error) => {
    console.error('Could not open JotLite:', error)
    app.exit(1)
  })
}

app.on('will-quit', () => {
  service.close()
})

if (!editorValidation && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })

  app.whenReady().then(() => {
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void openWindow()
      }
    })

    return openWindow()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
