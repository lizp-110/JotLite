CREATE TABLE categories (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES categories(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  task_enabled INTEGER NOT NULL CHECK (task_enabled IN (0, 1)),
  position INTEGER NOT NULL
) STRICT;

CREATE TABLE notes (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  body_json TEXT NOT NULL CHECK (json_valid(body_json)),
  body_text TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  pinned INTEGER NOT NULL CHECK (pinned IN (0, 1)),
  downloaded INTEGER NOT NULL CHECK (downloaded IN (0, 1)),
  deleted_at INTEGER,
  remote_json TEXT CHECK (json_valid(remote_json)),
  position INTEGER NOT NULL
) STRICT;

CREATE TABLE tasks (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  priority TEXT NOT NULL CHECK (priority IN ('high', 'normal', 'low')),
  due_date TEXT,
  created_at INTEGER NOT NULL,
  completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
  position INTEGER NOT NULL
) STRICT;

CREATE TABLE note_task_links (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (task_id, note_id)
) STRICT;

CREATE TABLE attachments (
  id TEXT PRIMARY KEY NOT NULL,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  relative_path TEXT NOT NULL,
  upload_status TEXT NOT NULL CHECK (upload_status IN ('pending', 'uploaded', 'failed'))
) STRICT;

CREATE TABLE sync_state (
  id TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('saved', 'pending', 'synced', 'failed', 'conflict')),
  dirty INTEGER NOT NULL CHECK (dirty IN (0, 1)),
  remote_version TEXT,
  last_error TEXT,
  retry_stage TEXT
) STRICT;

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  theme TEXT NOT NULL CHECK (theme IN ('light', 'dark')),
  accent TEXT NOT NULL,
  shared_remote_json TEXT CHECK (json_valid(shared_remote_json))
) STRICT;

CREATE TABLE backups (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'shared')),
  created_at INTEGER NOT NULL,
  label TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  position INTEGER NOT NULL
) STRICT;
