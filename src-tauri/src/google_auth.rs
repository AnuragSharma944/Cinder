//! Google OAuth 2.0 (Desktop app) with PKCE (S256), loopback redirect, and
//! Windows Credential Manager storage via `keyring`.
//!
//! Scope requested: `openid email profile https://www.googleapis.com/auth/drive.file`
//! (`drive.file` is non-sensitive: Cinder can only access files it created itself).
//!
//! Security rules:
//! - Never log access tokens, refresh tokens, auth codes, or client secrets.
//! - Refresh tokens live in the OS credential store, never in SQLite or localStorage.
//! - Loopback server binds `127.0.0.1:0` (local-only random port) and checks `state`.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::time::{Duration, Instant};

use crate::database::{self, Pool};

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const USERINFO_URL: &str = "https://www.googleapis.com/oauth2/v3/userinfo";
const SCOPES: &str = "openid email profile https://www.googleapis.com/auth/drive.file";

const KEYRING_SERVICE: &str = "com.lumen.launcher.google";
const KEY_REFRESH: &str = "refresh_token";
const KEY_SECRET: &str = "client_secret";

const SETTING_CLIENT_ID: &str = "google_client_id";
const SETTING_EMAIL: &str = "google_email";
const SETTING_NAME: &str = "google_name";
const SETTING_PICTURE: &str = "google_picture";
const SETTING_ACTIVE_ACCOUNT: &str = "google_active_account";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct AccountSnapshot {
    display_name: String,
    bio: String,
    accent_color: String,
    use_avatar_as_banner: bool,
    has_avatar: bool,
    has_banner: bool,
    favorite_ids: Vec<String>,
}

