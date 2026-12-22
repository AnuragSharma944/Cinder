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
