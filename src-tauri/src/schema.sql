CREATE TABLE imports(id TEXT PRIMARY KEY, imported_at TEXT NOT NULL);
CREATE TABLE folders(id INTEGER PRIMARY KEY,name TEXT NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0,import_id TEXT REFERENCES imports(id),source_json TEXT);
CREATE TABLE notes(id INTEGER PRIMARY KEY,folder_id INTEGER NOT NULL REFERENCES folders(id),title TEXT NOT NULL,html TEXT NOT NULL,original_html TEXT NOT NULL,plain_text TEXT NOT NULL,native INTEGER NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0,modified_at TEXT NOT NULL,source_json TEXT);
CREATE INDEX notes_folder ON notes(folder_id,sort_order);
CREATE TABLE revisions(id INTEGER PRIMARY KEY,note_id INTEGER NOT NULL REFERENCES notes(id),title TEXT NOT NULL,html TEXT NOT NULL,native INTEGER NOT NULL,saved_at TEXT NOT NULL);
PRAGMA user_version=1;
