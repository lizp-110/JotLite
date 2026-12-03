const https = require('node:https')
const { createHash } = require('node:crypto')

const defaultUrl = 'https://dav.jianguoyun.com/dav/'
const maxBytes = 32 * 1024 * 1024
const hash = value => createHash('sha256').update(value).digest('hex')
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value)
const bodyPath = id => 'notes/' + id + '.json'
const sharedPath = 'shared.json'

function connectionIdentity(input) {
  let url
  try {
    url = new URL(input?.url?.trim())
  } catch {
    throw new Error('请输入有效的 WebDAV 地址')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('请输入 HTTPS 地址，并将账号和应用密码填在各自的输入框')
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/'
  const username = typeof input?.username === 'string' ? input.username.trim() : ''
  if (!username || /[:\x00-\x1f\x7f]/.test(username)) throw new Error('请输入有效的坚果云账号')
  return { url: url.href, username }
}

function request(url, method, headers, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers, signal: AbortSignal.timeout(20000) }, res => {
      const chunks = []
      let size = 0
      res.on('error', () => reject(new Error('WebDAV 连接中断，请重试')))
      res.on('data', chunk => {
        size += chunk.length
        if (size > maxBytes) {
          reject(new Error('云端文件超过 32 MiB'))
          res.destroy()
        } else chunks.push(chunk)
      })
      res.on('end', () => resolve({
        status: res.statusCode,
        etag: res.headers.etag,
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', () => reject(new Error('无法连接 WebDAV，请检查网络、地址和 HTTPS 证书')))
    req.end(body)
  })
}

function assertResponse(response, expected, operation) {
  if (expected.includes(response.status)) return
  const status = response.status
  if (status === 401) throw new Error('认证失败，请检查账号和应用密码（HTTP 401）')
  if (status === 403) throw new Error('坚果云拒绝访问，请检查应用授权与目录权限（HTTP 403）')
  if (status === 429) throw new Error('坚果云请求过于频繁，请稍后重试（HTTP 429）')
  if (status === 412) throw Object.assign(new Error('云端内容已变化，请刷新目录后重试（HTTP 412）'), { conflict: true })
  throw new Error(operation + '失败（HTTP ' + status + '）')
}

function parseFile(response, label) {
  let value
  try { value = JSON.parse(response.body) } catch { throw new Error(label + '不是有效的 JSON') }
  if (value?.schemaVersion !== 1) throw new Error(label + '的格式版本不受支持')
  return value
}

function validateShared(data) {
  const invalid = () => new Error('任务备份的数据格式无效')
  if (!Array.isArray(data?.categories) || !Array.isArray(data.tasks)) throw invalid()
  const categories = data.categories.map(category => {
    if (!category || !validId(category.id) || typeof category.name !== 'string' ||
      typeof category.parent !== 'string' || typeof category.taskEnabled !== 'boolean') throw invalid()
    const { id, name, parent, taskEnabled } = category
    return { id, name, parent, taskEnabled }
  })
  const parents = new Map(categories.map(category => [category.id, category.parent]))
  if (parents.size !== categories.length) throw invalid()
  for (const category of categories) {
    const visited = new Set([category.id])
    for (let id = category.parent; id; id = parents.get(id)) {
      if (visited.has(id) || !parents.has(id)) throw invalid()
      visited.add(id)
    }
  }
  const taskIds = new Set()
  const tasks = data.tasks.map(task => {
    if (!task || !validId(task.id) || taskIds.has(task.id) || typeof task.title !== 'string' ||
      (task.category !== '' && !parents.has(task.category)) || !['high', 'normal', 'low'].includes(task.priority) ||
      typeof task.due !== 'string' || !Number.isSafeInteger(task.created) || typeof task.done !== 'boolean' ||
      !Array.isArray(task.noteIds) || !task.noteIds.every(validId) ||
      new Set(task.noteIds).size !== task.noteIds.length) throw invalid()
    taskIds.add(task.id)
    const { id, title, category, priority, due, created, done, noteIds } = task
    return { id, title, category, priority, due, created, done, noteIds }
  })
  return { categories, tasks }
}

function metadata(entry) {
  const { id, title, category, updated, pinned, deleted, bodyHash } = entry
  return { id, title, category, updated, pinned, ...(deleted === undefined ? {} : { deleted }),
    bodyHash, bodyPath: bodyPath(id) }
}

function validateEntry(entry) {
  if (!entry || !validId(entry.id) || typeof entry.title !== 'string' || typeof entry.category !== 'string'
    || !Number.isSafeInteger(entry.updated) || typeof entry.pinned !== 'boolean'
    || (entry.deleted !== undefined && !Number.isSafeInteger(entry.deleted))
    || !isHash(entry.bodyHash) || entry.bodyPath !== bodyPath(entry.id)) throw new Error('云端目录条目格式无效')
  return metadata(entry)
}

function version(entry) {
  return hash(JSON.stringify(metadata(entry)))
}

function createWebDav(config, transport = request) {
  const root = new URL('JotLite/', config.url)
  const authorization = 'Basic ' + Buffer.from(config.username + ':' + config.password, 'utf8').toString('base64')
  const send = (method, url, headers, body) => transport(url, method, { Authorization: authorization, ...headers }, body)
  const call = (method, file, headers, body) => send(method, new URL(file, root), headers, body)

  async function ensureFolder(folder) {
    const found = await call('PROPFIND', folder, { Depth: '0' })
    if (found.status !== 404) return assertResponse(found, [207], '检查同步目录')
    const created = await call('MKCOL', folder)
    if (created.status === 405) {
      assertResponse(await call('PROPFIND', folder, { Depth: '0' }), [207], '检查同步目录')
    } else assertResponse(created, [200, 201, 204], '创建同步目录')
  }

  async function readIndex() {
    const response = await call('GET', 'index.json')
    if (response.status === 404) return { entries: [], etag: undefined, exists: false }
    assertResponse(response, [200], '读取云端目录')
    const value = parseFile(response, '云端目录')
    if (!Array.isArray(value.notes)) throw new Error('云端目录缺少笔记列表')
    const entries = value.notes.map(validateEntry)
    if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('云端目录包含重复笔记')
    return { entries, etag: response.etag, exists: true }
  }

  async function put(file, content, previous) {
    if (previous.exists && !previous.etag) throw new Error('云端没有提供版本标识，无法安全覆盖文件')
    const payload = Buffer.from(content, 'utf8')
    if (payload.length > maxBytes) throw new Error('待上传文件超过 32 MiB')
    const condition = previous.exists ? { 'If-Match': previous.etag } : { 'If-None-Match': '*' }
    assertResponse(await call('PUT', file, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': payload.length,
      ...condition,
    }, payload), [200, 201, 204], '写入云端文件')
  }

  async function uploadOne(note, stages) {
    const content = JSON.stringify({ schemaVersion: 1, noteId: note.id,
      content: note.bodyDocument ?? note.body, bodyText: note.body, attachments: [] })
    const desired = metadata({ ...note, deleted: undefined, bodyHash: hash(content) })
    const desiredVersion = version(desired)
    const index = await readIndex()
    const current = index.entries.find(entry => entry.id === note.id)
    const currentVersion = current ? version(current) : undefined
    const previousAttempt = stages?.get(note.id)
    if (currentVersion !== note.remoteVersion && currentVersion !== desiredVersion
      && (!currentVersion || currentVersion !== previousAttempt?.targetVersion)) {
      return { id: note.id, status: 'conflict', message: '云端目录版本已变化' }
    }
    if (index.exists && !index.etag && (!current || version(current) !== desiredVersion)) {
      throw new Error('云端目录没有提供版本标识，无法安全更新')
    }
    const body = await call('GET', desired.bodyPath)
    const exists = body.status !== 404
    let currentHash
    if (exists) {
      assertResponse(body, [200], '检查云端正文')
      currentHash = hash(body.body)
      const staged = previousAttempt && previousAttempt.baseVersion === currentVersion
        && (previousAttempt.bodyHash === currentHash || previousAttempt.previousHash === currentHash)
      if (currentHash !== desired.bodyHash && currentHash !== current?.bodyHash && !staged) {
        return { id: note.id, status: 'conflict', message: '云端正文版本已变化' }
      }
    } else if (current) {
      return { id: note.id, status: 'conflict', message: '云端目录中的正文文件缺失' }
    }
    if (currentHash !== desired.bodyHash || currentVersion !== desiredVersion) {
      stages?.set(note.id, { baseVersion: currentVersion, previousHash: currentHash,
        bodyHash: desired.bodyHash, targetVersion: desiredVersion })
    }
    if (currentHash !== desired.bodyHash) {
      await put(desired.bodyPath, content, { exists, etag: body.etag })
    }
    if (!current || version(current) !== desiredVersion) {
      const latest = await readIndex()
      const latestEntry = latest.entries.find(entry => entry.id === note.id)
      const latestVersion = latestEntry ? version(latestEntry) : undefined
      if (latestVersion !== desiredVersion) {
        if (latestVersion !== currentVersion) {
          return { id: note.id, status: 'conflict', message: '上传期间云端目录版本已变化' }
        }
        const notes = [...latest.entries.filter(entry => entry.id !== note.id), desired]
        await put('index.json', JSON.stringify({ schemaVersion: 1, notes }), latest)
      }
    }
    return { id: note.id, status: 'synced', version: desiredVersion }
  }

  return {
    async test() {
      assertResponse(await send('PROPFIND', new URL(config.url), { Depth: '0' }), [207], '连接 WebDAV')
    },
    async list() {
      const index = await readIndex()
      return index.entries.map(entry => ({ ...entry, version: version(entry) }))
    },
    async readShared() {
      const response = await call('GET', sharedPath)
      if (response.status === 404) return null
      assertResponse(response, [200], '读取云端任务备份')
      const file = parseFile(response, '云端任务备份')
      if (!Number.isSafeInteger(file.savedAt) || file.savedAt <= 0 || file.savedAt > 8.64e15) {
        throw new Error('云端任务备份的时间无效')
      }
      return { savedAt: file.savedAt, version: response.etag ?? null, ...validateShared(file) }
    },
    async backupShared(data, version) {
      const shared = validateShared(data)
      await ensureFolder('')
      const savedAt = Date.now()
      try {
        await put(sharedPath, JSON.stringify({ schemaVersion: 1, savedAt, ...shared }), {
          exists: version !== null, etag: version,
        })
      } catch (error) {
        if (!error.conflict) throw error
        throw new Error('云端任务备份已变化，请重新点击「备份任务到云端」并核对最新版本')
      }
      return savedAt
    },
    async download(id) {
      if (!validId(id)) throw new Error('笔记标识无效')
      const entry = (await readIndex()).entries.find(note => note.id === id && !note.deleted)
      if (!entry) throw new Error('云端找不到该笔记，请刷新目录')
      const response = await call('GET', entry.bodyPath)
      assertResponse(response, [200], '下载云端正文')
      if (hash(response.body) !== entry.bodyHash) throw new Error('云端目录与正文版本不一致，请稍后重试')
      const data = parseFile(response, '云端正文')
      const plain = typeof data.content === 'string'
      if (data.noteId !== id || typeof data.bodyText !== 'string'
        || (!plain && data.content?.type !== 'doc')) throw new Error('云端正文格式无效')
      return { entry: { ...entry, version: version(entry) }, body: data.bodyText,
        ...(plain ? {} : { bodyDocument: data.content }) }
    },
    async upload(notes, stages) {
      if (!notes.length) return []
      await ensureFolder('')
      await ensureFolder('notes/')
      const results = []
      for (const note of notes) {
        try {
          if (!validId(note.id)) throw new Error('笔记标识无效')
          results.push(await uploadOne(note, stages))
        } catch (error) {
          results.push({ id: note.id, status: error.conflict ? 'conflict' : 'failed', message: error.message })
          if (/HTTP (401|403|429)\b/.test(error.message)) break
        }
      }
      return results
    },
  }
}

module.exports = { connectionIdentity, createWebDav, defaultUrl, hash }
