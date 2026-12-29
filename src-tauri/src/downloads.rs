//! General-purpose download manager (HTTP/HTTPS, `.torrent` files, and `magnet:` links)
//! powered by the bundled unmodified `aria2c` CLI sidecar (https://github.com/aria2/aria2,
//! GPL-2.0-or-later) over loopback JSON-RPC (`127.0.0.1`).
//!
//! Security model:
//! - Starts lazily only when Downloads is used; stopped cleanly when Cinder exits.
//! - Binds strictly to `127.0.0.1` on an ephemeral port with a random 32-byte per-session
//!   RPC secret (never exposed to the frontend, never logged).
//! - Only accepts user-supplied `magnet:?` links, `http(s)://` URLs, or local `.torrent` files.
//! - No piracy sources, repack feeds, or third-party indexers are included.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::database::{self, Pool};

const SETTING_DIR: &str = "downloads_dir";
const SETTING_SEED: &str = "downloads_seed_after_done";
const STATUS_KEYS: &[&str] = &[
    "gid",
    "status",
    "totalLength",
    "completedLength",
    "downloadSpeed",
    "uploadSpeed",
    "connections",
    "numSeeders",
    "dir",
    "files",
    "bittorrent",
    "followedBy",
    "errorCode",
    "errorMessage",
];

struct Daemon {
    port: u16,
    secret: String,
    child: Child,
}

fn daemon_slot() -> &'static Mutex<Option<Daemon>> {
    static SLOT: OnceLock<Mutex<Option<Daemon>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn plain(tool: &Path) -> Command {
    let mut cmd = Command::new(tool);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

fn random_secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|e| format!("Could not generate RPC token: {e}"))?;
    let mut out = String::with_capacity(64);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    Ok(out)
}

fn pick_free_port() -> Result<u16, String> {
    let l = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Could not bind local download port: {e}"))?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())
}

/// Returns `"aria2 version 1.37.0"` if `tool` is really aria2c.
pub fn version(tool: &Path) -> Option<String> {
    let out = plain(tool).arg("--version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let first = String::from_utf8_lossy(&out.stdout)
        .lines()
        .next()?
        .trim()
        .to_string();
    if first.to_lowercase().contains("aria2") {
        Some(first)
    } else {
        None
    }
}

/// Finds `aria2c`:
/// 1. Bundled sidecar next to Cinder's executable (`aria2c.exe`)
/// 2. Dev workspace binary (`src-tauri/binaries/aria2c-x86_64-pc-windows-msvc.exe`)
/// 3. System PATH (`aria2c`)
pub fn locate() -> Option<(PathBuf, String)> {
    let sidecar_name = if cfg!(windows) { "aria2c.exe" } else { "aria2c" };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join(sidecar_name);
            if candidate.is_file() {
                if let Some(v) = version(&candidate) {
                    return Some((candidate, v));
                }
            }
        }
    }
    let dev_name = if cfg!(windows) {
        "aria2c-x86_64-pc-windows-msvc.exe"
    } else {
        "aria2c"
    };
    let dev = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(dev_name);
    if dev.is_file() {
        if let Some(v) = version(&dev) {
            return Some((dev, v));
        }
    }
    version(Path::new("aria2c")).map(|v| (PathBuf::from("aria2c"), v))
}

pub fn default_downloads_dir() -> PathBuf {
    #[cfg(windows)]
    if let Ok(home) = std::env::var("USERPROFILE") {
        return PathBuf::from(home).join("Downloads").join("Cinder");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join("Downloads").join("Cinder");
    }
    PathBuf::from("Downloads").join("Cinder")
}

pub async fn current_downloads_dir(pool: &Pool) -> PathBuf {
    database::get_setting(pool, SETTING_DIR)
        .await
        .ok()
        .flatten()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(default_downloads_dir)
}

