-- User feedback messages with an optional bounded diagnostics snapshot.
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  plugin_version TEXT NOT NULL,
  platform TEXT,
  message TEXT NOT NULL,
  diagnostic_count INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS feedback_received_at ON feedback(received_at);