/// Privacy-safe folder key derived from the normalized account email (SHA-256 prefix).
pub fn account_key(email: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(email.trim().to_ascii_lowercase().as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(24);
    for b in &digest[..12] {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn is_valid_account_key(key: &str) -> bool {
    key.len() == 24 && key.bytes().all(|b| b.is_ascii_hexdigit())
}

fn account_dir(data_dir: &Path, key: &str) -> std::path::PathBuf {
    data_dir.join("accounts").join(key)
}

async fn wipe_local_account_state(pool: &Pool, data_dir: &Path) {
    let prof_dir = data_dir.join("profile");
    let _ = std::fs::remove_file(prof_dir.join("avatar.png"));
    let _ = std::fs::remove_file(prof_dir.join("banner.png"));
    let _ = database::reset_profile(pool).await;
    let _ = database::clear_favorites(pool).await;
}

/// Saves the current local profile, avatar/banner, and favorite games under `key`,
/// then resets the active local state so the next account starts completely clean.
pub async fn save_and_reset_account(pool: &Pool, data_dir: &Path, key: &str) {
    if is_valid_account_key(key) {
        if let Ok(prof) = database::get_profile(pool).await {
            let favs = database::favorite_ids(pool).await.unwrap_or_default();
            let dir = account_dir(data_dir, key);
            if std::fs::create_dir_all(&dir).is_ok() {
                let prof_dir = data_dir.join("profile");
                let src_avatar = prof_dir.join("avatar.png");
                let src_banner = prof_dir.join("banner.png");
                let dst_avatar = dir.join("avatar.png");
                let dst_banner = dir.join("banner.png");

                let has_avatar = prof.avatar_path.is_some()
                    && src_avatar.is_file()
                    && std::fs::copy(&src_avatar, &dst_avatar).is_ok();
                if !has_avatar {
                    let _ = std::fs::remove_file(&dst_avatar);
                }

                let has_banner = prof.banner_path.is_some()
                    && src_banner.is_file()
                    && std::fs::copy(&src_banner, &dst_banner).is_ok();
                if !has_banner {
                    let _ = std::fs::remove_file(&dst_banner);
                }

                let snap = AccountSnapshot {
                    display_name: prof.display_name,
                    bio: prof.bio,
                    accent_color: prof.accent_color,
                    use_avatar_as_banner: prof.use_avatar_as_banner,
                    has_avatar,
                    has_banner,
                    favorite_ids: favs,
                };
                if let Ok(json) = serde_json::to_vec(&snap) {
                    let tmp = dir.join("snapshot.json.tmp");
                    if std::fs::write(&tmp, json).is_ok() {
                        let _ = std::fs::rename(&tmp, dir.join("snapshot.json"));
                    }
                }
            }
        }
    }
    wipe_local_account_state(pool, data_dir).await;
}

/// Switches local profile and favorite games to match `email`:
/// preserves any previous account in a snapshot, starts fresh for new accounts,
/// and restores saved state when switching back to a previously used account.
pub async fn switch_local_account(pool: &Pool, data_dir: &Path, email: &str) {
    let trimmed = email.trim();
    if trimmed.is_empty() {
        return;
    }
    let new_key = account_key(trimmed);
    let prev_key = database::get_setting(pool, SETTING_ACTIVE_ACCOUNT)
        .await
        .ok()
        .flatten()
        .filter(|s| is_valid_account_key(s));

    if prev_key.as_deref() == Some(new_key.as_str()) {
        return;
    }

    if let Some(prev) = prev_key {
        save_and_reset_account(pool, data_dir, &prev).await;
    } else {
        wipe_local_account_state(pool, data_dir).await;
    }

    let dir = account_dir(data_dir, &new_key);
    let snap_path = dir.join("snapshot.json");
    if let Ok(raw) = std::fs::read(&snap_path) {
        if let Ok(snap) = serde_json::from_slice::<AccountSnapshot>(&raw) {
            let _ = database::save_profile(pool, &snap.display_name, &snap.bio, &snap.accent_color).await;
            let _ = database::set_use_avatar_as_banner(pool, snap.use_avatar_as_banner).await;

            let prof_dir = data_dir.join("profile");
            let _ = std::fs::create_dir_all(&prof_dir);
            if snap.has_avatar {
                let src = dir.join("avatar.png");
                let dst = prof_dir.join("avatar.png");
                if src.is_file() && std::fs::copy(&src, &dst).is_ok() {
                    let _ = database::set_image_path(pool, "avatar", Some(&dst.to_string_lossy())).await;
                }
            }
            if snap.has_banner {
                let src = dir.join("banner.png");
                let dst = prof_dir.join("banner.png");
                if src.is_file() && std::fs::copy(&src, &dst).is_ok() {
                    let _ = database::set_image_path(pool, "banner", Some(&dst.to_string_lossy())).await;
                }
            }
            let _ = database::replace_favorites(pool, &snap.favorite_ids).await;
        }
    }

    let _ = database::set_setting(pool, SETTING_ACTIVE_ACCOUNT, &new_key).await;
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GoogleStatus {
    pub configured: bool,
    pub signed_in: bool,
    pub client_id: String,
    pub has_secret: bool,
    pub email: Option<String>,
    pub name: Option<String>,
    pub picture: Option<String>,
}

// ---------- OS credential store helpers ----------

#[cfg(windows)]
fn cred_get(name: &str) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, name)
        .ok()?
        .get_password()
        .ok()
        .filter(|s| !s.trim().is_empty())
}

#[cfg(windows)]
fn cred_set(name: &str, value: &str) -> Result<(), String> {
    keyring::Entry::new(KEYRING_SERVICE, name)
        .map_err(|e| format!("Credential store error: {e}"))?
        .set_password(value)
        .map_err(|e| format!("Could not save credential: {e}"))
}

#[cfg(windows)]
fn cred_delete(name: &str) {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, name) {
        let _ = entry.delete_credential();
    }
}

#[cfg(not(windows))]
fn cred_get(_name: &str) -> Option<String> {
    None
}

#[cfg(not(windows))]
fn cred_set(_name: &str, _value: &str) -> Result<(), String> {
    Err("Google credential storage is currently implemented for Windows only.".into())
}

#[cfg(not(windows))]
fn cred_delete(_name: &str) {}

// ---------- PKCE & callback parsing (pure helpers, unit tested) ----------

pub fn random_token(bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; bytes];
    getrandom::getrandom(&mut buf).map_err(|e| format!("Random generator error: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

pub fn pkce_challenge(verifier: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(hasher.finalize())
}

pub fn valid_client_id(id: &str) -> bool {
    let t = id.trim();
    t.ends_with(".apps.googleusercontent.com") && t.len() > 32 && !t.contains(char::is_whitespace)
}

/// Parses the first line of the HTTP loopback request (`GET /callback?code=...&state=... HTTP/1.1`).
pub fn parse_callback(request: &str) -> Result<(String, String), String> {
    let first = request.lines().next().unwrap_or("");
    let path = first.split_whitespace().nth(1).unwrap_or("");
    let url = reqwest::Url::parse(&format!("http://127.0.0.1{path}"))
        .map_err(|_| "Invalid OAuth callback request.".to_string())?;
    let mut code: Option<String> = None;
    let mut state: Option<String> = None;
    let mut error: Option<String> = None;
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "code" => code = Some(v.into_owned()),
            "state" => state = Some(v.into_owned()),
            "error" => error = Some(v.into_owned()),
            _ => {}
        }
    }
    if let Some(e) = error {
        return Err(if e == "access_denied" {
            "Google sign-in was cancelled.".into()
        } else {
            format!("Google returned an error: {e}")
        });
    }
    Ok((
        code.filter(|s| !s.is_empty())
            .ok_or_else(|| "Google did not return an authorization code.".to_string())?,
        state
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Google did not return the state parameter.".to_string())?,
    ))
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

fn reply_html(title: &str, body: &str) -> String {
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>Cinder</title>\
         <style>body{{margin:0;height:100vh;display:grid;place-items:center;\
         background:#0c0d10;color:#f5f5f7;font-family:system-ui,sans-serif;}}\
         .card{{padding:32px 36px;border-radius:24px;background:#161a20;\
         border:1px solid rgba(255,255,255,.14);text-align:center;max-width:380px;}}\
         h1{{margin:0 0 8px;font-size:20px;}}p{{margin:0;color:rgba(245,245,247,.72);font-size:14px;}}</style>\
         </head><body><div class=\"card\"><h1>{title}</h1><p>{body}</p></div></body></html>"
    );
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        html.len(),
        html
    )
}

fn wait_for_callback(listener: TcpListener, expected_state: &str) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Could not configure local callback: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        if Instant::now() > deadline {
            return Err("Google sign-in timed out after 3 minutes.".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                // Ignore browser favicon requests on the same port.
                if req.starts_with("GET /favicon") {
                    let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
                    continue;
                }
                match parse_callback(&req) {
                    Ok((code, state)) if state == expected_state => {
                        let _ = stream.write_all(
                            reply_html("Signed in to Cinder", "You can close this tab and return to Cinder.")
                                .as_bytes(),
                        );
                        return Ok(code);
                    }
                    Ok(_) => {
                        let _ = stream.write_all(
                            reply_html("Sign-in mismatch", "Security state check failed. Please try again.")
                                .as_bytes(),
                        );
                        return Err("Google sign-in security check (state) failed.".into());
                    }
                    Err(e) => {
                        let _ = stream.write_all(
                            reply_html("Sign-in not completed", "You can close this tab and try again in Cinder.")
                                .as_bytes(),
                        );
                        return Err(e);
                    }
                }
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(120));
            }
            Err(e) => return Err(format!("Local callback failed: {e}")),
        }
    }
}

