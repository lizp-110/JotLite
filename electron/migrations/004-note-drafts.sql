CREATE TABLE note_drafts (
  note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  content_json TEXT NOT NULL
);
