//! Saved web results (Steam details, artwork choices, ...), with an age limit.

use super::{now, Pool, Result};

/// The saved text for `key`, only if it is younger than `max_age` seconds.
pub async fn cache_get(pool: &Pool, key: &str, max_age: i64) -> Option<String> {
    let row = sqlx::query_as::<_, (String, i64)>("SELECT json, fetched_at FROM cache WHERE key = ?")
        .bind(key)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();
    row.filter(|(_, at)| now() - at <= max_age).map(|(json, _)| json)
}

pub async fn cache_put(pool: &Pool, key: &str, json: &str) -> Result<()> {
    sqlx::query(
        "INSERT INTO cache (key, json, fetched_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at",
    )
    .bind(key)
    .bind(json)
    .bind(now())
    .execute(pool)
    .await?;
    Ok(())
}

/// Removes cached entries matching any of the given key prefixes.
/// Returns the total number of removed rows.
pub async fn cache_clear_prefixes(pool: &Pool, prefixes: &[&str]) -> Result<u64> {
    let mut removed = 0u64;
    for prefix in prefixes {
        let pattern = format!("{prefix}%");
        let done = sqlx::query("DELETE FROM cache WHERE key LIKE ?")
            .bind(pattern)
            .execute(pool)
            .await?;
        removed += done.rows_affected();
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::test_pool;

    #[tokio::test]
    async fn clears_only_matching_cache_prefixes() {
        let pool = test_pool().await;
        cache_put(&pool, "sgdb4:steam:1", "{}").await.unwrap();
        cache_put(&pool, "sgdbcover2:1", "{}").await.unwrap();
        cache_put(&pool, "rawg:lists:v1", "{}").await.unwrap();
        cache_put(&pool, "sgdbid:steam:1", "42").await.unwrap();

        let deleted = cache_clear_prefixes(&pool, &["sgdb4:", "sgdbcover2:"]).await.unwrap();
        assert_eq!(deleted, 2);
        assert!(cache_get(&pool, "sgdb4:steam:1", 3600).await.is_none());
        assert!(cache_get(&pool, "rawg:lists:v1", 3600).await.is_some());
        assert!(cache_get(&pool, "sgdbid:steam:1", 3600).await.is_some());
    }
}
