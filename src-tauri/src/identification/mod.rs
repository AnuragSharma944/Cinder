//! Canonical Game IDs.
//!
//! The same game can have a different id in every store (Steam app id, Epic app name,
//! GOG product id). A canonical id (a short slug like "cyberpunk-2077") ties them together,
//! so later phases can match a game on a new PC with its cloud save.
//!
//! How ids are assigned (conservative on purpose):
//! 1. A store id already seen keeps its canonical id.
//! 2. Otherwise the id comes from the game's title with shop-only wording removed
//!    ("Ultimate Edition", "Deluxe Edition"...). Editions that can change the save format
//!    ("Enhanced", "Remastered", "Definitive"...) stay part of the id, so they are separate games.
//! 3. Two different products from the SAME store never merge, even with identical titles.
//!
//! Title matching is only a fallback. Verified mappings from the cloud catalog will override it.

use crate::database::{now, DbError, Pool, Result};

/// "Cyberpunk 2077: Ultimate Edition" -> "cyberpunk-2077".
pub fn canonical_slug(title: &str) -> String {
    let clean = crate::steam::clean_title(title);
    let mut out = String::new();
    let mut last_dash = false;
    for ch in clean.chars() {
        if ch.is_alphanumeric() {
            out.extend(ch.to_lowercase());
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "game".to_string()
    } else {
        out
    }
}

/// The canonical id for a store's game, creating it (and remembering the store id) if new.
pub async fn resolve(pool: &Pool, platform: &str, external_id: &str, title: &str) -> Result<String> {
    if !matches!(platform, "steam" | "epic" | "gog" | "manual") {
        return Err(DbError::Invalid(format!("unknown platform: {platform}")));
    }
    if let Some(existing) = sqlx::query_scalar::<_, String>(
        "SELECT game_id FROM game_identifiers WHERE platform = ? AND external_id = ?",
    )
    .bind(platform)
    .bind(external_id)
    .fetch_optional(pool)
    .await?
    {
        return Ok(existing);
    }

    let mut slug = canonical_slug(title);

    // Same store, different product, same name (e.g. two games both called "DOOM"): keep apart.
    let clash: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM game_identifiers WHERE game_id = ? AND platform = ? AND external_id != ? LIMIT 1",
    )
    .bind(&slug)
    .bind(platform)
    .bind(external_id)
    .fetch_optional(pool)
    .await?;
    if clash.is_some() {
        slug = format!("{slug}-{platform}-{}", canonical_slug(external_id));
    }

    let mut tx = pool.begin().await?;
    sqlx::query("INSERT OR IGNORE INTO canonical_games (game_id, title, created_at) VALUES (?, ?, ?)")
        .bind(&slug)
        .bind(crate::steam::clean_title(title))
        .bind(now())
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT OR IGNORE INTO game_identifiers (game_id, platform, external_id) VALUES (?, ?, ?)")
        .bind(&slug)
        .bind(platform)
        .bind(external_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(slug)
}

/// Gives every library game without a canonical id one. Returns how many were linked.
pub async fn link_all(pool: &Pool) -> Result<usize> {
    let rows = sqlx::query_as::<_, (String, String, String, String)>(
        "SELECT id, source, source_id, title FROM local_games WHERE canonical_game_id IS NULL",
    )
    .fetch_all(pool)
    .await?;
    let mut linked = 0;
    for (id, source, source_id, title) in rows {
        let (platform, external) = match source.as_str() {
            "steam" | "epic" | "gog" => (source.as_str(), source_id.as_str()),
            _ => ("manual", id.as_str()),
        };
        let canonical = resolve(pool, platform, external, &title).await?;
        sqlx::query("UPDATE local_games SET canonical_game_id = ? WHERE id = ?")
            .bind(&canonical)
            .bind(&id)
            .execute(pool)
            .await?;
        linked += 1;
    }
    Ok(linked)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::test_pool;

    #[test]
    fn slug_removes_shop_editions_but_keeps_real_variants() {
        assert_eq!(canonical_slug("Cyberpunk 2077: Ultimate Edition"), "cyberpunk-2077");
        assert_eq!(canonical_slug("Cyberpunk 2077\u{2122}"), "cyberpunk-2077");
        assert_eq!(canonical_slug("Marvel's Spider-Man Remastered"), "marvel-s-spider-man-remastered");
        assert_ne!(canonical_slug("Grand Theft Auto V"), canonical_slug("Grand Theft Auto V Enhanced"));
        assert_eq!(canonical_slug("  !!!  "), "game");
    }

    #[tokio::test]
    async fn same_game_on_two_stores_shares_one_canonical_id() {
        let pool = test_pool().await;
        let steam = resolve(&pool, "steam", "1091500", "Cyberpunk 2077").await.unwrap();
        let gog = resolve(&pool, "gog", "1423049311", "Cyberpunk 2077").await.unwrap();
        assert_eq!(steam, gog);
        // the store id is remembered even if the title changes later
        let again = resolve(&pool, "steam", "1091500", "Totally Different Title").await.unwrap();
        assert_eq!(again, steam);
    }

    #[tokio::test]
    async fn two_products_in_the_same_store_never_merge() {
        let pool = test_pool().await;
        let a = resolve(&pool, "steam", "100", "DOOM").await.unwrap();
        let b = resolve(&pool, "steam", "200", "DOOM").await.unwrap();
        assert_ne!(a, b);
    }

    #[tokio::test]
    async fn link_all_fills_missing_canonical_ids() {
        let pool = test_pool().await;
        sqlx::query(
            "INSERT INTO local_games (id, source, source_id, title) VALUES ('steam:1','steam','1','Hades')",
        )
        .execute(&pool)
        .await
        .unwrap();
        assert_eq!(link_all(&pool).await.unwrap(), 1);
        assert_eq!(link_all(&pool).await.unwrap(), 0);
        let g = crate::database::get_game(&pool, "steam:1").await.unwrap();
        assert_eq!(g.canonical_game_id.as_deref(), Some("hades"));
    }

    #[tokio::test]
    async fn unknown_platform_is_rejected() {
        let pool = test_pool().await;
        assert!(resolve(&pool, "origin", "1", "X").await.is_err());
    }
}
