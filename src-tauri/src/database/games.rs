//! The game library (`local_games`).

use super::{now, DbError, Pool, Result};
use crate::scan::Found;
use serde::Serialize;

#[derive(Serialize, Clone, Debug, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub source: String,
    pub source_id: String,
    pub title: String,
    pub install_dir: String,
    pub exe: String,
    pub size_bytes: i64,
    pub last_played: i64,
    pub playtime_secs: i64,
    pub favorite: bool,
    pub installed: bool,
    pub added_at: i64,
    pub canonical_game_id: Option<String>,
}

const COLUMNS: &str = "id, source, source_id, title, install_dir, exe, size_bytes, \
                       last_played, playtime_secs, favorite, installed, added_at, canonical_game_id";

pub async fn all_games(pool: &Pool) -> Result<Vec<Game>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM local_games ORDER BY last_played DESC, title COLLATE NOCASE ASC"
    );
    Ok(sqlx::query_as::<_, Game>(&sql).fetch_all(pool).await?)
}

pub async fn get_game(pool: &Pool, id: &str) -> Result<Game> {
    let sql = format!("SELECT {COLUMNS} FROM local_games WHERE id = ?");
    Ok(sqlx::query_as::<_, Game>(&sql).bind(id).fetch_one(pool).await?)
}

