const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const migrations = ['001-desktop.sql', '002-task-note-links.sql', '003-limit-local-backups.sql', '004-note-drafts.sql']
  .map(file => path.join(__dirname, 'migrations', file))
const sharedResource = 'data.json'
const noteResource = id => 'notes/' + id + '.json'
const encode = value => value == null ? null : JSON.stringify(value)
const decode = value => value === null ? null : JSON.parse(value)

function readNoteBody(row) {
  const stored = decode(row.body_json)
  return typeof stored === 'string'
    ? { body: stored }
    : { body: row.body_text, bodyDocument: stored }
}

function transaction(db, work, mode = 'IMMEDIATE') {
  db.exec('BEGIN ' + mode)
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function migrate(db) {
  transaction(db, () => {
    const current = db.prepare('PRAGMA user_version').get().user_version
    if (current > migrations.length) throw new Error('该笔记数据库由更新版本的 JotLite 创建')
    for (let version = current; version < migrations.length; version += 1) {
      db.exec(fs.readFileSync(migrations[version], 'utf8'))
      db.exec('PRAGMA user_version = ' + (version + 1))
    }
  })
}

function createTableWriter(db, table, columns) {
  const select = db.prepare('SELECT id FROM ' + table)
  const remove = db.prepare('DELETE FROM ' + table + ' WHERE id = ?')
  const assignments = columns.slice(1).map(column => column + ' = excluded.' + column)
  const insert = db.prepare(
    'INSERT INTO ' + table + ' (' + columns.join(', ') + ') VALUES (' +
    columns.map(() => '?').join(', ') + ') ON CONFLICT(id) DO UPDATE SET ' + assignments.join(', '),
  )

  return rows => {
    const retained = new Set()
    for (const row of rows) {
      if (retained.has(row[0])) throw new Error('数据中存在重复标识')
      insert.run(...row)
      retained.add(row[0])
    }
    for (const { id } of select.all()) {
      if (!retained.has(id)) remove.run(id)
    }
  }
}

function openDesktopStore(directory) {
  fs.mkdirSync(directory, { recursive: true })
  for (const folder of ['attachments/pending', 'attachments/cache', 'backups']) {
    fs.mkdirSync(path.join(directory, folder), { recursive: true })
  }

  const db = new DatabaseSync(path.join(directory, 'notes.db'), { enableForeignKeyConstraints: true })
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    migrate(db)
    return createRepository(db)
  } catch (error) {
    db.close()
    throw error
  }
}

