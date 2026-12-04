CREATE TABLE IF NOT EXISTS traps (
    id INTEGER PRIMARY KEY,
    label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
    placement TEXT NOT NULL CHECK (length(trim(placement)) BETWEEN 1 AND 100),
    kind TEXT NOT NULL DEFAULT 'url' CHECK (kind IN ('url', 'env', 'document', 'api_key')),
    severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high')),
    digest BLOB NOT NULL UNIQUE CHECK (length(digest) = 32),
    created INTEGER NOT NULL,
    expires INTEGER CHECK (expires IS NULL OR expires > created),
    revoked INTEGER CHECK (revoked IS NULL OR revoked >= created)
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    trap_id INTEGER NOT NULL REFERENCES traps(id),
    observed INTEGER NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('GET', 'HEAD', 'POST')),
    reviewed INTEGER,
    decision TEXT CHECK (decision IN ('Expected test', 'Automated preview', 'Investigate')),
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
    prev_hash BLOB NOT NULL CHECK (length(prev_hash) = 32),
    entry_hash BLOB NOT NULL CHECK (length(entry_hash) = 32),
    CHECK ((reviewed IS NULL) = (decision IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_events_trap ON events (trap_id, id);
CREATE INDEX IF NOT EXISTS idx_events_pending ON events (id) WHERE reviewed IS NULL;
