//! Launcher settings (key/value) and this computer's device record.

use super::{now, Pool, Result};
use serde::Serialize;

pub async fn get_setting(pool: &Pool, key: &str) -> Result<Option<String>> {
    get_setting_inner(pool, key).await
}

async fn get_setting_inner(pool: &Pool, key: &str) -> Result<Option<String>> {
    Ok(sqlx::query_scalar::<_, String>("SELECT value FROM launcher_settings WHERE key = ?")
        .bind(key)
        .fetch_optional(pool)
        .await?)
}

async fn set_setting_inner(pool: &Pool, key: &str, value: &str) -> Result<()> {
    sqlx::query(
        "INSERT INTO launcher_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(key)
    .bind(value)
    .bind(now())
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn set_setting(pool: &Pool, key: &str, value: &str) -> Result<()> {
    set_setting_inner(pool, key, value).await
}

#[derive(Serialize, Clone, Debug, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub device_name: String,
    pub platform: String,
    pub cloud_device_id: Option<String>,
    pub created_at: i64,
    pub last_seen_at: i64,
}

const DEVICE_KEY: &str = "device_id";
const DEVICE_SQL: &str = "SELECT id, device_name, platform, cloud_device_id, created_at, last_seen_at \
                          FROM registered_devices WHERE id = ?";

/// This computer's device record. Created on first run; `last_seen_at` is refreshed every start.
/// The id never changes, so cloud sync (a later phase) can recognise this PC.
pub async fn ensure_device(pool: &Pool) -> Result<Device> {
    if let Some(id) = get_setting_inner(pool, DEVICE_KEY).await? {
        sqlx::query("UPDATE registered_devices SET last_seen_at = ? WHERE id = ?")
            .bind(now())
            .bind(&id)
            .execute(pool)
            .await?;
        if let Some(d) = sqlx::query_as::<_, Device>(DEVICE_SQL)
            .bind(&id)
            .fetch_optional(pool)
            .await?
        {
            return Ok(d);
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let name = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "This computer".to_string());
    sqlx::query("INSERT INTO registered_devices (id, device_name, platform) VALUES (?, ?, ?)")
        .bind(&id)
        .bind(&name)
        .bind(std::env::consts::OS)
        .execute(pool)
        .await?;
    set_setting_inner(pool, DEVICE_KEY, &id).await?;
    Ok(sqlx::query_as::<_, Device>(DEVICE_SQL).bind(&id).fetch_one(pool).await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::test_pool;

    #[tokio::test]
    async fn device_id_is_stable_across_starts() {
        let pool = test_pool().await;
        let a = ensure_device(&pool).await.unwrap();
        let b = ensure_device(&pool).await.unwrap();
        assert_eq!(a.id, b.id);
    }

    #[tokio::test]
    async fn settings_roundtrip() {
        let pool = test_pool().await;
        assert_eq!(get_setting(&pool, "k").await.unwrap(), None);
        set_setting(&pool, "k", "v1").await.unwrap();
        set_setting(&pool, "k", "v2").await.unwrap();
        assert_eq!(get_setting(&pool, "k").await.unwrap().as_deref(), Some("v2"));
    }
}