pub async fn set_downloads_dir(pool: &Pool, dir: &str) -> Result<String, String> {
    let trimmed = dir.trim();
    if trimmed.is_empty() {
        return Err("Download folder cannot be empty.".into());
    }
    std::fs::create_dir_all(trimmed).map_err(|e| format!("Could not create download folder: {e}"))?;
    database::set_setting(pool, SETTING_DIR, trimmed)
        .await
        .map_err(|e| e.to_string())?;
    let _ = rpc_call("aria2.changeGlobalOption", json!([{ "dir": trimmed }])).await;
    Ok(trimmed.to_string())
}

pub async fn seed_after_done(pool: &Pool) -> bool {
    database::get_setting(pool, SETTING_SEED)
        .await
        .ok()
        .flatten()
        .map(|s| s == "1" || s.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

pub async fn set_seed_after_done(pool: &Pool, enabled: bool) -> Result<bool, String> {
    database::set_setting(pool, SETTING_SEED, if enabled { "1" } else { "0" })
        .await
        .map_err(|e| e.to_string())?;
    let seed_time = if enabled { "60" } else { "0" };
    let _ = rpc_call("aria2.changeGlobalOption", json!([{ "seed-time": seed_time }])).await;
    Ok(enabled)
}

/// Validates user-entered download URIs (`magnet:?` or `http(s)://`).
pub fn validate_uri(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("Paste a magnet link or HTTP/HTTPS URL first.".into());
    }
    if s.len() > 8192 {
        return Err("Link is too long.".into());
    }
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("magnet:?") {
        if lower.contains("xt=urn:btih:") || lower.contains("xt=urn:btmh:") {
            return Ok(s.to_string());
        }
        return Err("Magnet link is missing a valid BitTorrent hash (xt=urn:btih:…).".into());
    }
    if lower.starts_with("http://") || lower.starts_with("https://") {
        let parsed = reqwest::Url::parse(s).map_err(|_| "That URL is not valid.".to_string())?;
        if parsed.host_str().is_none() {
            return Err("That URL is missing a host.".into());
        }
        return Ok(parsed.to_string());
    }
    Err("Only magnet: links and http:// or https:// URLs are supported.".into())
}

// ---------- Public DTOs ----------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DownloadsStatus {
    pub engine_found: bool,
    pub engine_version: Option<String>,
    pub running: bool,
    pub download_dir: String,
    pub seed_after_done: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItem {
    pub gid: String,
    pub name: String,
    pub status: String, // active | waiting | paused | error | complete | removed
    pub total_bytes: u64,
    pub completed_bytes: u64,
    pub download_speed: u64,
    pub upload_speed: u64,
    pub connections: u64,
    pub seeders: u64,
    pub progress_pct: f64,
    pub eta_secs: Option<u64>,
    pub error_message: Option<String>,
    pub save_dir: String,
    pub target_path: Option<String>,
    pub is_torrent: bool,
}

fn parse_u64(v: &Value, k: &str) -> u64 {
    match v.get(k) {
        Some(Value::String(s)) => s.parse::<u64>().unwrap_or(0),
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
        _ => 0,
    }
}

fn is_metadata_stub(v: &Value) -> bool {
    let has_meta_path = v
        .get("files")
        .and_then(|f| f.as_array())
        .and_then(|arr| arr.first())
        .and_then(|f| f.get("path"))
        .and_then(|p| p.as_str())
        .map(|p| p.contains("[METADATA]"))
        .unwrap_or(false);
    let has_followup = v
        .get("followedBy")
        .and_then(|f| f.as_array())
        .map(|arr| !arr.is_empty())
        .unwrap_or(false);
    has_meta_path || has_followup
}

fn should_hide_metadata(v: &Value) -> bool {
    if !is_metadata_stub(v) {
        return false;
    }
    let status = v.get("status").and_then(|x| x.as_str()).unwrap_or("");
    let has_followup = v
        .get("followedBy")
        .and_then(|f| f.as_array())
        .map(|arr| !arr.is_empty())
        .unwrap_or(false);
    has_followup || matches!(status, "complete" | "removed" | "error")
}

fn parse_item(v: &Value) -> Option<DownloadItem> {
    let gid = v.get("gid")?.as_str()?.to_string();
    let status = v
        .get("status")
        .and_then(|x| x.as_str())
        .unwrap_or("waiting")
        .to_string();
    let total_bytes = parse_u64(v, "totalLength");
    let completed_bytes = parse_u64(v, "completedLength");
    let download_speed = parse_u64(v, "downloadSpeed");
    let upload_speed = parse_u64(v, "uploadSpeed");
    let connections = parse_u64(v, "connections");
    let seeders = parse_u64(v, "numSeeders");
    let save_dir = v
        .get("dir")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let is_torrent = v.get("bittorrent").is_some();

    let first_file_path = v
        .get("files")
        .and_then(|f| f.as_array())
        .and_then(|arr| arr.first())
        .and_then(|f| f.get("path"))
        .and_then(|p| p.as_str())
        .filter(|p| !p.is_empty())
        .map(String::from);

    let bt_name = v
        .get("bittorrent")
        .and_then(|bt| bt.get("info"))
        .and_then(|info| info.get("name"))
        .and_then(|n| n.as_str())
        .filter(|n| !n.is_empty())
        .map(String::from);

    let name = if let Some(n) = bt_name {
        n
    } else if let Some(ref p) = first_file_path {
        let base = Path::new(p)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(p);
        if base.starts_with("[METADATA]") {
            "Fetching torrent metadata…".into()
        } else {
            base.to_string()
        }
    } else if is_torrent {
        "Fetching torrent metadata…".into()
    } else {
        "Queued download".into()
    };

    let target_path = if let Some(ref p) = first_file_path {
        if !p.contains("[METADATA]") {
            Some(p.clone())
        } else {
            None
        }
    } else {
        None
    };

    let progress_pct = if total_bytes > 0 {
        ((completed_bytes as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let eta_secs = if status == "active" && download_speed > 0 && total_bytes > completed_bytes {
        Some((total_bytes - completed_bytes) / download_speed)
    } else {
        None
    };
    let error_message = v
        .get("errorMessage")
        .and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    Some(DownloadItem {
        gid,
        name,
        status,
        total_bytes,
        completed_bytes,
        download_speed,
        upload_speed,
        connections,
        seeders,
        progress_pct,
        eta_secs,
        error_message,
        save_dir,
        target_path,
        is_torrent,
    })
}

// ---------- Daemon lifecycle & JSON-RPC ----------

fn is_running() -> bool {
    let mut g = daemon_slot().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(d) = g.as_mut() {
        match d.child.try_wait() {
            Ok(None) => return true,
            _ => {
                *g = None;
                return false;
            }
        }
    }
    false
}

fn current_endpoint() -> Option<(u16, String)> {
    let mut g = daemon_slot().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(d) = g.as_mut() {
        if matches!(d.child.try_wait(), Ok(None)) {
            return Some((d.port, d.secret.clone()));
        }
        *g = None;
    }
    None
}

async fn ensure_daemon(pool: &Pool, data_dir: &Path) -> Result<(u16, String), String> {
    if let Some(ep) = current_endpoint() {
        return Ok(ep);
    }
    let Some((exe, _)) = locate() else {
        return Err("Download engine (aria2c) was not found.".into());
    };
    let dl_dir = current_downloads_dir(pool).await;
    std::fs::create_dir_all(&dl_dir)
        .map_err(|e| format!("Could not create download folder: {e}"))?;

    let state_dir = data_dir.join("aria2");
    std::fs::create_dir_all(&state_dir)
        .map_err(|e| format!("Could not create download session folder: {e}"))?;
    let session_file = state_dir.join("aria2.session");
    if !session_file.exists() {
        let _ = std::fs::write(&session_file, "");
    }

    let seed_time = if seed_after_done(pool).await { "60" } else { "0" };
    let port = pick_free_port()?;
    let secret = random_secret()?;
    let dht_file = state_dir.join("dht.dat");
    let dht6_file = state_dir.join("dht6.dat");
    let open_trackers = [
        "udp://tracker.opentrackr.org:1337/announce",
        "udp://open.stealth.si:80/announce",
    ]
    .join(",");

    let child = plain(&exe)
        .arg("--no-conf")
        .arg("--enable-rpc=true")
        .arg("--rpc-listen-all=false")
        .arg(format!("--rpc-listen-port={port}"))
        .arg(format!("--rpc-secret={secret}"))
        .arg(format!("--dir={}", dl_dir.to_string_lossy()))
        .arg(format!("--input-file={}", session_file.to_string_lossy()))
        .arg(format!("--save-session={}", session_file.to_string_lossy()))
        .arg("--save-session-interval=15")
        .arg("--enable-dht=true")
        .arg("--enable-dht6=true")
        .arg(format!("--dht-file-path={}", dht_file.to_string_lossy()))
        .arg(format!("--dht-file-path6={}", dht6_file.to_string_lossy()))
        .arg("--dht-entry-point=router.bittorrent.com:6881")
        .arg("--dht-entry-point6=router.bittorrent.com:6881")
        .arg("--dht-listen-port=6881-6999")
        .arg("--dht-message-timeout=5")
        .arg("--enable-peer-exchange=true")
        .arg("--bt-enable-lpd=true")
        .arg("--bt-save-metadata=true")
        .arg("--bt-load-saved-metadata=true")
        .arg("--bt-max-peers=80")
        .arg("--bt-request-peer-speed-limit=10M")
        .arg("--bt-tracker-connect-timeout=5")
        .arg("--bt-tracker-timeout=10")
        .arg(format!("--bt-tracker={open_trackers}"))
        .arg("--bt-stop-timeout=0")
        .arg(format!("--seed-time={seed_time}"))
        .arg("--continue=true")
        .arg("--max-concurrent-downloads=4")
        .arg("--split=8")
        .arg("--max-connection-per-server=8")
        .arg("--file-allocation=none")
        .arg("--quiet=true")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not start aria2c: {e}"))?;

    {
        let mut g = daemon_slot().lock().unwrap_or_else(|e| e.into_inner());
        *g = Some(Daemon {
            port,
            secret: secret.clone(),
            child,
        });
    }

    // Wait briefly for loopback RPC to begin accepting connections.
    let deadline = Instant::now() + Duration::from_secs(4);
    while Instant::now() < deadline {
        if rpc_with(port, &secret, "aria2.getVersion", json!([])).await.is_ok() {
            return Ok((port, secret));
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
    shutdown();
    Err("Download engine started but did not respond in time.".into())
}

async fn rpc_with(port: u16, secret: &str, method: &str, mut params: Value) -> Result<Value, String> {
    let token = format!("token:{secret}");
    let full_params = match params.as_array_mut() {
        Some(arr) => {
            arr.insert(0, Value::String(token));
            Value::Array(arr.clone())
        }
        None => json!([token]),
    };
    let body = json!({
        "jsonrpc": "2.0",
        "id": "cinder",
        "method": method,
        "params": full_params,
    });
    let resp = http()?
        .post(format!("http://127.0.0.1:{port}/jsonrpc"))
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    if let Some(err) = v.get("error") {
        let msg = err
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or("Download engine error");
        return Err(msg.to_string());
    }
    Ok(v.get("result").cloned().unwrap_or(Value::Null))
}

async fn rpc_call(method: &str, params: Value) -> Result<Value, String> {
    let Some((port, secret)) = current_endpoint() else {
        return Err("Download engine is not running.".into());
    };
    rpc_with(port, &secret, method, params).await
}

fn persist_session_soon() {
    tauri::async_runtime::spawn(async {
        let _ = rpc_call("aria2.saveSession", json!([])).await;
    });
}

fn send_graceful_shutdown(port: u16, secret: &str) {
    use std::io::Write;
    use std::net::{SocketAddr, TcpStream};
    let body = json!({
        "jsonrpc": "2.0",
        "id": "shutdown",
        "method": "aria2.shutdown",
        "params": [format!("token:{secret}")],
    })
    .to_string();
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) {
        let _ = stream.set_write_timeout(Some(Duration::from_millis(300)));
        let req = format!(
            "POST /jsonrpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = stream.write_all(req.as_bytes());
    }
}

/// Stops the background `aria2c` process cleanly so `dht.dat` and `aria2.session` flush to disk.
pub fn shutdown() {
    let mut g = daemon_slot().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut d) = g.take() {
        send_graceful_shutdown(d.port, &d.secret);
        let deadline = Instant::now() + Duration::from_millis(1200);
        while Instant::now() < deadline {
            if matches!(d.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
        let _ = d.child.kill();
        let _ = d.child.wait();
    }
}

// ---------- Public operations ----------

pub async fn status(pool: &Pool) -> DownloadsStatus {
    let found = locate();
    let dl_dir = current_downloads_dir(pool).await;
    let seed = seed_after_done(pool).await;
    DownloadsStatus {
        engine_found: found.is_some(),
        engine_version: found.map(|(_, v)| v),
        running: is_running(),
        download_dir: dl_dir.to_string_lossy().to_string(),
        seed_after_done: seed,
    }
}

pub async fn list(pool: &Pool, data_dir: &Path) -> Result<Vec<DownloadItem>, String> {
    // Only spin up the daemon if it's already running or there's a saved session to resume.
    let session_has_items = std::fs::read_to_string(data_dir.join("aria2").join("aria2.session"))
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if !is_running() && !session_has_items {
        return Ok(Vec::new());
    }
    let (port, secret) = ensure_daemon(pool, data_dir).await?;
    let keys = json!(STATUS_KEYS);

    let active = rpc_with(port, &secret, "aria2.tellActive", json!([keys.clone()]))
        .await
        .unwrap_or(json!([]));
    let waiting = rpc_with(port, &secret, "aria2.tellWaiting", json!([0, 100, keys.clone()]))
        .await
        .unwrap_or(json!([]));
    let stopped = rpc_with(port, &secret, "aria2.tellStopped", json!([0, 100, keys]))
        .await
        .unwrap_or(json!([]));

    let mut out = Vec::new();
    let mut stale_gids = Vec::new();
    for group in [active, waiting, stopped] {
        if let Some(arr) = group.as_array() {
            for item in arr {
                if should_hide_metadata(item) {
                    if let Some(gid) = item.get("gid").and_then(|x| x.as_str()) {
                        stale_gids.push(gid.to_string());
                    }
                    continue;
                }
                if let Some(parsed) = parse_item(item) {
                    out.push(parsed);
                }
            }
        }
    }
    for gid in stale_gids {
        let _ = rpc_with(port, &secret, "aria2.removeDownloadResult", json!([gid])).await;
    }
    Ok(out)
}

pub async fn add_uri(pool: &Pool, data_dir: &Path, raw: &str) -> Result<String, String> {
    let uri = validate_uri(raw)?;
    let (port, secret) = ensure_daemon(pool, data_dir).await?;
    let dir = current_downloads_dir(pool).await;
    let res = rpc_with(
        port,
        &secret,
        "aria2.addUri",
        json!([[uri], { "dir": dir.to_string_lossy().to_string() }]),
    )
    .await?;
    persist_session_soon();
    Ok(res.as_str().unwrap_or("").to_string())
}

pub async fn add_torrent_file(pool: &Pool, data_dir: &Path, path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Could not read torrent file: {e}"))?;
    if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
        return Err("Invalid torrent file size.".into());
    }
    let encoded = B64.encode(bytes);
    let (port, secret) = ensure_daemon(pool, data_dir).await?;
    let dir = current_downloads_dir(pool).await;
    let res = rpc_with(
        port,
        &secret,
        "aria2.addTorrent",
        json!([encoded, [], { "dir": dir.to_string_lossy().to_string() }]),
    )
    .await?;
    persist_session_soon();
    Ok(res.as_str().unwrap_or("").to_string())
}

pub async fn pause(gid: &str) -> Result<(), String> {
    rpc_call("aria2.forcePause", json!([gid.trim()])).await?;
    persist_session_soon();
    Ok(())
}

pub async fn resume(gid: &str) -> Result<(), String> {
    rpc_call("aria2.unpause", json!([gid.trim()])).await?;
    persist_session_soon();
    Ok(())
}

pub async fn remove(gid: &str) -> Result<(), String> {
    let g = gid.trim();
    // Try active/waiting removal first, then clear stopped record.
    let _ = rpc_call("aria2.forceRemove", json!([g])).await;
    let _ = rpc_call("aria2.removeDownloadResult", json!([g])).await;
    persist_session_soon();
    Ok(())
}

pub async fn clear_completed() -> Result<(), String> {
    if !is_running() {
        return Ok(());
    }
    rpc_call("aria2.purgeDownloadResult", json!([])).await?;
    persist_session_soon();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_magnet_and_http_uris_only() {
        let m = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Demo";
        assert!(validate_uri(m).is_ok());
        assert!(validate_uri("https://example.com/file.zip").is_ok());
        assert!(validate_uri("http://example.com/patch.exe").is_ok());
        assert!(validate_uri("magnet:?dn=NoHash").is_err());
        assert!(validate_uri("file:///C:/Windows/System32").is_err());
        assert!(validate_uri("javascript:alert(1)").is_err());
        assert!(validate_uri("   ").is_err());
    }

    #[test]
    fn parses_torrent_and_direct_items_with_progress_and_eta() {
        let bt = json!({
            "gid": "abc123",
            "status": "active",
            "totalLength": "1000",
            "completedLength": "250",
            "downloadSpeed": "50",
            "uploadSpeed": "10",
            "connections": "12",
            "numSeeders": "5",
            "dir": "C:/Downloads/Cinder",
            "bittorrent": { "info": { "name": "OpenGame-1.0" } },
            "files": [{ "path": "C:/Downloads/Cinder/OpenGame-1.0/data.pak" }]
        });
        let item = parse_item(&bt).unwrap();
        assert_eq!(item.name, "OpenGame-1.0");
        assert!(item.is_torrent);
        assert_eq!(item.progress_pct, 25.0);
        assert_eq!(item.eta_secs, Some(15));
        assert_eq!(item.seeders, 5);

        let meta = json!({
            "gid": "m1",
            "status": "active",
            "totalLength": "0",
            "completedLength": "0",
            "downloadSpeed": "0",
            "uploadSpeed": "0",
            "connections": "2",
            "numSeeders": "0",
            "dir": "C:/Downloads/Cinder",
            "bittorrent": {},
            "files": [{ "path": "[METADATA]abcdef" }]
        });
        let m = parse_item(&meta).unwrap();
        assert_eq!(m.name, "Fetching torrent metadata…");
        assert!(m.target_path.is_none());
        assert!(m.eta_secs.is_none());
        assert!(!should_hide_metadata(&meta), "active metadata fetch should remain visible");

        let done_meta = json!({
            "gid": "m2",
            "status": "complete",
            "followedBy": ["real123"],
            "files": [{ "path": "[METADATA]abcdef" }]
        });
        assert!(should_hide_metadata(&done_meta), "completed metadata stub must be hidden and purged");
    }
}