function createRepository(db) {
  const categories = createTableWriter(db, 'categories', ['id', 'name', 'parent_id', 'task_enabled', 'position'])
  const notes = createTableWriter(db, 'notes', [
    'id', 'title', 'category_id', 'body_json', 'body_text', 'updated_at', 'pinned', 'downloaded', 'deleted_at', 'remote_json', 'position',
  ])
  const tasks = createTableWriter(db, 'tasks', ['id', 'title', 'category_id', 'priority', 'due_date', 'created_at', 'completed', 'position'])
  const statuses = createTableWriter(db, 'sync_state', ['id', 'status', 'dirty', 'remote_version', 'last_error'])
  const backups = createTableWriter(db, 'backups', ['id', 'kind', 'created_at', 'label', 'value_json', 'position'])
  const addLink = db.prepare('INSERT INTO note_task_links (task_id, note_id, position) VALUES (?, ?, ?)')
  const readSettings = db.prepare('SELECT theme, accent, shared_remote_json FROM settings WHERE id = 1')
  const writeSettings = db.prepare('INSERT INTO settings VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET theme = excluded.theme, accent = excluded.accent, shared_remote_json = excluded.shared_remote_json')
  const selectCategories = db.prepare('SELECT * FROM categories ORDER BY position')
  const selectNotes = db.prepare('SELECT * FROM notes ORDER BY position')
  const selectTasks = db.prepare('SELECT * FROM tasks ORDER BY position')
  const selectLinks = db.prepare('SELECT task_id, note_id FROM note_task_links ORDER BY task_id, position')
  const selectStatuses = db.prepare('SELECT id, status, remote_version, last_error FROM sync_state')
  const readUploadStage = db.prepare('SELECT retry_stage FROM sync_state WHERE id = ?')
  const writeUploadStage = db.prepare('UPDATE sync_state SET retry_stage = ? WHERE id = ?')
  const selectBackups = db.prepare('SELECT * FROM backups ORDER BY position')
  const selectDrafts = db.prepare('SELECT note_id, content_json FROM note_drafts')
  const updateDraft = db.prepare('INSERT INTO note_drafts VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET content_json = excluded.content_json')
  const deleteDraft = db.prepare('DELETE FROM note_drafts WHERE note_id = ?')

  function writeDrafts(changes) {
    for (const [id, draft] of changes) {
      if (draft === null) deleteDraft.run(id)
      else updateDraft.run(id, encode(draft))
    }
  }

  function read() {
    const settings = readSettings.get()
    if (!settings) return null

    const states = new Map(selectStatuses.all().map(row => [row.id, row]))
    const taskLinks = new Map()
    for (const { task_id: taskId, note_id: noteId } of selectLinks.all()) {
      const ids = taskLinks.get(taskId) ?? []
      ids.push(noteId)
      taskLinks.set(taskId, ids)
    }

    return {
      drafts: selectDrafts.all().map(row => [row.note_id, decode(row.content_json)]),
      theme: settings.theme,
      accent: settings.accent,
      categories: selectCategories.all().map(row => ({
        id: row.id, name: row.name, parent: row.parent_id ?? '', taskEnabled: Boolean(row.task_enabled),
      })),
      notes: selectNotes.all().map(row => ({
        id: row.id, title: row.title, ...readNoteBody(row), category: row.category_id ?? '',
        updated: row.updated_at, pinned: Boolean(row.pinned), downloaded: Boolean(row.downloaded),
        sync: states.get(noteResource(row.id))?.status ?? 'saved',
        ...(states.get(noteResource(row.id))?.remote_version ? { remoteVersion: states.get(noteResource(row.id)).remote_version } : {}),
        ...(states.get(noteResource(row.id))?.last_error ? { syncError: states.get(noteResource(row.id)).last_error } : {}),
        ...(row.deleted_at !== null ? { deleted: row.deleted_at } : {}),
        ...(row.remote_json !== null ? { remote: decode(row.remote_json) } : {}),
      })),
      tasks: selectTasks.all().map(row => ({
        id: row.id, title: row.title, category: row.category_id ?? '', priority: row.priority,
        due: row.due_date ?? '', created: row.created_at, done: Boolean(row.completed), noteIds: taskLinks.get(row.id) ?? [],
      })),
      backups: selectBackups.all().map(row => ({
        id: row.id, kind: row.kind, date: row.created_at, label: row.label, value: decode(row.value_json),
      })),
      sharedSync: states.get(sharedResource)?.status ?? 'saved',
      sharedRemote: decode(settings.shared_remote_json),
    }
  }

  function write(data) {
    // Restoring an earlier shared snapshot can leave notes in a removed category.
    const categoryIds = new Set(data.categories.map(category => category.id))
    const categoryId = id => categoryIds.has(id) ? id : null

    categories(data.categories.map((item, index) => [
      item.id, item.name, categoryId(item.parent), Number(item.taskEnabled), index,
    ]))
    notes(data.notes.map((item, index) => [
      item.id, item.title, categoryId(item.category), encode(item.bodyDocument ?? item.body), item.body,
      item.updated, Number(item.pinned), Number(item.downloaded), item.deleted ?? null, encode(item.remote), index,
    ]))
    tasks(data.tasks.map((item, index) => [
      item.id, item.title, categoryId(item.category), item.priority, item.due || null, item.created, Number(item.done), index,
    ]))

    db.exec('DELETE FROM note_task_links')
    for (const task of data.tasks) {
      task.noteIds.forEach((noteId, index) => addLink.run(task.id, noteId, index))
    }

    statuses([
      [sharedResource, data.sharedSync, Number(data.sharedSync !== 'synced'), null, null],
      ...data.notes.map(note => [noteResource(note.id), note.sync, Number(note.sync !== 'synced'),
        note.remoteVersion ?? null, note.syncError ?? null]),
    ])
    backups(data.backups.slice(0, 1).map(item => [item.id, item.kind, item.date, item.label, encode(item.value), 0]))
    writeSettings.run(data.theme, data.accent, encode(data.sharedRemote))
  }

  return {
    uploadStages: {
      get: id => decode(readUploadStage.get(noteResource(id))?.retry_stage ?? null),
      set: (id, stage) => writeUploadStage.run(encode(stage), noteResource(id)),
    },
    load: () => transaction(db, read, 'DEFERRED'),
    initialize: data => transaction(db, () => {
      if (!readSettings.get()) write(data)
      return read()
    }),
    saveDrafts: changes => transaction(db, () => writeDrafts(changes)),
    save: (data, changes = []) => transaction(db, () => {
      if (!readSettings.get()) throw new Error('笔记数据库尚未初始化')
      write(data)
      writeDrafts(changes)
      db.exec("UPDATE sync_state SET retry_stage = NULL WHERE status = 'synced' AND retry_stage IS NOT NULL")
    }),
    close: () => db.close(),
  }
}

module.exports = { openDesktopStore }
