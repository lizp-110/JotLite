const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { openDesktopStore } = require('../electron/store.cjs')
const { connectionIdentity, createWebDav, defaultUrl, hash } = require('../electron/webdav.cjs')

const connectionKey = config => config ? hash(JSON.stringify([config.url, config.username])) : ''
const publicConnection = config => ({
  url: config?.url ?? defaultUrl,
  username: config?.username ?? '',
  configured: Boolean(config),
})

function createDesktopService(root, credentials) {
  let repository
  let repositoryDirectory
  let connectionDatabase
  let cloudBusy = false

  function settingsDatabase() {
    if (!connectionDatabase) {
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

  function store() {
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

  async function decryptPassword(config) {
    try {
      return await credentials.decrypt(config.encrypted)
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

  function cloud(handler) {
    return async (...args) => {
      if (cloudBusy) throw new Error('正在访问坚果云，请稍后重试')
      cloudBusy = true
      try { return await handler(...args) } finally { cloudBusy = false }
    }
  }

  const handlers = new Map([
    ['storage-load', () => store().load()],
    ['storage-initialize', data => store().initialize(readConnection()
      ? { ...data, notes: [], tasks: [], backups: [], sharedSync: 'synced', sharedRemote: null }
      : data)],
    ['storage-save', (data, changes) => store().save(data, changes)],
    ['storage-drafts', changes => store().saveDrafts(changes)],
    ['cloud-settings', () => publicConnection(readConnection())],
    ['cloud-test', cloud(async input => createWebDav(await prepareConnection(input)).test())],
    ['cloud-configure', cloud(async input => {
      const next = await prepareConnection(input)
      const changed = connectionKey(readConnection()) !== connectionKey(next)
      const { password, ...identity } = next
      await createWebDav(next).test()
      const encrypted = await credentials.encrypt(password)
      writeConnection({ ...identity, encrypted })
      return { settings: publicConnection(identity), changed }
    })],
    ['cloud-disconnect', cloud(() => writeConnection(null))],
    ['cloud-catalog', cloud(async () => (await activeWebDav()).list())],
    ['cloud-read-shared', cloud(async () => (await activeWebDav()).readShared())],
    ['cloud-backup-shared', cloud(async version => {
      if (version !== null && (typeof version !== 'string' || !version)) throw new Error('任务备份版本无效')
      const data = store().load()
      return (await activeWebDav()).backupShared(data, version)
    })],
    ['cloud-download', cloud(async id => (await activeWebDav()).download(id))],
    ['cloud-upload', cloud(async ids => {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error('上传选择无效')
      const selected = new Set(ids)
      const current = store()
      const notes = current.load()?.notes.filter(note => selected.has(note.id) && note.downloaded
        && !note.deleted && note.sync !== 'synced' && note.sync !== 'conflict') ?? []
      return (await activeWebDav()).upload(notes, current.uploadStages)
    })],
  ])

  return {
    handlers,
    close() {
      repository?.close()
      connectionDatabase?.close()
    },
  }
}

module.exports = { createDesktopService }
