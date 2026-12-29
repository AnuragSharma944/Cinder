//! The local SQLite database: the source of truth for everything that must work offline.
//!
//! - Schema changes happen only through the files in `migrations/sqlite`.
//! - SQLite runs in WAL mode with foreign keys on, a busy timeout, and full sync.
//! - A copy of the database is made at most once a day; the 7 newest are kept.

mod cache;
mod games;
mod profile;
mod settings;

pub use cache::{cache_clear_prefixes, cache_get, cache_put};
pub use games::*;
pub use profile::{
    get_profile, reset_profile, save_profile, set_image_path, set_use_avatar_as_banner, LocalProfile,
};
pub use settings::{ensure_device, get_setting, set_setting, Device};

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub type Pool = sqlx::SqlitePool;

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sqlx(#[from] sqlx::Error),
    #[error("migration error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("file error: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Invalid(String),
}

pub type Result<T> = std::result::Result<T, DbError>;

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Opens (creating if needed) the database file and brings its schema up to date.
pub async fn connect(path: &Path) -> Result<Pool> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Full)
        .foreign_keys(true)
        .busy_timeout(Duration::from_millis(5000));
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(options)
        .await?;
    sqlx::migrate!("./migrations/sqlite").run(&pool).await?;
    tracing::info!("database ready at {}", path.display());
    Ok(pool)
}

/// A consistent copy of the database, at most once per day. Keeps the 7 newest.
pub async fn backup_if_due(pool: &Pool, dir: &Path) -> Result<Option<PathBuf>> {
    std::fs::create_dir_all(dir)?;
    let day = now() / 86_400;
    let target = dir.join(format!("library-day{day}.db"));
    if target.exists() {
        return Ok(None);
    }
    sqlx::query("VACUUM INTO ?")
        .bind(target.to_string_lossy().to_string())
        .execute(pool)
        .await?;

    let mut files: Vec<_> = std::fs::read_dir(dir)?
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("library-day"))
        .collect();
    files.sort_by_key(|e| e.file_name());
    while files.len() > 7 {
        let old = files.remove(0);
        let _ = std::fs::remove_file(old.path());
    }
    Ok(Some(target))
}

/// An empty in-memory database with all migrations applied (for tests).
#[cfg(test)]
pub async fn test_pool() -> Pool {
    use std::str::FromStr;
    let options = SqliteConnectOptions::from_str("sqlite::memory:")
        .unwrap()
        .foreign_keys(true);
    // One connection only: every new in-memory connection would be a separate database.
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    sqlx::migrate!("./migrations/sqlite").run(&pool).await.unwrap();
    pool
}
