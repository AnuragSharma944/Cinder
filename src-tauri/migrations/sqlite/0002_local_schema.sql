-- Phase 1 local schema. Timestamps are unix seconds. Ids of new tables are UUID text.

-- Canonical Game IDs: one id per game regardless of which store it came from.
CREATE TABLE canonical_games (
    game_id TEXT PRIMARY KEY,                 -- slug, e.g. "cyberpunk-2077"
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE game_identifiers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id TEXT NOT NULL REFERENCES canonical_games(game_id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('steam','epic','gog','manual')),
    external_id TEXT NOT NULL,
    UNIQUE (platform, external_id)
);
CREATE INDEX idx_game_identifiers_game ON game_identifiers(game_id);

-- The library table gets its final name and a link to the canonical id.
ALTER TABLE games RENAME TO local_games;
ALTER TABLE local_games ADD COLUMN canonical_game_id TEXT REFERENCES canonical_games(game_id);
CREATE INDEX idx_local_games_canonical ON local_games(canonical_game_id);

CREATE TABLE local_profiles (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#0a84ff',
    avatar_path TEXT,
    banner_path TEXT,
    use_avatar_as_banner INTEGER NOT NULL DEFAULT 0,
    cloud_user_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE local_game_paths (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES local_games(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('install','save','config','custom')),
    path TEXT NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('detected','manifest','user')),
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    UNIQUE (game_id, kind, path)
);

CREATE TABLE local_progress (
    game_id TEXT PRIMARY KEY REFERENCES local_games(id) ON DELETE CASCADE,
    playtime_seconds INTEGER NOT NULL DEFAULT 0,
    progress_data TEXT,                        -- JSON, flexible per game
    revision INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE local_achievements (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES local_games(id) ON DELETE CASCADE,
    achievement_key TEXT NOT NULL,
    unlocked_at INTEGER NOT NULL,
    UNIQUE (game_id, achievement_key)
);

CREATE TABLE local_save_snapshots (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES local_games(id) ON DELETE CASCADE,
    device_id TEXT,
    archive_path TEXT NOT NULL,
    checksum_sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    reason TEXT NOT NULL CHECK (reason IN ('manual','auto','pre_restore')),
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX idx_snapshots_game ON local_save_snapshots(game_id, created_at DESC);

CREATE TABLE sync_queue (
    id TEXT PRIMARY KEY,                       -- operation id: makes retries idempotent
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '{}',        -- JSON
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    retry_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','done','failed')),
    last_error TEXT
);
CREATE INDEX idx_sync_queue_status ON sync_queue(status, created_at);

CREATE TABLE sync_state (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    last_synced_revision INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER,
    PRIMARY KEY (entity_type, entity_id)
);

CREATE TABLE launcher_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE registered_devices (
    id TEXT PRIMARY KEY,
    device_name TEXT NOT NULL,
    platform TEXT NOT NULL,
    cloud_device_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    last_seen_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE local_activity_sessions (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES local_games(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL REFERENCES registered_devices(id),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','ended','interrupted'))
);
CREATE INDEX idx_sessions_game ON local_activity_sessions(game_id, started_at DESC);
