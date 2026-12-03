const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const localOnly = process.argv.at(-1) === '--local-only'
const phase = process.argv.at(localOnly ? -2 : -1)
const profileDir = process.env.JOTLITE_A03_PROFILE
const secret = process.env.JOTLITE_A03_SECRET
assert.ok(['write', 'read'].includes(phase) && profileDir && secret, '请通过 npm 验证命令运行')
const electron = localOnly ? null : require('electron')

const note = {
  id: 'a03-note',
  title: '离线笔记验证',
  body: {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '你好，JotLite！' }] }],
  },
}
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a52QAAAAASUVORK5CYII=',
  'base64',
)

function checkDatabase(file) {
  const writing = phase === 'write'
  const db = new DatabaseSync(file, { readOnly: !writing })

  try {
    if (writing) {
      db.exec('CREATE TABLE probe_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, body_json TEXT NOT NULL) STRICT')
      db.exec('BEGIN IMMEDIATE')
      db.prepare('INSERT INTO probe_notes VALUES (?, ?, ?)').run(note.id, note.title, JSON.stringify(note.body))
      db.exec('COMMIT')

      db.exec('BEGIN IMMEDIATE')
      try {
        db.prepare('UPDATE probe_notes SET title = ? WHERE id = ?').run('应该回滚的修改', note.id)
        assert.throws(() => db.prepare('INSERT INTO probe_notes VALUES (?, ?, ?)').run(note.id, note.title, '{}'),
          /UNIQUE constraint failed/)
      } finally {
        db.exec('ROLLBACK')
      }
    }

    const saved = db.prepare('SELECT title, body_json FROM probe_notes WHERE id = ?').get(note.id)
    assert.equal(saved?.title, note.title)
    assert.deepEqual(JSON.parse(saved.body_json), note.body)
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    return db.prepare('SELECT sqlite_version() AS version').get().version
  } finally {
    db.close()
  }
}

async function checkAttachments(root) {
  const pending = path.join(root, 'attachments', 'pending')
  const cache = path.join(root, 'attachments', 'cache')
  const pendingImage = path.join(pending, 'a03.png')
  const cachedImage = path.join(cache, 'a03.png')
  const original = path.join(root, 'input.png')

  if (phase === 'write') {
    await fs.mkdir(pending, { recursive: true })
    await fs.mkdir(cache, { recursive: true })
    await fs.writeFile(original, image)
    await fs.copyFile(original, pendingImage)
    await fs.unlink(original)
    await fs.copyFile(pendingImage, cachedImage)
  }

  await assert.rejects(fs.access(original), { code: 'ENOENT' })
  assert.ok((await fs.readFile(pendingImage)).equals(image), '待上传附件内容不匹配')
  assert.ok((await fs.readFile(cachedImage)).equals(image), '缓存附件内容不匹配')
}

async function checkCredentials(safeStorage, root, databaseFile) {
  assert.ok(await safeStorage.isAsyncEncryptionAvailable(), '系统凭据加密不可用')
  const credentialsFile = path.join(root, 'credentials.bin')

  if (phase === 'write') {
    const encrypted = await safeStorage.encryptStringAsync(secret)
    await fs.writeFile(credentialsFile, encrypted, { flag: 'wx' })
  }

  const encrypted = await fs.readFile(credentialsFile)
  for (const bytes of [encrypted, await fs.readFile(databaseFile)]) {
    assert.ok(!bytes.includes(Buffer.from(secret)), '存储文件含有凭据明文')
  }

  const decrypted = await safeStorage.decryptStringAsync(encrypted)
  assert.ok(decrypted.result === secret, '凭据解密结果不匹配')
}

async function runStorageCheck(root, safeStorage) {
  const databaseFile = path.join(root, 'notes.db')
  const sqlite = checkDatabase(databaseFile)
  await checkAttachments(root)
  if (safeStorage) await checkCredentials(safeStorage, root, databaseFile)

  return {
    phase,
    electron: process.versions.electron,
    node: process.versions.node,
    sqlite,
    database: phase === 'write' ? 'commit-and-rollback-verified' : 'reopened-and-read',
    attachments: 'pending-and-cache-verified',
    credentials: safeStorage ? 'encrypted-round-trip-verified' : 'skipped',
    ipc: safeStorage ? 'verified' : 'skipped',
  }
}

async function runDesktopCheck() {
  const { app, BrowserWindow, ipcMain, safeStorage } = electron
  app.setPath('userData', profileDir)
  app.setPath('sessionData', profileDir)
  await app.whenReady()

  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'storage-check-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  const channel = 'jotlite:a03:run'
  const page = `data:text/html,${encodeURIComponent('<meta charset="utf-8"><title>JotLite A03</title>')}`
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  ipcMain.handle(channel, (event) => {
    const frame = event.senderFrame
    assert.ok(event.sender === window.webContents && frame?.url === page && frame.parent === null,
      '无效的 A03 验证页面')
    return runStorageCheck(app.getPath('userData'), safeStorage)
  })

  try {
    await window.loadURL(page)
    return await window.webContents.executeJavaScript('window.jotliteStorageCheck.run()')
  } finally {
    ipcMain.removeHandler(channel)
  }
}

const reportFile = path.join(profileDir, `${phase}-result.json`)

async function main() {
  const result = await (localOnly ? runStorageCheck(profileDir) : runDesktopCheck())
  await fs.writeFile(reportFile, JSON.stringify(result))
  electron?.app.exit(0)
}

main().catch(async (error) => {
  await fs.writeFile(reportFile, JSON.stringify({ phase, error: error.message })).catch(() => {})
  electron?.app.exit(1)
  process.exitCode = 1
})
