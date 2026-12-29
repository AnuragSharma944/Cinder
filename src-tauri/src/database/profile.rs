//! The local profile (one per installation). Cloud accounts link to it later.

use super::{now, DbError, Pool, Result};
use serde::Serialize;

#[derive(Serialize, Clone, Debug, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct LocalProfile {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub bio: String,
    pub accent_color: String,
    pub avatar_path: Option<String>,
    pub banner_path: Option<String>,
    pub use_avatar_as_banner: bool,
    pub cloud_user_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

const LOCAL_ID: &str = "local";
const COLUMNS: &str = "id, username, display_name, bio, accent_color, avatar_path, banner_path, \
                       use_avatar_as_banner, cloud_user_id, created_at, updated_at";

pub async fn get_profile(pool: &Pool) -> Result<LocalProfile> {
    sqlx::query(
        "INSERT OR IGNORE INTO local_profiles (id, username, display_name) VALUES (?, 'player', 'Player')",
    )
    .bind(LOCAL_ID)
    .execute(pool)
    .await?;
    let sql = format!("SELECT {COLUMNS} FROM local_profiles WHERE id = ?");
    Ok(sqlx::query_as::<_, LocalProfile>(&sql).bind(LOCAL_ID).fetch_one(pool).await?)
}

fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// Validates and saves the profile text fields and accent color.
pub async fn save_profile(pool: &Pool, display_name: &str, bio: &str, accent: &str) -> Result<LocalProfile> {
    let name = display_name.trim();
    let name = if name.is_empty() { "Player" } else { name };
    if name.chars().count() > 24 {
        return Err(DbError::Invalid("The name can be at most 24 characters.".into()));
    }
    let bio = bio.trim();
    if bio.chars().count() > 80 {
        return Err(DbError::Invalid("The status can be at most 80 characters.".into()));
    }
    if !is_hex_color(accent) {
        return Err(DbError::Invalid("The accent color is not valid.".into()));
    }
    get_profile(pool).await?; // makes sure the row exists
    sqlx::query("UPDATE local_profiles SET display_name = ?, bio = ?, accent_color = ?, updated_at = ? WHERE id = ?")
        .bind(name)
        .bind(bio)
        .bind(accent)
        .bind(now())
        .bind(LOCAL_ID)
        .execute(pool)
        .await?;
    get_profile(pool).await
}

/// Remembers where the avatar or banner picture is stored (None = no picture).
pub async fn set_image_path(pool: &Pool, kind: &str, path: Option<&str>) -> Result<LocalProfile> {
    // The column comes from this fixed list, never from the caller's text.
    let column = match kind {
        "avatar" => "avatar_path",
        "banner" => "banner_path",
        _ => return Err(DbError::Invalid("Unknown picture type.".into())),
    };
    get_profile(pool).await?;
    sqlx::query(&format!("UPDATE local_profiles SET {column} = ?, updated_at = ? WHERE id = ?"))
        .bind(path)
        .bind(now())
        .bind(LOCAL_ID)
        .execute(pool)
        .await?;
    get_profile(pool).await
}

pub async fn set_use_avatar_as_banner(pool: &Pool, value: bool) -> Result<LocalProfile> {
    get_profile(pool).await?;
    sqlx::query("UPDATE local_profiles SET use_avatar_as_banner = ?, updated_at = ? WHERE id = ?")
        .bind(value)
        .bind(now())
        .bind(LOCAL_ID)
        .execute(pool)
        .await?;
    get_profile(pool).await
}

/// Resets the local profile back to clean defaults (used when signing out or switching accounts).
pub async fn reset_profile(pool: &Pool) -> Result<LocalProfile> {
    get_profile(pool).await?;
    sqlx::query(
        "UPDATE local_profiles
         SET username = 'player',
             display_name = 'Player',
             bio = '',
             accent_color = '#0a84ff',
             avatar_path = NULL,
             banner_path = NULL,
             use_avatar_as_banner = 0,
             cloud_user_id = NULL,
             updated_at = ?
         WHERE id = ?",
    )
    .bind(now())
    .bind(LOCAL_ID)
    .execute(pool)
    .await?;
    get_profile(pool).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::test_pool;

    #[tokio::test]
    async fn default_profile_is_created_once() {
        let pool = test_pool().await;
        let a = get_profile(&pool).await.unwrap();
        let b = get_profile(&pool).await.unwrap();
        assert_eq!(a.id, b.id);
        assert_eq!(a.display_name, "Player");
    }

    #[tokio::test]
    async fn save_validates_input() {
        let pool = test_pool().await;
        let ok = save_profile(&pool, "  Velrix ", "hi", "#ff375f").await.unwrap();
        assert_eq!(ok.display_name, "Velrix");
        assert!(save_profile(&pool, &"x".repeat(25), "", "#ff375f").await.is_err());
        assert!(save_profile(&pool, "ok", "", "red").await.is_err());
        // a rejected save leaves the old profile in place
        assert_eq!(get_profile(&pool).await.unwrap().display_name, "Velrix");
    }

    #[tokio::test]
    async fn picture_paths_and_banner_toggle_are_saved() {
        let pool = test_pool().await;
        let p = set_image_path(&pool, "avatar", Some("C:/x/avatar.png")).await.unwrap();
        assert_eq!(p.avatar_path.as_deref(), Some("C:/x/avatar.png"));
        assert!(p.banner_path.is_none());
        let p = set_image_path(&pool, "avatar", None).await.unwrap();
        assert!(p.avatar_path.is_none());
        assert!(set_image_path(&pool, "wallpaper", Some("x")).await.is_err());
        assert!(set_use_avatar_as_banner(&pool, true).await.unwrap().use_avatar_as_banner);
        assert!(!set_use_avatar_as_banner(&pool, false).await.unwrap().use_avatar_as_banner);
    }

    #[tokio::test]
    async fn reset_profile_restores_defaults() {
        let pool = test_pool().await;
        save_profile(&pool, "Anurag", "Playing GTA", "#34c759").await.unwrap();
        set_image_path(&pool, "avatar", Some("C:/x/avatar.png")).await.unwrap();
        set_image_path(&pool, "banner", Some("C:/x/banner.png")).await.unwrap();
        set_use_avatar_as_banner(&pool, true).await.unwrap();

        let r = reset_profile(&pool).await.unwrap();
        assert_eq!(r.display_name, "Player");
        assert_eq!(r.bio, "");
        assert_eq!(r.accent_color, "#0a84ff");
        assert!(r.avatar_path.is_none());
        assert!(r.banner_path.is_none());
        assert!(!r.use_avatar_as_banner);
    }
}