// ---------- Built-in Vercel OAuth proxy ----------

fn proxy_oauth_url() -> String {
    format!("{}/api/google-oauth", crate::igdb::PROXY)
}

async fn fetch_proxy_client_id() -> Option<String> {
    let resp = http_client()
        .ok()?
        .get(proxy_oauth_url())
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let v = resp.json::<Value>().await.ok()?;
    let configured = v.get("configured").and_then(|b| b.as_bool()).unwrap_or(false);
    if !configured {
        return None;
    }
    v.get("clientId")
        .and_then(|s| s.as_str())
        .map(str::trim)
        .filter(|id| valid_client_id(id))
        .map(String::from)
}

/// Resolves the Google Desktop OAuth Client ID: local override first, otherwise proxy.
/// Returns `(client_id, using_proxy)`.
async fn resolve_client_id(pool: &Pool) -> Option<(String, bool)> {
    let local = database::get_setting(pool, SETTING_CLIENT_ID)
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    if valid_client_id(&local) {
        return Some((local.trim().to_string(), false));
    }
    fetch_proxy_client_id().await.map(|id| (id, true))
}

// ---------- Public API ----------

pub async fn status(pool: &Pool) -> GoogleStatus {
    let local_id = database::get_setting(pool, SETTING_CLIENT_ID)
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    let has_local = valid_client_id(&local_id);
    let proxy_id = if has_local {
        None
    } else {
        fetch_proxy_client_id().await
    };
    let configured = has_local || proxy_id.is_some();
    let client_id = if has_local {
        local_id
    } else {
        String::new()
    };
    let email = database::get_setting(pool, SETTING_EMAIL).await.ok().flatten().filter(|s| !s.is_empty());
    let name = database::get_setting(pool, SETTING_NAME).await.ok().flatten().filter(|s| !s.is_empty());
    let picture = database::get_setting(pool, SETTING_PICTURE).await.ok().flatten().filter(|s| !s.is_empty());
    let has_refresh = cred_get(KEY_REFRESH).is_some();
    let has_secret = cred_get(KEY_SECRET).is_some();

    GoogleStatus {
        configured,
        signed_in: has_refresh && email.is_some(),
        client_id,
        has_secret,
        email,
        name,
        picture,
    }
}

