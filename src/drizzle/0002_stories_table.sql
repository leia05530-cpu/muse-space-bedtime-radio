DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE stories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  mood TEXT NOT NULL DEFAULT '温柔安静',
  theme TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'story',
  audience TEXT NOT NULL DEFAULT '大人',
  lines TEXT,
  series_id INTEGER,
  chapter INTEGER NOT NULL DEFAULT 1,
  favorite INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  last_played_at INTEGER,
  created_at INTEGER NOT NULL
);
