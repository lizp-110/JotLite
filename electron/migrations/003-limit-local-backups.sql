DELETE FROM backups
WHERE id <> (
  SELECT id FROM backups
  ORDER BY created_at DESC, position, id
  LIMIT 1
);