pub async fn save_client(pool: &Pool, client_id: &str, client_secret: Option<&str>) -> Result<GoogleStatus, String> {
    let id = client_id.trim();
    if id.is_empty() {
        database::set_setting(pool, SETTING_CLIENT_ID, "").await.map_err(|e| e.to_string())?;
        cred_delete(KEY_SECRET);
        return Ok(status(pool).await);
    }
    if !valid_client_id(id) {
        return Err("Enter a valid Google Desktop OAuth Client ID (ends with .apps.googleusercontent.com).".into());
    }
    database::set_setting(pool, SETTING_CLIENT_ID, id)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(sec) = client_secret {
        let s = sec.trim();
        if !s.is_empty() {
            cred_set(KEY_SECRET, s)?;
        }
    }
    Ok(status(pool).await)
}

pub async fn sign_in<F>(pool: &Pool, open_browser: F) -> Result<GoogleStatus, String>
where
    F: FnOnce(&str) -> Result<(), String>,
{
    let Some((client_id, use_proxy)) = resolve_client_id(pool).await else {
        return Err("Google Sign-In is not configured yet.".into());
    };

    let verifier = random_token(32)?;
    let challenge = pkce_challenge(&verifier);
    let state = random_token(16)?;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Could not start local sign-in listener: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Could not read local port: {e}"))?
        .port();
    let redirect = format!("http://127.0.0.1:{port}/callback");

    let mut auth_url = reqwest::Url::parse(AUTH_URL).map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", client_id.trim())
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPES)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("state", &state);

    open_browser(auth_url.as_str())?;

    let code = tauri::async_runtime::spawn_blocking(move || wait_for_callback(listener, &state))
        .await
        .map_err(|e| e.to_string())??;

    // Exchange authorization code for tokens (never log the response body).
    let resp = if use_proxy {
        http_client()?
            .post(proxy_oauth_url())
            .json(&serde_json::json!({
                "grant_type": "authorization_code",
                "code": code,
                "code_verifier": verifier,
                "redirect_uri": redirect,
            }))
            .send()
            .await
            .map_err(|e| e.to_string())?
    } else {
        let mut form: Vec<(&str, String)> = vec![
            ("code", code),
            ("client_id", client_id.trim().to_string()),
            ("code_verifier", verifier),
            ("redirect_uri", redirect),
            ("grant_type", "authorization_code".into()),
        ];
        if let Some(secret) = cred_get(KEY_SECRET) {
            form.push(("client_secret", secret));
        }
        http_client()?
            .post(TOKEN_URL)
            .form(&form)
            .send()
            .await
            .map_err(|e| e.to_string())?
    };
    if !resp.status().is_success() {
        return Err(format!(
            "Google token exchange failed (HTTP {}). Please try again.",
            resp.status().as_u16()
        ));
    }
    let tok: Value = resp.json().await.map_err(|e| e.to_string())?;
    let access_token = tok
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or("Google did not return an access token.")?;
    let refresh_token = tok
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .ok_or("Google did not return a refresh token. Try removing Cinder access in your Google Account and signing in again.")?;

    cred_set(KEY_REFRESH, refresh_token)?;

    // Fetch basic profile info (name, email, picture) for display only.
    let info_resp = http_client()?
        .get(USERINFO_URL)
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if info_resp.status().is_success() {
        if let Ok(info) = info_resp.json::<Value>().await {
            let email = info.get("email").and_then(|v| v.as_str()).unwrap_or("");
            let name = info.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let picture = info.get("picture").and_then(|v| v.as_str()).unwrap_or("");
            let _ = database::set_setting(pool, SETTING_EMAIL, email).await;
            let _ = database::set_setting(pool, SETTING_NAME, name).await;
            let _ = database::set_setting(pool, SETTING_PICTURE, picture).await;
        }
    }

    Ok(status(pool).await)
}

