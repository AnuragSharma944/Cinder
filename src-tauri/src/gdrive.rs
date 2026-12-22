//! Google Drive save backup & restore (`drive.file` scope).
//!
//! Folder structure in the user's own Drive:
//!   My Drive/
//!     Cinder Saves/
//!       <Game Title>/
//!         <device>-<unix>.zip     (latest 3 kept per game)
//!         latest.json             (deviceId, updatedAt, sha256, sizeBytes, gameTitle, ludusaviName, fileName)
//!
//! Safety:
//! - Only accesses files/folders created by Cinder (`drive.file`).
//! - Never logs access tokens.
//! - Verifies SHA-256 before extracting downloaded backups.
//! - Zip-slip protection (rejects `..`, absolute paths, drive prefixes) & size/file caps.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::database::{self, Pool};
use crate::google_auth;

const DRIVE_API: &str = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3";
const ROOT_FOLDER: &str = "Cinder Saves";
const KEEP_BACKUPS: usize = 3;
const MAX_BACKUP_BYTES: u64 = 500 * 1024 * 1024; // 500 MB cap
const MAX_BACKUP_FILES: usize = 10_000;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CloudManifest {
    pub device_id: String,
    pub updated_at: i64,
    pub sha256: String,
    pub size_bytes: u64,
    pub files: usize,
    pub game_title: String,
    pub ludusavi_name: String,
    pub file_name: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DriveGameStatus {
    pub signed_in: bool,
    pub folder_name: String,
    pub has_backup: bool,
    pub updated_at: Option<i64>,
    pub size_bytes: Option<u64>,
    pub files: Option<usize>,
    pub device_id: Option<String>,
    pub last_synced_sha: Option<String>,
    pub cloud_sha: Option<String>,
}

// ---------- Pure helpers (unit tested) ----------

pub fn sanitize_folder_name(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => ' ',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "Game".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

pub fn sha256_hex(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    let digest = h.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(out, "{b:02x}");
    }
    out
}

/// Zips all files inside `dir` into memory (deflate). Returns `(zip_bytes, sha256, file_count)`.
pub fn zip_dir(dir: &Path) -> Result<(Vec<u8>, String, usize), String> {
    if !dir.is_dir() {
        return Err("No local backup folder found for this game yet.".into());
    }
    let mut buf = Cursor::new(Vec::new());
    let mut files = 0usize;
    let mut total_bytes = 0u64;
    {
        let mut writer = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for entry in WalkDir::new(dir).into_iter().filter_map(|e| e.ok()) {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let rel = path
                .strip_prefix(dir)
                .map_err(|_| "Could not build relative backup path.")?;
            let rel_str = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            let meta = entry.metadata().map_err(|e| e.to_string())?;
            total_bytes = total_bytes.saturating_add(meta.len());
            files += 1;
            if files > MAX_BACKUP_FILES {
                return Err("This game backup has too many files to zip safely.".into());
            }
            if total_bytes > MAX_BACKUP_BYTES {
                return Err("This game save backup exceeds the 500 MB upload limit.".into());
            }
            writer
                .start_file(&rel_str, opts)
                .map_err(|e| format!("Zip error: {e}"))?;
            let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
            std::io::copy(&mut f, &mut writer).map_err(|e| format!("Zip write error: {e}"))?;
        }
        writer.finish().map_err(|e| format!("Zip finalize error: {e}"))?;
    }
    if files == 0 {
        return Err("No save files found inside the backup folder.".into());
    }
    let bytes = buf.into_inner();
    let hash = sha256_hex(&bytes);
    Ok((bytes, hash, files))
}

fn safe_rel_path(name: &str) -> Option<PathBuf> {
    if name.contains('\\') && name.contains(':') {
        return None;
    }
    let normalized = name.replace('\\', "/");
    let p = Path::new(&normalized);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return None, // rejects RootDir, Prefix, ParentDir (`..`)
        }
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Safely extracts a zip into `dest` with zip-slip, file-count, and size limits.
pub fn safe_unzip(bytes: &[u8], dest: &Path) -> Result<usize, String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("Backup archive is invalid or corrupted: {e}"))?;
    if archive.len() > MAX_BACKUP_FILES {
        return Err("Backup archive contains too many entries.".into());
    }
    let mut total_written = 0u64;
    let mut count = 0usize;
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        if file.is_dir() {
            continue;
        }
        let entry_name = file.name().map_err(|e| format!("Invalid zip entry name: {e}"))?;
        let rel = safe_rel_path(&entry_name)
            .ok_or_else(|| "Backup archive contained an unsafe file path.".to_string())?;
        let out_path = dest.join(rel);
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out_file = std::fs::File::create(&out_path).map_err(|e| e.to_string())?;
        let mut chunk = [0u8; 8192];
        loop {
            let n = file.read(&mut chunk).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            total_written = total_written.saturating_add(n as u64);
            if total_written > MAX_BACKUP_BYTES {
                return Err("Backup archive exceeded the 500 MB safety limit.".into());
            }
            out_file.write_all(&chunk[..n]).map_err(|e| e.to_string())?;
        }
        count += 1;
    }
    Ok(count)
}