/// Saves what a scan found, in one transaction. Favorites, playtime, and "added" dates are
/// kept; games that are no longer installed stay in the library marked as such.
pub async fn upsert_found(pool: &Pool, found: &[Found]) -> Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE local_games SET installed = 0 WHERE source != 'local'")
        .execute(&mut *tx)
        .await?;
    let ts = now();
    for f in found {
        let id = format!("{}:{}", f.source, f.source_id);
        sqlx::query(
            "INSERT INTO local_games
                (id, source, source_id, title, install_dir, exe, size_bytes, last_played, playtime_secs, installed, added_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
             ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                install_dir = excluded.install_dir,
                exe = excluded.exe,
                size_bytes = excluded.size_bytes,
                installed = 1,
                last_played = MAX(local_games.last_played, excluded.last_played),
                playtime_secs = MAX(local_games.playtime_secs, excluded.playtime_secs)",
        )
        .bind(&id)
        .bind(f.source)
        .bind(&f.source_id)
        .bind(&f.title)
        .bind(&f.install_dir)
        .bind(&f.exe)
        .bind(f.size_bytes)
        .bind(f.last_played)
        .bind(f.playtime_secs)
        .bind(ts)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn mark_played(pool: &Pool, id: &str, ts: i64) -> Result<()> {
    sqlx::query("UPDATE local_games SET last_played = ? WHERE id = ?")
        .bind(ts)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn add_playtime(pool: &Pool, id: &str, secs: i64) -> Result<()> {
    sqlx::query("UPDATE local_games SET playtime_secs = playtime_secs + ? WHERE id = ?")
        .bind(secs)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn toggle_favorite(pool: &Pool, id: &str) -> Result<bool> {
    sqlx::query("UPDATE local_games SET favorite = 1 - favorite WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    let fav: i64 = sqlx::query_scalar("SELECT favorite FROM local_games WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    Ok(fav != 0)
}

pub async fn favorite_ids(pool: &Pool) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar::<_, String>("SELECT id FROM local_games WHERE favorite = 1 ORDER BY id")
        .fetch_all(pool)
        .await?)
}

pub async fn clear_favorites(pool: &Pool) -> Result<()> {
    sqlx::query("UPDATE local_games SET favorite = 0 WHERE favorite != 0")
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn replace_favorites(pool: &Pool, ids: &[String]) -> Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE local_games SET favorite = 0 WHERE favorite != 0")
        .execute(&mut *tx)
        .await?;
    for id in ids {
        sqlx::query("UPDATE local_games SET favorite = 1 WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Adds (or updates) a game the user picked by hand.
pub async fn add_local(pool: &Pool, id: &str, title: &str, exe: &str, dir: &str) -> Result<()> {
    sqlx::query(
        "INSERT INTO local_games (id, source, source_id, title, install_dir, exe, installed, added_at)
         VALUES (?, 'local', ?, ?, ?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, exe = excluded.exe,
            install_dir = excluded.install_dir, installed = 1",
    )
    .bind(id)
    .bind(id)
    .bind(title)
    .bind(dir)
    .bind(exe)
    .bind(now())
    .execute(pool)
    .await?;
    Ok(())
}

/// Adds a store/catalogue game to the library as not installed (bookmark).
pub async fn add_to_library(pool: &Pool, id: &str, source: &str, source_id: &str, title: &str) -> Result<()> {
    sqlx::query(
        "INSERT INTO local_games (id, source, source_id, title, install_dir, exe, installed, added_at)
         VALUES (?, ?, ?, ?, '', '', 0, ?)
         ON CONFLICT(id) DO NOTHING",
    )
    .bind(id)
    .bind(source)
    .bind(source_id)
    .bind(title)
    .bind(now())
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn local_games(pool: &Pool) -> Result<Vec<(String, String)>> {
    Ok(
        sqlx::query_as::<_, (String, String)>("SELECT id, exe FROM local_games WHERE source = 'local'")
            .fetch_all(pool)
            .await?,
    )
}

pub async fn set_installed(pool: &Pool, id: &str, installed: bool) -> Result<()> {
    sqlx::query("UPDATE local_games SET installed = ? WHERE id = ?")
        .bind(installed)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

/// Removes a game from the library. Only allowed for games that are not installed, or that
/// were added by hand (their program file is never touched). Returns an error otherwise.
pub async fn remove_game(pool: &Pool, id: &str) -> Result<()> {
    let done = sqlx::query("DELETE FROM local_games WHERE id = ? AND (installed = 0 OR source = 'local')")
        .bind(id)
        .execute(pool)
        .await?;
    if done.rows_affected() == 0 {
        return Err(DbError::Invalid(
            "Only games that are not installed can be removed. Uninstall it first.".into(),
        ));
    }
    Ok(())
}

/// Removes every game that is marked not installed. Returns how many were removed.
pub async fn remove_uninstalled(pool: &Pool) -> Result<u64> {
    Ok(sqlx::query("DELETE FROM local_games WHERE installed = 0")
        .execute(pool)
        .await?
        .rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::test_pool;

    fn found(source: &'static str, id: &str, title: &str) -> Found {
        Found {
            source,
            source_id: id.to_string(),
            title: title.to_string(),
            install_dir: String::new(),
            exe: String::new(),
            size_bytes: 0,
            last_played: 0,
            playtime_secs: 0,
        }
    }

    #[tokio::test]
    async fn rescan_keeps_favorites_and_marks_missing_games() {
        let pool = test_pool().await;
        upsert_found(&pool, &[found("steam", "1", "A"), found("steam", "2", "B")])
            .await
            .unwrap();
        assert!(toggle_favorite(&pool, "steam:1").await.unwrap());

        // Second scan only finds game 2.
        upsert_found(&pool, &[found("steam", "2", "B")]).await.unwrap();
        let a = get_game(&pool, "steam:1").await.unwrap();
        assert!(a.favorite, "favorite must survive a rescan");
        assert!(!a.installed, "a game that was not found is marked not installed");
        assert!(get_game(&pool, "steam:2").await.unwrap().installed);
    }

    #[tokio::test]
    async fn only_uninstalled_games_can_be_removed() {
        let pool = test_pool().await;
        upsert_found(&pool, &[found("steam", "1", "A"), found("steam", "2", "B")])
            .await
            .unwrap();
        // game 1 is installed: refused
        assert!(remove_game(&pool, "steam:1").await.is_err());
        // a later scan finds only game 1, so game 2 is now "not installed"
        upsert_found(&pool, &[found("steam", "1", "A")]).await.unwrap();
        remove_game(&pool, "steam:2").await.unwrap();
        assert!(get_game(&pool, "steam:2").await.is_err());
        assert!(get_game(&pool, "steam:1").await.is_ok());
    }

    #[tokio::test]
    async fn remove_uninstalled_counts_and_keeps_installed() {
        let pool = test_pool().await;
        upsert_found(&pool, &[found("steam", "1", "A"), found("steam", "2", "B"), found("epic", "x", "C")])
            .await
            .unwrap();
        upsert_found(&pool, &[found("steam", "1", "A")]).await.unwrap();
        assert_eq!(remove_uninstalled(&pool).await.unwrap(), 2);
        assert_eq!(all_games(&pool).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn local_games_are_not_marked_missing_by_a_scan() {
        let pool = test_pool().await;
        add_local(&pool, "local:abc", "Mine", "C:/g/mine.exe", "C:/g").await.unwrap();
        upsert_found(&pool, &[]).await.unwrap();
        assert!(get_game(&pool, "local:abc").await.unwrap().installed);
    }

    #[tokio::test]
    async fn favorite_snapshot_and_reset_roundtrip() {
        let pool = test_pool().await;
        upsert_found(&pool, &[found("steam", "1", "A"), found("steam", "2", "B")])
            .await
            .unwrap();
        toggle_favorite(&pool, "steam:1").await.unwrap();
        let snap = favorite_ids(&pool).await.unwrap();
        assert_eq!(snap, vec!["steam:1".to_string()]);

        clear_favorites(&pool).await.unwrap();
        assert!(favorite_ids(&pool).await.unwrap().is_empty());

        replace_favorites(&pool, &snap).await.unwrap();
        assert_eq!(favorite_ids(&pool).await.unwrap(), vec!["steam:1".to_string()]);
    }
}
