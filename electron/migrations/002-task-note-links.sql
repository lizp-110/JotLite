-- A restored task may reference a note whose cloud directory has not been loaded yet.
CREATE TABLE restored_note_task_links (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (task_id, note_id)
) STRICT;

INSERT INTO restored_note_task_links SELECT task_id, note_id, position FROM note_task_links;
DROP TABLE note_task_links;
ALTER TABLE restored_note_task_links RENAME TO note_task_links;
