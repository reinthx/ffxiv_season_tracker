-- One device per save. Only pairing/rotation writes the indexed secret.
CREATE TABLE plugin_links (
  save_id INTEGER PRIMARY KEY REFERENCES tracker_saves(id) ON DELETE CASCADE,
  secret TEXT NOT NULL UNIQUE,
  pairing_until INTEGER,
  snapshot TEXT,
  synced_at INTEGER
);