/// Silently refreshes an access token using the stored refresh token (used by Drive sync).
#[allow(dead_code)]
pub async fn access_token(pool: &Pool) -> Result<String, String> {
    let Some((client_id, use_proxy)) = resolve_client_id(pool).await else {
        return Err("Google client is not configured.".into());
    };
    let refresh = cred_get(KEY_REFRESH)
        .ok_or_else(|| "Not signed in to Google.".to_string())?;
    let resp = if use_proxy {
        http_client()?
            .post(proxy_oauth_url())
            .json(&serde_json::json!({
                "grant_type": "refresh_token",
                "refresh_token": refresh,
            }))
            .send()
            .await
            .map_err(|e| e.to_string())?
    } else {
        let mut form: Vec<(&str, String)> = vec![
            ("client_id", client_id.trim().to_string()),
            ("refresh_token", refresh),
            ("grant_type", "refresh_token".into()),
        ];
        if let Some(secret) = cred_get(KEY_SECRET) {
            form.push(("client_secret", secret));
        }
        http_client()?
            .post(TOKEN_URL)
            .form(&form)
            .send()
            .await
            .map_err(|e| e.to_string())?
    };
    if !resp.status().is_success() {
        return Err("Google session expired. Please sign in again in Settings > Account.".into());
    }
    let tok: Value = resp.json().await.map_err(|e| e.to_string())?;
    tok.get("access_token")
        .and_then(|v| v.as_str())
        .map(String::from)
        .ok_or_else(|| "Google returned no access token.".to_string())
}

pub async fn sign_out(pool: &Pool, data_dir: &Path) -> Result<GoogleStatus, String> {
    if let Some(refresh) = cred_get(KEY_REFRESH) {
        // Best-effort revoke; local sign-out always succeeds even when offline.
        if let Ok(client) = http_client() {
            let _ = client.post(REVOKE_URL).form(&[("token", refresh)]).send().await;
        }
    }
    cred_delete(KEY_REFRESH);

    let key = database::get_setting(pool, SETTING_ACTIVE_ACCOUNT)
        .await
        .ok()
        .flatten()
        .filter(|s| is_valid_account_key(s))
        .or_else(|| None);
    let key = match key {
        Some(k) => Some(k),
        None => database::get_setting(pool, SETTING_EMAIL)
            .await
            .ok()
            .flatten()
            .filter(|e| !e.trim().is_empty())
            .map(|e| account_key(&e)),
    };
    if let Some(k) = key {
        save_and_reset_account(pool, data_dir, &k).await;
    } else {
        wipe_local_account_state(pool, data_dir).await;
    }

    let _ = database::set_setting(pool, SETTING_ACTIVE_ACCOUNT, "").await;
    let _ = database::set_setting(pool, SETTING_EMAIL, "").await;
    let _ = database::set_setting(pool, SETTING_NAME, "").await;
    let _ = database::set_setting(pool, SETTING_PICTURE, "").await;
    Ok(status(pool).await)
}