// ---------- Google Drive REST helpers ----------

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())
}

fn escape_q(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\'', "\\'")
}

async fn find_file(
    client: &reqwest::Client,
    token: &str,
    name: &str,
    parent: Option<&str>,
    is_folder: bool,
) -> Result<Option<String>, String> {
    let mime = if is_folder {
        "mimeType = 'application/vnd.google-apps.folder'"
    } else {
        "mimeType != 'application/vnd.google-apps.folder'"
    };
    let mut q = format!("name = '{}' and {mime} and trashed = false", escape_q(name));
    if let Some(p) = parent {
        q.push_str(&format!(" and '{p}' in parents"));
    }
    let resp = client
        .get(format!("{DRIVE_API}/files"))
        .bearer_auth(token)
        .query(&[("q", q.as_str()), ("fields", "files(id,name)"), ("pageSize", "1")])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Google Drive search failed (HTTP {}).", resp.status().as_u16()));
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(v.get("files")
        .and_then(|f| f.as_array())
        .and_then(|a| a.first())
        .and_then(|f| f.get("id"))
        .and_then(|i| i.as_str())
        .map(String::from))
}

async fn create_folder(
    client: &reqwest::Client,
    token: &str,
    name: &str,
    parent: Option<&str>,
) -> Result<String, String> {
    let mut body = json!({
        "name": name,
        "mimeType": "application/vnd.google-apps.folder",
    });
    if let Some(p) = parent {
        body["parents"] = json!([p]);
    }
    let resp = client
        .post(format!("{DRIVE_API}/files"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Could not create Drive folder (HTTP {}).", resp.status().as_u16()));
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    v.get("id")
        .and_then(|i| i.as_str())
        .map(String::from)
        .ok_or_else(|| "Google Drive returned no folder ID.".to_string())
}

async fn ensure_game_folder(
    client: &reqwest::Client,
    token: &str,
    folder_name: &str,
) -> Result<String, String> {
    let root_id = match find_file(client, token, ROOT_FOLDER, None, true).await? {
        Some(id) => id,
        None => create_folder(client, token, ROOT_FOLDER, None).await?,
    };
    match find_file(client, token, folder_name, Some(&root_id), true).await? {
        Some(id) => Ok(id),
        None => create_folder(client, token, folder_name, Some(&root_id)).await,
    }
}

async fn upload_bytes(
    client: &reqwest::Client,
    token: &str,
    parent_id: &str,
    name: &str,
    mime: &str,
    bytes: Vec<u8>,
    existing_id: Option<&str>,
) -> Result<String, String> {
    let boundary = format!("cinder_{}", uuid::Uuid::new_v4().simple());
    let meta = match existing_id {
        Some(_) => json!({ "name": name }),
        None => json!({ "name": name, "parents": [parent_id] }),
    };
    let mut body = Vec::with_capacity(bytes.len() + 512);
    write!(
        body,
        "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--{boundary}\r\nContent-Type: {mime}\r\n\r\n",
        meta
    )
    .map_err(|e| e.to_string())?;
    body.extend_from_slice(&bytes);
    write!(body, "\r\n--{boundary}--").map_err(|e| e.to_string())?;

    let req = match existing_id {
        Some(id) => client.patch(format!("{DRIVE_UPLOAD}/files/{id}?uploadType=multipart")),
        None => client.post(format!("{DRIVE_UPLOAD}/files?uploadType=multipart")),
    };
    let resp = req
        .bearer_auth(token)
        .header("Content-Type", format!("multipart/related; boundary={boundary}"))
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Google Drive upload failed (HTTP {}).", resp.status().as_u16()));
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    v.get("id")
        .and_then(|i| i.as_str())
        .map(String::from)
        .ok_or_else(|| "Google Drive returned no file ID.".to_string())
}

async fn download_bytes(client: &reqwest::Client, token: &str, file_id: &str) -> Result<Vec<u8>, String> {
    let resp = client
        .get(format!("{DRIVE_API}/files/{file_id}"))
        .bearer_auth(token)
        .query(&[("alt", "media")])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Google Drive download failed (HTTP {}).", resp.status().as_u16()));
    }
    Ok(resp.bytes().await.map_err(|e| e.to_string())?.to_vec())
}

async fn prune_old_zips(client: &reqwest::Client, token: &str, folder_id: &str) -> Result<(), String> {
    let q = format!("'{}' in parents and name contains '.zip' and trashed = false", folder_id);
    let resp = client
        .get(format!("{DRIVE_API}/files"))
        .bearer_auth(token)
        .query(&[
            ("q", q.as_str()),
            ("fields", "files(id,name,createdTime)"),
            ("orderBy", "createdTime desc"),
            ("pageSize", "20"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(());
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    if let Some(files) = v.get("files").and_then(|f| f.as_array()) {
        for old in files.iter().skip(KEEP_BACKUPS) {
            if let Some(id) = old.get("id").and_then(|i| i.as_str()) {
                let _ = client
                    .delete(format!("{DRIVE_API}/files/{id}"))
                    .bearer_auth(token)
                    .send()
                    .await;
            }
        }
    }
    Ok(())
}

// ---------- High-level operations ----------

pub async fn game_status(pool: &Pool, game_title: &str, canonical_key: &str) -> DriveGameStatus {
    let folder_name = sanitize_folder_name(game_title);
    let last_synced_sha = database::get_setting(pool, &format!("drive_sha:{canonical_key}"))
        .await
        .ok()
        .flatten()
        .filter(|s| !s.is_empty());

    let Ok(token) = google_auth::access_token(pool).await else {
        return DriveGameStatus {
            signed_in: false,
            folder_name,
            has_backup: false,
            updated_at: None,
            size_bytes: None,
            files: None,
            device_id: None,
            last_synced_sha,
            cloud_sha: None,
        };
    };

    let Ok(client) = http() else {
        return DriveGameStatus {
            signed_in: true,
            folder_name,
            has_backup: false,
            updated_at: None,
            size_bytes: None,
            files: None,
            device_id: None,
            last_synced_sha,
            cloud_sha: None,
        };
    };

    let root = find_file(&client, &token, ROOT_FOLDER, None, true).await.ok().flatten();
    let folder = match root {
        Some(r) => find_file(&client, &token, &folder_name, Some(&r), true).await.ok().flatten(),
        None => None,
    };
    let manifest_id = match folder {
        Some(f) => find_file(&client, &token, "latest.json", Some(&f), false).await.ok().flatten(),
        None => None,
    };
    let manifest = match manifest_id {
        Some(id) => download_bytes(&client, &token, &id)
            .await
            .ok()
            .and_then(|b| serde_json::from_slice::<CloudManifest>(&b).ok()),
        None => None,
    };

    DriveGameStatus {
        signed_in: true,
        folder_name,
        has_backup: manifest.is_some(),
        updated_at: manifest.as_ref().map(|m| m.updated_at),
        size_bytes: manifest.as_ref().map(|m| m.size_bytes),
        files: manifest.as_ref().map(|m| m.files),
        device_id: manifest.as_ref().map(|m| m.device_id.clone()),
        last_synced_sha,
        cloud_sha: manifest.as_ref().map(|m| m.sha256.clone()),
    }
}

pub async fn upload_backup(
    pool: &Pool,
    game_title: &str,
    canonical_key: &str,
    ludusavi_name: &str,
    backup_dir: &Path,
) -> Result<CloudManifest, String> {
    let token = google_auth::access_token(pool).await?;
    let device = database::ensure_device(pool).await.map_err(|e| e.to_string())?;
    let dir_owned = backup_dir.to_path_buf();
    let (zip_bytes, sha256, files) =
        tauri::async_runtime::spawn_blocking(move || zip_dir(&dir_owned))
            .await
            .map_err(|e| e.to_string())??;

    let now = database::now();
    let short_dev: String = device.id.chars().take(8).collect();
    let file_name = format!("{short_dev}-{now}.zip");
    let folder_name = sanitize_folder_name(game_title);
    let client = http()?;
    let folder_id = ensure_game_folder(&client, &token, &folder_name).await?;

    let size_bytes = zip_bytes.len() as u64;
    upload_bytes(&client, &token, &folder_id, &file_name, "application/zip", zip_bytes, None).await?;

    let manifest = CloudManifest {
        device_id: device.id,
        updated_at: now,
        sha256: sha256.clone(),
        size_bytes,
        files,
        game_title: game_title.to_string(),
        ludusavi_name: ludusavi_name.to_string(),
        file_name,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    let existing_manifest = find_file(&client, &token, "latest.json", Some(&folder_id), false).await?;
    upload_bytes(
        &client,
        &token,
        &folder_id,
        "latest.json",
        "application/json",
        manifest_bytes,
        existing_manifest.as_deref(),
    )
    .await?;

    let _ = prune_old_zips(&client, &token, &folder_id).await;
    let _ = database::set_setting(pool, &format!("drive_sha:{canonical_key}"), &sha256).await;
    Ok(manifest)
}

pub async fn download_backup(
    pool: &Pool,
    game_title: &str,
    canonical_key: &str,
    dest_dir: &Path,
) -> Result<CloudManifest, String> {
    let token = google_auth::access_token(pool).await?;
    let folder_name = sanitize_folder_name(game_title);
    let client = http()?;

    let root_id = find_file(&client, &token, ROOT_FOLDER, None, true)
        .await?
        .ok_or_else(|| "No 'Cinder Saves' folder found on your Google Drive yet.".to_string())?;
    let folder_id = find_file(&client, &token, &folder_name, Some(&root_id), true)
        .await?
        .ok_or_else(|| format!("No cloud backup found for {game_title}."))?;
    let manifest_id = find_file(&client, &token, "latest.json", Some(&folder_id), false)
        .await?
        .ok_or_else(|| "Cloud backup metadata (latest.json) is missing.".to_string())?;
    let manifest_bytes = download_bytes(&client, &token, &manifest_id).await?;
    let manifest: CloudManifest =
        serde_json::from_slice(&manifest_bytes).map_err(|e| format!("Invalid backup metadata: {e}"))?;

    let zip_id = find_file(&client, &token, &manifest.file_name, Some(&folder_id), false)
        .await?
        .ok_or_else(|| "Cloud backup zip file is missing.".to_string())?;
    let zip_bytes = download_bytes(&client, &token, &zip_id).await?;

    let actual_sha = sha256_hex(&zip_bytes);
    if actual_sha != manifest.sha256 {
        return Err("Downloaded backup failed integrity check (SHA-256 mismatch). Nothing was restored.".into());
    }

    let dest_owned = dest_dir.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || safe_unzip(&zip_bytes, &dest_owned))
        .await
        .map_err(|e| e.to_string())??;

    let _ = database::set_setting(pool, &format!("drive_sha:{canonical_key}"), &manifest.sha256).await;
    Ok(manifest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_folder_name_strips_windows_bad_chars() {
        assert_eq!(sanitize_folder_name("GTA: V / Enhanced?"), "GTA- V - Enhanced-");
        assert_eq!(sanitize_folder_name("   ...  "), "Game");
    }

    #[test]
    fn sha256_hex_is_deterministic() {
        assert_eq!(
            sha256_hex(b"hello"),
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
    }

    #[test]
    fn zip_and_safe_unzip_roundtrip() {
        let base = std::env::temp_dir().join(format!("cinder_zip_test_{}", uuid::Uuid::new_v4()));
        let src = base.join("src");
        let dst = base.join("dst");
        std::fs::create_dir_all(src.join("slot1")).unwrap();
        std::fs::write(src.join("slot1").join("save.dat"), b"progress-42").unwrap();

        let (bytes, sha, count) = zip_dir(&src).unwrap();
        assert_eq!(count, 1);
        assert_eq!(sha, sha256_hex(&bytes));

        let extracted = safe_unzip(&bytes, &dst).unwrap();
        assert_eq!(extracted, 1);
        assert_eq!(std::fs::read(dst.join("slot1").join("save.dat")).unwrap(), b"progress-42");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn safe_unzip_rejects_zip_slip_paths() {
        assert!(safe_rel_path("../evil.txt").is_none());
        assert!(safe_rel_path("a/../../evil.txt").is_none());
        assert!(safe_rel_path("/etc/passwd").is_none());
        assert!(safe_rel_path("C:\\Windows\\system32\\x").is_none());
        assert_eq!(
            safe_rel_path("slot1/save.dat").unwrap(),
            PathBuf::from("slot1").join("save.dat")
        );
    }
}
