//! Friends list, one-time unique `@username`, and private-to-friends profile showcase
//! backed by Firebase Auth + Cloud Firestore REST API (Spark free plan).
//!
//! Security model:
//! - Uses Cinder's public Firebase Web `apiKey` & `projectId` (designed for client apps).
//! - Exchanges the user's Google OAuth `access_token` for a Firebase `idToken` via
//!   `accounts:signInWithIdp` so Firestore Security Rules enforce `request.auth.uid`.
//! - Never logs tokens, refresh tokens, or user emails.
//! - One-time `@username` lock is enforced BOTH here and inside Firestore Security Rules.
//! - Full showcase (bio, banner, playtime, nowPlaying, favorites, most played) lives in
//!   `users/{uid}/showcase/profile`, readable only by the owner and accepted friends.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::database::{self, Pool};
use crate::google_auth;

const FIREBASE_API_KEY: &str = "AIzaSyDO6xhRFfahdaMEi1JSaoybpaGMrTkmc1w";
const FIREBASE_PROJECT_ID: &str = "cinder-518515";
const IDP_URL: &str = "https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp";

fn docs_base() -> String {
    format!("https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}/databases/(default)/documents")
}

fn doc_name(rel: &str) -> String {
    format!("projects/{FIREBASE_PROJECT_ID}/databases/(default)/documents/{rel}")
}

#[derive(Clone)]
struct FbSession {
    uid: String,
    id_token: String,
    expires: Instant,
}

fn session_slot() -> &'static Mutex<Option<FbSession>> {
    static SLOT: OnceLock<Mutex<Option<FbSession>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

pub fn clear_session() {
    let mut g = session_slot().lock().unwrap_or_else(|e| e.into_inner());
    *g = None;
}