/// Applies the signed-in Google account's display name and profile picture as defaults
/// for the local Cinder profile, only when the user has not customized them yet.
pub async fn sync_profile_defaults(pool: &Pool, data_dir: &std::path::Path) -> Result<database::LocalProfile, String> {
    let mut profile = database::get_profile(pool).await.map_err(|e| e.to_string())?;
    let st = status(pool).await;
    if !st.signed_in {
        return Ok(profile);
    }

    // 1. Default display name (only if still "Player" / empty).
    let is_default_name = profile.display_name.trim().is_empty() || profile.display_name == "Player";
    if is_default_name {
        if let Some(g_name) = st.name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let safe_name: String = g_name.chars().take(24).collect();
            if let Ok(updated) = database::save_profile(pool, &safe_name, &profile.bio, &profile.accent_color).await {
                profile = updated;
            }
        }
    }

    // 2. Default profile picture (only if user has no avatar saved yet).
    if profile.avatar_path.is_none() {
        if let Some(pic_url) = st.picture.as_deref().filter(|u| u.starts_with("https://")) {
            let hd_url = pic_url.replace("=s96-c", "=s256-c");
            if let Ok(bytes) = crate::imgstats::fetch_bytes(&hd_url).await {
                let target = data_dir.join("profile").join("avatar.png");
                let saved_ok = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
                    let img = image::load_from_memory(&bytes)
                        .map_err(|_| "Could not decode Google profile photo.".to_string())?;
                    let sized = img.resize_to_fill(256, 256, image::imageops::FilterType::Lanczos3);
                    if let Some(parent) = target.parent() {
                        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                    }
                    let tmp = target.with_extension("png.tmp");
                    let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
                    sized
                        .write_to(&mut file, image::ImageFormat::Png)
                        .map_err(|e| e.to_string())?;
                    drop(file);
                    std::fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
                    Ok(target.to_string_lossy().to_string())
                })
                .await
                .map_err(|e| e.to_string())?;
                if let Ok(path) = saved_ok {
                    if let Ok(updated) = database::set_image_path(pool, "avatar", Some(&path)).await {
                        profile = updated;
                    }
                }
            }
        }
    }

    Ok(profile)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_matches_rfc7636_sha256() {
        // RFC 7636 Appendix B test vector.
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(pkce_challenge(verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn parses_callback_code_and_state() {
        let req = "GET /callback?state=xyz123&code=4/abc-DEF&scope=openid HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
        assert_eq!(parse_callback(req).unwrap(), ("4/abc-DEF".into(), "xyz123".into()));
    }

    #[test]
    fn rejects_callback_with_error_or_missing_code() {
        assert!(parse_callback("GET /callback?error=access_denied HTTP/1.1\r\n").is_err());
        assert!(parse_callback("GET /callback?state=abc HTTP/1.1\r\n").is_err());
    }

    #[test]
    fn validates_google_client_id_format() {
        assert!(valid_client_id("1234567890-abcdefg.apps.googleusercontent.com"));
        assert!(!valid_client_id("not-a-client-id"));
        assert!(!valid_client_id("bad id.apps.googleusercontent.com"));
    }

    #[test]
    fn account_key_is_stable_and_case_insensitive() {
        let a = account_key("User@Example.COM ");
        let b = account_key("user@example.com");
        let c = account_key("other@example.com");
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert!(is_valid_account_key(&a));
    }

    #[tokio::test]
    async fn switching_accounts_isolates_and_restores_profile_and_favorites() {
        let pool = database::test_pool().await;
        let tmp = std::env::temp_dir().join(format!("cinder-acct-test-{}", uuid::Uuid::new_v4().simple()));
        let prof_dir = tmp.join("profile");
        std::fs::create_dir_all(&prof_dir).unwrap();
        let avatar_file = prof_dir.join("avatar.png");
        std::fs::write(&avatar_file, b"avatar-a").unwrap();

        database::add_to_library(&pool, "steam:1", "steam", "1", "Game A").await.unwrap();
        database::add_to_library(&pool, "steam:2", "steam", "2", "Game B").await.unwrap();

        // Account A signs in first, then customizes profile, avatar, & favorites game 1.
        switch_local_account(&pool, &tmp, "a@example.com").await;
        std::fs::create_dir_all(&prof_dir).unwrap();
        std::fs::write(&avatar_file, b"avatar-a").unwrap();
        database::save_profile(&pool, "Account A", "Bio A", "#34c759").await.unwrap();
        database::set_image_path(&pool, "avatar", Some(&avatar_file.to_string_lossy())).await.unwrap();
        database::toggle_favorite(&pool, "steam:1").await.unwrap();

        // Sign out / switch to Account B: nothing from A leaks into B.
        switch_local_account(&pool, &tmp, "b@example.com").await;
        let pb = database::get_profile(&pool).await.unwrap();
        assert_eq!(pb.display_name, "Player");
        assert_eq!(pb.bio, "");
        assert_eq!(pb.accent_color, "#0a84ff");
        assert!(pb.avatar_path.is_none());
        assert!(!avatar_file.exists());
        assert!(database::favorite_ids(&pool).await.unwrap().is_empty());

        // Account B favorites game 2 and sets its own name.
        database::save_profile(&pool, "Account B", "Bio B", "#ff375f").await.unwrap();
        database::toggle_favorite(&pool, "steam:2").await.unwrap();

        // Switch back to Account A: A's name, bio, avatar, and favorite game 1 come back.
        switch_local_account(&pool, &tmp, "a@example.com").await;
        let pa = database::get_profile(&pool).await.unwrap();
        assert_eq!(pa.display_name, "Account A");
        assert_eq!(pa.bio, "Bio A");
        assert_eq!(pa.accent_color, "#34c759");
        assert!(pa.avatar_path.is_some());
        assert_eq!(std::fs::read(&avatar_file).unwrap(), b"avatar-a");
        assert_eq!(database::favorite_ids(&pool).await.unwrap(), vec!["steam:1".to_string()]);

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
