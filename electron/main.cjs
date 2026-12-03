const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { DatabaseSync } = require('node:sqlite')
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron')
const { openDesktopStore } = require('./store.cjs')
const { connectionIdentity, createWebDav, defaultUrl, hash } = require('./webdav.cjs')

const editorValidation = process.argv.includes('--validate-editor')
const entry = editorValidation
  ? path.join(__dirname, '..', 'validation', 'editor', 'dist', 'index.html')
  : path.join(__dirname, '..', 'dist', 'index.html')
const entryUrl = pathToFileURL(entry).href
const customFrame = process.platform === 'win32' && !editorValidation
const flushOnClose = new WeakSet()
let repository
let repositoryDirectory
let connectionDatabase
let cloudBusy = false

function senderWindow(event) {
  const frame = event.senderFrame
  if (editorValidation || !frame || frame.parent !== null || frame.url !== entryUrl) return null
  return BrowserWindow.fromWebContents(event.sender)
}

function storeFor(event) {
  if (!senderWindow(event)) throw new Error('无法访问笔记存储')
  const root = app.getPath('userData')
  const key = connectionKey(readConnection())
  const directory = key ? path.join(root, 'accounts', key) : root
  if (directory !== repositoryDirectory) {
    const current = openDesktopStore(directory)
    repository?.close()
    repository = current
    repositoryDirectory = directory
  }
  return repository
}

const connectionKey = config => config ? hash(JSON.stringify([config.url, config.username])) : ''

function settingsDatabase() {
  if (!connectionDatabase) {
    const root = app.getPath('userData')
    fs.mkdirSync(root, { recursive: true })
    const db = new DatabaseSync(path.join(root, 'webdav-settings.db'))
    try {
      db.exec('CREATE TABLE IF NOT EXISTS connection (id INTEGER PRIMARY KEY CHECK(id=1), url TEXT NOT NULL, username TEXT NOT NULL, encrypted TEXT NOT NULL) STRICT')
      connectionDatabase = db
    } catch (error) {
      db.close()
      throw error
    }
  }
  return connectionDatabase
}

function readConnection() {
  return settingsDatabase().prepare('SELECT url, username, encrypted FROM connection WHERE id = 1').get() ?? null
}

function writeConnection(config) {
  const db = settingsDatabase()
  if (config) db.prepare('INSERT OR REPLACE INTO connection VALUES (1, ?, ?, ?)').run(config.url, config.username, config.encrypted)
  else db.prepare('DELETE FROM connection WHERE id = 1').run()
}

function publicConnection(config) {
  return { url: config?.url ?? defaultUrl, username: config?.username ?? '', configured: Boolean(config) }
}

async function decryptPassword(config) {
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(config.encrypted, 'base64'))).result
  } catch {
    throw new Error('无法读取已保存的应用密码，请在设置中重新输入')
  }
}

async function prepareConnection(input) {
  const identity = connectionIdentity(input)
  const saved = readConnection()
  const sameConnection = connectionKey(saved) === connectionKey(identity)
  const supplied = typeof input.password === 'string' ? input.password.trim() : ''
  const password = supplied || (sameConnection ? await decryptPassword(saved) : '')
  if (!password) throw new Error('请输入坚果云应用密码')
  return { ...identity, password }
}

async function activeWebDav() {
  const config = readConnection()
  if (!config) throw new Error('请先在设置中连接坚果云')
  return createWebDav({ ...config, password: await decryptPassword(config) })
}

function registerCloud(channel, handler) {
  ipcMain.handle('jotlite:cloud-' + channel, async (event, ...args) => {
    if (!senderWindow(event)) throw new Error('无法访问坚果云接口')
    if (cloudBusy) throw new Error('正在访问坚果云，请稍后重试')
    cloudBusy = true
    try { return await handler(event, ...args) } finally { cloudBusy = false }
  })
}

ipcMain.handle('jotlite:cloud-settings', event => {
  if (!senderWindow(event)) throw new Error('无法访问坚果云设置')
  return publicConnection(readConnection())
})
registerCloud('test', async (_event, input) => createWebDav(await prepareConnection(input)).test())
registerCloud('configure', async (_event, input) => {
  const next = await prepareConnection(input)
  const changed = connectionKey(readConnection()) !== connectionKey(next)
  const { password, ...identity } = next
  await createWebDav(next).test()
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('系统凭据存储不可用')
  const encrypted = (await safeStorage.encryptStringAsync(password)).toString('base64')
  writeConnection({ ...identity, encrypted })
  return { settings: publicConnection(identity), changed }
})
registerCloud('disconnect', () => writeConnection(null))
registerCloud('catalog', async () => (await activeWebDav()).list())
registerCloud('read-shared', async () => (await activeWebDav()).readShared())
registerCloud('backup-shared', async (event, version) => {
  if (version !== null && (typeof version !== 'string' || !version)) throw new Error('任务备份版本无效')
  const data = storeFor(event).load()
  return (await activeWebDav()).backupShared(data, version)
})
registerCloud('download', async (_event, id) => (await activeWebDav()).download(id))
registerCloud('upload', async (event, ids) => {
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error('上传选择无效')
  const selected = new Set(ids)
  const store = storeFor(event)
  const notes = store.load()?.notes.filter(note => selected.has(note.id) && note.downloaded
    && !note.deleted && note.sync !== 'synced' && note.sync !== 'conflict') ?? []
  return (await activeWebDav()).upload(notes, store.uploadStages)
})

ipcMain.handle('jotlite:storage-load', event => storeFor(event).load())
ipcMain.handle('jotlite:storage-initialize', (event, data) => storeFor(event).initialize(readConnection()
  ? { ...data, notes: [], tasks: [], backups: [], sharedSync: 'synced', sharedRemote: null }
  : data))
ipcMain.handle('jotlite:storage-save', (event, data, changes) => storeFor(event).save(data, changes))
ipcMain.handle('jotlite:storage-drafts', (event, changes) => storeFor(event).saveDrafts(changes))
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
  repository?.close()
  connectionDatabase?.close()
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