// ---------- Public types returned to the UI ----------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SocialUser {
    pub uid: String,
    pub username: String,
    pub username_locked: bool,
    pub display_name: String,
    pub avatar: Option<String>,
    pub accent_color: String,
    pub relation: String, // "self" | "friend" | "incoming" | "outgoing" | "none"
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ShowcaseGame {
    pub title: String,
    #[serde(default)]
    pub playtime_secs: i64,
    #[serde(default)]
    pub cover: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FriendSummary {
    pub uid: String,
    pub username: String,
    pub display_name: String,
    pub avatar: Option<String>,
    pub accent_color: String,
    pub now_playing: Option<String>,
    pub total_playtime_secs: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SocialOverview {
    pub me: SocialUser,
    pub friends: Vec<FriendSummary>,
    pub incoming: Vec<SocialUser>,
    pub outgoing: Vec<SocialUser>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FriendProfile {
    pub uid: String,
    pub username: String,
    pub display_name: String,
    pub avatar: Option<String>,
    pub banner: Option<String>,
    pub accent_color: String,
    pub bio: String,
    pub now_playing: Option<String>,
    pub total_playtime_secs: i64,
    pub games_count: i64,
    pub installed_count: i64,
    pub favorites_count: i64,
    pub favorite_games: Vec<ShowcaseGame>,
    pub top_games: Vec<ShowcaseGame>,
    pub updated_at: i64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UsernameCheck {
    pub username: String,
    pub valid: bool,
    pub available: bool,
    pub reason: Option<String>,
}

// ---------- Pure helpers (unit tested) ----------

pub fn normalize_username(raw: &str) -> String {
    raw.trim().trim_start_matches('@').to_ascii_lowercase()
}

pub fn validate_username(raw: &str) -> Result<String, String> {
    let u = normalize_username(raw);
    if u.len() < 3 || u.len() > 20 {
        return Err("Username must be 3 to 20 characters.".into());
    }
    if !u.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') {
        return Err("Use only lowercase letters, numbers, and underscores (_).".into());
    }
    Ok(u)
}

pub fn generic_username(uid: &str) -> String {
    // Deterministic 6-char base derived from FNV-1a of uid so it stays short & unique.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in uid.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("player_{:06x}", h & 0xff_ffff)
}

pub fn req_doc_id(a: &str, b: &str) -> String {
    if a < b {
        format!("{a}_{b}")
    } else {
        format!("{b}_{a}")
    }
}

// ---------- Firestore REST value helpers ----------

fn fs_str(s: &str) -> Value {
    json!({ "stringValue": s })
}
fn fs_opt_str(s: Option<&str>) -> Value {
    match s.filter(|x| !x.is_empty()) {
        Some(v) => json!({ "stringValue": v }),
        None => json!({ "nullValue": Value::Null }),
    }
}
fn fs_bool(b: bool) -> Value {
    json!({ "booleanValue": b })
}
fn fs_int(n: i64) -> Value {
    json!({ "integerValue": n.to_string() })
}

fn get_str(fields: &Map<String, Value>, k: &str) -> String {
    fields
        .get(k)
        .and_then(|v| v.get("stringValue"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}
fn get_opt_str(fields: &Map<String, Value>, k: &str) -> Option<String> {
    fields
        .get(k)
        .and_then(|v| v.get("stringValue"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(String::from)
}
fn get_bool(fields: &Map<String, Value>, k: &str) -> bool {
    fields
        .get(k)
        .and_then(|v| v.get("booleanValue"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}
fn get_int(fields: &Map<String, Value>, k: &str) -> i64 {
    fields
        .get(k)
        .and_then(|v| v.get("integerValue"))
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0)
}
fn get_games(fields: &Map<String, Value>, k: &str) -> Vec<ShowcaseGame> {
    fields
        .get(k)
        .and_then(|v| v.get("arrayValue"))
        .and_then(|a| a.get("values"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let fm = item.get("mapValue")?.get("fields")?.as_object()?;
                    let title = get_str(fm, "title");
                    if title.is_empty() {
                        return None;
                    }
                    Some(ShowcaseGame {
                        title,
                        playtime_secs: get_int(fm, "playtimeSecs"),
                        cover: get_opt_str(fm, "cover"),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}
fn encode_games(items: &[ShowcaseGame]) -> Value {
    let vals: Vec<Value> = items
        .iter()
        .take(6)
        .map(|g| {
            let mut m = Map::new();
            m.insert("title".into(), fs_str(&g.title));
            m.insert("playtimeSecs".into(), fs_int(g.playtime_secs));
            m.insert("cover".into(), fs_opt_str(g.cover.as_deref()));
            json!({ "mapValue": { "fields": m } })
        })
        .collect();
    json!({ "arrayValue": { "values": vals } })
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

// ---------- Firebase session ----------

async fn ensure_session(pool: &Pool) -> Result<(String, String), String> {
    {
        let g = session_slot().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(s) = g.as_ref() {
            if s.expires > Instant::now() {
                return Ok((s.uid.clone(), s.id_token.clone()));
            }
        }
    }

    let google_tok = google_auth::access_token(pool).await?;
    let resp = http()?
        .post(IDP_URL)
        .query(&[("key", FIREBASE_API_KEY)])
        .json(&json!({
            "postBody": format!("access_token={google_tok}&providerId=google.com"),
            "requestUri": "http://localhost",
            "returnSecureToken": true
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Could not connect to Friends service (HTTP {}).", resp.status().as_u16()));
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    let uid = v
        .get("localId")
        .and_then(|x| x.as_str())
        .ok_or("Friends auth returned no user id.")?
        .to_string();
    let id_token = v
        .get("idToken")
        .and_then(|x| x.as_str())
        .ok_or("Friends auth returned no token.")?
        .to_string();
    let expires_in = v
        .get("expiresIn")
        .and_then(|x| x.as_str())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(3600);

    let mut g = session_slot().lock().unwrap_or_else(|e| e.into_inner());
    *g = Some(FbSession {
        uid: uid.clone(),
        id_token: id_token.clone(),
        expires: Instant::now() + Duration::from_secs(expires_in.saturating_sub(120)),
    });
    Ok((uid, id_token))
}

async fn fs_get(token: &str, rel_path: &str) -> Result<Option<Map<String, Value>>, String> {
    let url = format!("{}/{rel_path}", docs_base());
    let resp = http()?
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if resp.status().as_u16() == 404 {
        return Ok(None);
    }
    if resp.status().as_u16() == 403 {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(format!("Firestore error (HTTP {}).", resp.status().as_u16()));
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(v.get("fields").and_then(|f| f.as_object()).cloned())
}

async fn fs_commit(token: &str, writes: Vec<Value>) -> Result<(), String> {
    let url = format!("{}:commit", docs_base());
    let resp = http()?
        .post(url)
        .bearer_auth(token)
        .json(&json!({ "writes": writes }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        if code == 400 || code == 409 {
            return Err("Username already taken or locked.".into());
        }
        return Err(format!("Could not save change (HTTP {code})."));
    }
    Ok(())
}

async fn fs_list(token: &str, rel_collection: &str) -> Result<Vec<(String, Map<String, Value>)>, String> {
    let url = format!("{}/{rel_collection}", docs_base());
    let resp = http()?
        .get(url)
        .bearer_auth(token)
        .query(&[("pageSize", "100")])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if resp.status().as_u16() == 404 || resp.status().as_u16() == 403 {
        return Ok(Vec::new());
    }
    if !resp.status().is_success() {
        return Err(format!("Could not load list (HTTP {}).", resp.status().as_u16()));
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(v.get("documents")
        .and_then(|d| d.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|doc| {
                    let name = doc.get("name")?.as_str()?;
                    let id = name.rsplit('/').next()?.to_string();
                    let fields = doc.get("fields")?.as_object()?.clone();
                    Some((id, fields))
                })
                .collect()
        })
        .unwrap_or_default())
}

async fn fs_query_requests(token: &str, field: &str, uid: &str) -> Result<Vec<Map<String, Value>>, String> {
    let url = format!("{}:runQuery", docs_base());
    let body = json!({
        "structuredQuery": {
            "from": [{ "collectionId": "friendRequests" }],
            "where": {
                "fieldFilter": {
                    "field": { "fieldPath": field },
                    "op": "EQUAL",
                    "value": { "stringValue": uid }
                }
            },
            "limit": 50
        }
    });
    let resp = http()?
        .post(url)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(Vec::new());
    }
    let arr: Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(arr
        .as_array()
        .map(|rows| {
            rows.iter()
                .filter_map(|r| r.get("document")?.get("fields")?.as_object().cloned())
                .collect()
        })
        .unwrap_or_default())
}

// ---------- Compact JPEG helpers for free Spark-plan avatars/banners ----------

fn read_compressed_jpeg(path: &Path, max_w: u32, max_h: u32, quality: u8) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let img = image::load_from_memory(&bytes).ok()?;
    let sized = img.resize_to_fill(max_w, max_h, image::imageops::FilterType::Triangle);
    let mut out = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality);
    enc.encode_image(&sized.to_rgb8()).ok()?;
    Some(format!("data:image/jpeg;base64,{}", B64.encode(out)))
}

async fn current_avatar_card(pool: &Pool, data_dir: &Path) -> Option<String> {
    let prof = database::get_profile(pool).await.ok()?;
    if prof.avatar_path.is_some() {
        let p = data_dir.join("profile").join("avatar.png");
        let url = tauri::async_runtime::spawn_blocking(move || read_compressed_jpeg(&p, 128, 128, 72))
            .await
            .ok()
            .flatten();
        if url.is_some() {
            return url;
        }
    }
    database::get_setting(pool, "google_picture")
        .await
        .ok()
        .flatten()
        .filter(|s| s.starts_with("https://"))
}

async fn current_banner_showcase(pool: &Pool, data_dir: &Path) -> Option<String> {
    let prof = database::get_profile(pool).await.ok()?;
    let file_name = if prof.use_avatar_as_banner {
        "avatar.png"
    } else if prof.banner_path.is_some() {
        "banner.png"
    } else {
        return None;
    };
    let p = data_dir.join("profile").join(file_name);
    tauri::async_runtime::spawn_blocking(move || read_compressed_jpeg(&p, 960, 280, 68))
        .await
        .ok()
        .flatten()
}

fn user_from_fields(uid: &str, f: &Map<String, Value>, relation: &str) -> SocialUser {
    SocialUser {
        uid: uid.to_string(),
        username: get_str(f, "username"),
        username_locked: get_bool(f, "usernameLocked"),
        display_name: {
            let d = get_str(f, "displayName");
            if d.is_empty() { "Player".into() } else { d }
        },
        avatar: get_opt_str(f, "avatar"),
        accent_color: {
            let c = get_str(f, "accentColor");
            if c.is_empty() { "#0a84ff".into() } else { c }
        },
        relation: relation.to_string(),
    }
}

// ---------- Public API ----------

pub async fn init_me(pool: &Pool, data_dir: &Path) -> Result<SocialUser, String> {
    let (uid, token) = ensure_session(pool).await?;
    let prof = database::get_profile(pool).await.map_err(|e| e.to_string())?;
    let avatar = current_avatar_card(pool, data_dir).await;

    if let Some(existing) = fs_get(&token, &format!("users/{uid}")).await? {
        let local_is_default = prof.display_name.trim().is_empty() || prof.display_name == "Player";
        let cloud_name = get_str(&existing, "displayName");
        let use_cloud_name = local_is_default && !cloud_name.trim().is_empty() && cloud_name != "Player";
        let final_name = if use_cloud_name { cloud_name } else { prof.display_name.clone() };
        let final_avatar = avatar.clone().or_else(|| get_opt_str(&existing, "avatar"));
        let final_accent = if use_cloud_name {
            let c = get_str(&existing, "accentColor");
            if c.is_empty() { prof.accent_color.clone() } else { c }
        } else {
            prof.accent_color.clone()
        };

        // Keep display name, avatar, and accent synced without touching username/lock
        // or clobbering an existing cloud name with a fresh "Player" default.
        let write = json!({
            "update": {
                "name": doc_name(&format!("users/{uid}")),
                "fields": {
                    "username": fs_str(&get_str(&existing, "username")),
                    "usernameLocked": fs_bool(get_bool(&existing, "usernameLocked")),
                    "displayName": fs_str(&final_name),
                    "avatar": fs_opt_str(final_avatar.as_deref()),
                    "accentColor": fs_str(&final_accent),
                    "updatedAt": fs_int(database::now()),
                }
            }
        });
        let _ = fs_commit(&token, vec![write]).await;
        let updated = fs_get(&token, &format!("users/{uid}")).await?.unwrap_or(existing);
        return Ok(user_from_fields(&uid, &updated, "self"));
    }

    // First sign-in: claim a generic unique username (unlocked — user gets 1 rename chance).
    let uname = generic_username(&uid);
    let ts = database::now();
    let writes = vec![
        json!({
            "update": {
                "name": doc_name(&format!("usernames/{uname}")),
                "fields": { "uid": fs_str(&uid) }
            },
            "currentDocument": { "exists": false }
        }),
        json!({
            "update": {
                "name": doc_name(&format!("users/{uid}")),
                "fields": {
                    "username": fs_str(&uname),
                    "usernameLocked": fs_bool(false),
                    "displayName": fs_str(&prof.display_name),
                    "avatar": fs_opt_str(avatar.as_deref()),
                    "accentColor": fs_str(&prof.accent_color),
                    "updatedAt": fs_int(ts),
                }
            }
        }),
    ];
    fs_commit(&token, writes).await?;
    Ok(SocialUser {
        uid,
        username: uname,
        username_locked: false,
        display_name: prof.display_name,
        avatar,
        accent_color: prof.accent_color,
        relation: "self".into(),
    })
}

pub async fn check_username(pool: &Pool, raw: &str) -> Result<UsernameCheck, String> {
    let normalized = normalize_username(raw);
    let valid_name = match validate_username(&normalized) {
        Ok(u) => u,
        Err(msg) => {
            return Ok(UsernameCheck {
                username: normalized,
                valid: false,
                available: false,
                reason: Some(msg),
            });
        }
    };
    let (uid, token) = ensure_session(pool).await?;
    match fs_get(&token, &format!("usernames/{valid_name}")).await? {
        None => Ok(UsernameCheck {
            username: valid_name,
            valid: true,
            available: true,
            reason: None,
        }),
        Some(f) if get_str(&f, "uid") == uid => Ok(UsernameCheck {
            username: valid_name,
            valid: true,
            available: true,
            reason: None,
        }),
        Some(_) => Ok(UsernameCheck {
            username: valid_name,
            valid: true,
            available: false,
            reason: Some("That username is already taken.".into()),
        }),
    }
}

pub async fn claim_username(pool: &Pool, data_dir: &Path, raw: &str) -> Result<SocialUser, String> {
    let new_name = validate_username(raw)?;
    let (uid, token) = ensure_session(pool).await?;
    let me = fs_get(&token, &format!("users/{uid}"))
        .await?
        .ok_or("Profile not initialized yet.")?;
    if get_bool(&me, "usernameLocked") {
        return Err("Your username is already locked and cannot be changed again.".into());
    }
    let old_name = get_str(&me, "username");
    let prof = database::get_profile(pool).await.map_err(|e| e.to_string())?;
    let avatar = current_avatar_card(pool, data_dir).await;
    let ts = database::now();

    let mut writes = Vec::new();
    if new_name != old_name {
        writes.push(json!({
            "update": {
                "name": doc_name(&format!("usernames/{new_name}")),
                "fields": { "uid": fs_str(&uid) }
            },
            "currentDocument": { "exists": false }
        }));
        if !old_name.is_empty() {
            writes.push(json!({ "delete": doc_name(&format!("usernames/{old_name}")) }));
        }
    }
    writes.push(json!({
        "update": {
            "name": doc_name(&format!("users/{uid}")),
            "fields": {
                "username": fs_str(&new_name),
                "usernameLocked": fs_bool(true),
                "displayName": fs_str(&prof.display_name),
                "avatar": fs_opt_str(avatar.as_deref()),
                "accentColor": fs_str(&prof.accent_color),
                "updatedAt": fs_int(ts),
            }
        }
    }));
    fs_commit(&token, writes).await?;

    Ok(SocialUser {
        uid,
        username: new_name,
        username_locked: true,
        display_name: prof.display_name,
        avatar,
        accent_color: prof.accent_color,
        relation: "self".into(),
    })
}

pub async fn sync_showcase(
    pool: &Pool,
    data_dir: &Path,
    now_playing: Option<String>,
    favorite_games: Vec<ShowcaseGame>,
    top_games: Vec<ShowcaseGame>,
    total_playtime_secs: i64,
    games_count: i64,
    installed_count: i64,
    favorites_count: i64,
) -> Result<(), String> {
    let (uid, token) = ensure_session(pool).await?;
    let prof = database::get_profile(pool).await.map_err(|e| e.to_string())?;
    let banner = current_banner_showcase(pool, data_dir).await;
    let ts = database::now();

    let mut fields = Map::new();
    fields.insert("bio".into(), fs_str(&prof.bio));
    fields.insert("banner".into(), fs_opt_str(banner.as_deref()));
    fields.insert("accentColor".into(), fs_str(&prof.accent_color));
    fields.insert("nowPlaying".into(), fs_opt_str(now_playing.as_deref()));
    fields.insert("totalPlaytimeSecs".into(), fs_int(total_playtime_secs.max(0)));
    fields.insert("gamesCount".into(), fs_int(games_count.max(0)));
    fields.insert("installedCount".into(), fs_int(installed_count.max(0)));
    fields.insert("favoritesCount".into(), fs_int(favorites_count.max(0)));
    fields.insert("favoriteGames".into(), encode_games(&favorite_games));
    fields.insert("topGames".into(), encode_games(&top_games));
    fields.insert("updatedAt".into(), fs_int(ts));

    let write = json!({
        "update": {
            "name": doc_name(&format!("users/{uid}/showcase/profile")),
            "fields": fields
        }
    });
    fs_commit(&token, vec![write]).await
}

pub async fn search_user(pool: &Pool, raw: &str) -> Result<Option<SocialUser>, String> {
    let uname = validate_username(raw)?;
    let (me_uid, token) = ensure_session(pool).await?;
    let Some(map) = fs_get(&token, &format!("usernames/{uname}")).await? else {
        return Ok(None);
    };
    let target_uid = get_str(&map, "uid");
    if target_uid.is_empty() {
        return Ok(None);
    }
    let Some(user_fields) = fs_get(&token, &format!("users/{target_uid}")).await? else {
        return Ok(None);
    };
    let relation = if target_uid == me_uid {
        "self"
    } else if fs_get(&token, &format!("users/{me_uid}/friends/{target_uid}")).await?.is_some() {
        "friend"
    } else if let Some(req) = fs_get(&token, &format!("friendRequests/{}", req_doc_id(&me_uid, &target_uid))).await? {
        if get_str(&req, "status") == "accepted" {
            "friend"
        } else if get_str(&req, "fromUid") == me_uid {
            "outgoing"
        } else {
            "incoming"
        }
    } else {
        "none"
    };
    Ok(Some(user_from_fields(&target_uid, &user_fields, relation)))
}

pub async fn send_request(pool: &Pool, target_uid: &str) -> Result<(), String> {
    let (me_uid, token) = ensure_session(pool).await?;
    let target = target_uid.trim();
    if target.is_empty() || target == me_uid {
        return Err("Invalid friend user.".into());
    }
    let rid = req_doc_id(&me_uid, target);
    let write = json!({
        "update": {
            "name": doc_name(&format!("friendRequests/{rid}")),
            "fields": {
                "fromUid": fs_str(&me_uid),
                "toUid": fs_str(target),
                "status": fs_str("pending"),
                "createdAt": fs_int(database::now()),
            }
        },
        "currentDocument": { "exists": false }
    });
    fs_commit(&token, vec![write]).await
}

pub async fn respond_request(pool: &Pool, from_uid: &str, accept: bool) -> Result<(), String> {
    let (me_uid, token) = ensure_session(pool).await?;
    let from = from_uid.trim();
    let rid = req_doc_id(&me_uid, from);
    if !accept {
        return fs_commit(&token, vec![json!({ "delete": doc_name(&format!("friendRequests/{rid}")) })]).await;
    }
    let ts = database::now();
    // Single atomic commit: satisfies getAfter() rule on both friend subcollections.
    let writes = vec![
        json!({
            "update": {
                "name": doc_name(&format!("friendRequests/{rid}")),
                "fields": {
                    "fromUid": fs_str(from),
                    "toUid": fs_str(&me_uid),
                    "status": fs_str("accepted"),
                    "createdAt": fs_int(ts),
                }
            }
        }),
        json!({
            "update": {
                "name": doc_name(&format!("users/{me_uid}/friends/{from}")),
                "fields": { "addedAt": fs_int(ts) }
            }
        }),
        json!({
            "update": {
                "name": doc_name(&format!("users/{from}/friends/{me_uid}")),
                "fields": { "addedAt": fs_int(ts) }
            }
        }),
    ];
    fs_commit(&token, writes).await
}

pub async fn remove_friend(pool: &Pool, friend_uid: &str) -> Result<(), String> {
    let (me_uid, token) = ensure_session(pool).await?;
    let f = friend_uid.trim();
    let rid = req_doc_id(&me_uid, f);
    let writes = vec![
        json!({ "delete": doc_name(&format!("users/{me_uid}/friends/{f}")) }),
        json!({ "delete": doc_name(&format!("users/{f}/friends/{me_uid}")) }),
        json!({ "delete": doc_name(&format!("friendRequests/{rid}")) }),
    ];
    fs_commit(&token, writes).await
}

pub async fn overview(pool: &Pool, data_dir: &Path) -> Result<SocialOverview, String> {
    let me = init_me(pool, data_dir).await?;
    let (me_uid, token) = ensure_session(pool).await?;

    let friend_docs = fs_list(&token, &format!("users/{me_uid}/friends")).await?;
    let mut friends = Vec::new();
    for (fuid, _) in friend_docs {
        let Some(uf) = fs_get(&token, &format!("users/{fuid}")).await? else {
            continue;
        };
        let sc = fs_get(&token, &format!("users/{fuid}/showcase/profile")).await?;
        let (now_playing, total_playtime_secs, updated_at) = match sc {
            Some(s) => (
                get_opt_str(&s, "nowPlaying"),
                get_int(&s, "totalPlaytimeSecs"),
                get_int(&s, "updatedAt"),
            ),
            None => (None, 0, get_int(&uf, "updatedAt")),
        };
        friends.push(FriendSummary {
            uid: fuid,
            username: get_str(&uf, "username"),
            display_name: get_str(&uf, "displayName"),
            avatar: get_opt_str(&uf, "avatar"),
            accent_color: {
                let c = get_str(&uf, "accentColor");
                if c.is_empty() { "#0a84ff".into() } else { c }
            },
            now_playing,
            total_playtime_secs,
            updated_at,
        });
    }

    let in_docs = fs_query_requests(&token, "toUid", &me_uid).await?;
    let mut incoming = Vec::new();
    for r in in_docs {
        if get_str(&r, "status") != "pending" {
            continue;
        }
        let from_uid = get_str(&r, "fromUid");
        if let Some(uf) = fs_get(&token, &format!("users/{from_uid}")).await? {
            incoming.push(user_from_fields(&from_uid, &uf, "incoming"));
        }
    }

    let out_docs = fs_query_requests(&token, "fromUid", &me_uid).await?;
    let mut outgoing = Vec::new();
    for r in out_docs {
        if get_str(&r, "status") != "pending" {
            continue;
        }
        let to_uid = get_str(&r, "toUid");
        if let Some(uf) = fs_get(&token, &format!("users/{to_uid}")).await? {
            outgoing.push(user_from_fields(&to_uid, &uf, "outgoing"));
        }
    }

    Ok(SocialOverview { me, friends, incoming, outgoing })
}

pub async fn friend_profile(pool: &Pool, friend_uid: &str) -> Result<FriendProfile, String> {
    let (_me_uid, token) = ensure_session(pool).await?;
    let fuid = friend_uid.trim();
    let uf = fs_get(&token, &format!("users/{fuid}"))
        .await?
        .ok_or("Friend profile not found.")?;
    let sc = fs_get(&token, &format!("users/{fuid}/showcase/profile"))
        .await?
        .ok_or("You can only view full profiles of accepted friends.")?;

    Ok(FriendProfile {
        uid: fuid.to_string(),
        username: get_str(&uf, "username"),
        display_name: get_str(&uf, "displayName"),
        avatar: get_opt_str(&uf, "avatar"),
        banner: get_opt_str(&sc, "banner"),
        accent_color: {
            let c = get_str(&uf, "accentColor");
            if c.is_empty() { "#0a84ff".into() } else { c }
        },
        bio: get_str(&sc, "bio"),
        now_playing: get_opt_str(&sc, "nowPlaying"),
        total_playtime_secs: get_int(&sc, "totalPlaytimeSecs"),
        games_count: get_int(&sc, "gamesCount"),
        installed_count: get_int(&sc, "installedCount"),
        favorites_count: get_int(&sc, "favoritesCount"),
        favorite_games: get_games(&sc, "favoriteGames"),
        top_games: get_games(&sc, "topGames"),
        updated_at: get_int(&sc, "updatedAt"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_normalizes_usernames() {
        assert_eq!(validate_username("@Anurag_99").unwrap(), "anurag_99");
        assert!(validate_username("ab").is_err());
        assert!(validate_username("bad name").is_err());
        assert!(validate_username("user-name").is_err());
    }

    #[test]
    fn generic_username_is_valid_and_deterministic() {
        let g = generic_username("abc123uid");
        assert!(validate_username(&g).is_ok());
        assert_eq!(g, generic_username("abc123uid"));
        assert_ne!(g, generic_username("xyz999uid"));
    }

    #[test]
    fn req_doc_id_is_symmetric() {
        assert_eq!(req_doc_id("u_b", "u_a"), "u_a_u_b");
        assert_eq!(req_doc_id("u_a", "u_b"), "u_a_u_b");
    }
}
