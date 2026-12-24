-- D1 schema for the DSH Desktop Remote diagnostics collector.
CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  plugin_version TEXT NOT NULL,
  platform TEXT,
  entry_count INTEGER NOT NULL,
  payload TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS batches_received_at ON batches(received_at);
