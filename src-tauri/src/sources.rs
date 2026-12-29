//! Generic user-configured HTTPS JSON download feeds ("Sources").
//!
//! Security & scope:
//! - Cinder ships with ZERO preloaded, bundled, or suggested sources.
//! - Accepts only user-supplied `https://` JSON feed URLs (capped at 5 MB, 10s timeout).
//! - Validates every entry URI with `downloads::validate_uri` (`magnet:?` or `http(s)://`).
//! - Caches parsed entries locally under `data_dir/sources/<id>.json` for fast offline search.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use crate::database::{self, Pool};
use crate::downloads;

const SETTING_SOURCES: &str = "download_sources_v1";
const MAX_FEED_BYTES: usize = 50 * 1024 * 1024;
const MAX_ENTRIES: usize = 50_000;

fn entry_cache() -> &'static Mutex<HashMap<String, Vec<SourceEntry>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Vec<SourceEntry>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSource {
    pub id: String,
    pub name: String,
    pub url: String,
    pub enabled: bool,
    pub item_count: usize,
    pub last_synced: i64,
    pub last_error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SourceEntry {
    pub source_id: String,
    pub source_name: String,
    pub title: String,
    pub uris: Vec<String>,
    #[serde(default)]
    pub file_size: Option<String>,
    #[serde(default)]
    pub upload_date: Option<String>,
}

#[derive(Deserialize, Debug)]
struct RawFeed {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    downloads: Vec<RawEntry>,
}

#[derive(Deserialize, Debug)]
struct RawEntry {
    title: String,
    #[serde(default)]
    uris: Vec<String>,
    #[serde(default, alias = "file_size", alias = "fileSize")]
    file_size: Option<String>,
    #[serde(default, alias = "upload_date", alias = "uploadDate")]
    upload_date: Option<String>,
}

pub fn validate_source_url(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("Enter a feed URL first.".into());
    }
    let parsed = reqwest::Url::parse(s).map_err(|_| "Enter a valid HTTPS URL.".to_string())?;
    let host = parsed.host_str().unwrap_or("");
    if host.is_empty() {
        return Err("That URL is missing a host.".into());
    }
    if parsed.scheme() != "https" {
        return Err("Only HTTPS feed URLs are allowed.".into());
    }
    Ok(parsed.to_string())
}

fn sources_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("sources")
}

fn cache_file(data_dir: &Path, id: &str) -> PathBuf {
    sources_dir(data_dir).join(format!("{id}.json"))
}

fn parse_feed(source_id: &str, url: &str, bytes: &[u8]) -> Result<(String, Vec<SourceEntry>), String> {
    let raw: RawFeed =
        serde_json::from_slice(bytes).map_err(|_| "Feed is not valid JSON matching the expected format.".to_string())?;
    let fallback_name = reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(String::from))
        .unwrap_or_else(|| "Custom Source".into());
    let name = raw
        .name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_name);

    let mut entries = Vec::new();
    for item in raw.downloads.into_iter().take(MAX_ENTRIES) {
        let title = item.title.trim().to_string();
        if title.is_empty() {
            continue;
        }
        let valid_uris: Vec<String> = item
            .uris
            .into_iter()
            .filter_map(|u| downloads::validate_uri(&u).ok())
            .collect();
        if valid_uris.is_empty() {
            continue;
        }
        entries.push(SourceEntry {
            source_id: source_id.to_string(),
            source_name: name.clone(),
            title,
            uris: valid_uris,
            file_size: item.file_size.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            upload_date: item.upload_date.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        });
    }
    Ok((name, entries))
}

async fn load_sources(pool: &Pool) -> Vec<DownloadSource> {
    let raw = database::get_setting(pool, SETTING_SOURCES)
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    if raw.trim().is_empty() {
        return Vec::new();
    }
    serde_json::from_str(&raw).unwrap_or_default()
}

async fn save_sources(pool: &Pool, list: &[DownloadSource]) -> Result<(), String> {
    let json = serde_json::to_string(list).map_err(|e| e.to_string())?;
    database::set_setting(pool, SETTING_SOURCES, &json)
        .await
        .map_err(|e| e.to_string())
}

async fn fetch_feed_bytes(url: &str) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| "Could not reach that source URL.".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Source returned HTTP {}.", resp.status().as_u16()));
    }
    if let Some(len) = resp.content_length() {
        if len as usize > MAX_FEED_BYTES {
            return Err("Feed file is too large (max 50 MB).".into());
        }
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|_| "Could not read response body.".to_string())?;
    if bytes.len() > MAX_FEED_BYTES {
        return Err("Feed file is too large (max 50 MB).".into());
    }
    Ok(bytes.to_vec())
}

fn write_cache(data_dir: &Path, id: &str, entries: &[SourceEntry]) -> Result<(), String> {
    let dir = sources_dir(data_dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = cache_file(data_dir, id);
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec(entries).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    let mut g = entry_cache().lock().unwrap_or_else(|e| e.into_inner());
    g.insert(id.to_string(), entries.to_vec());
    Ok(())
}

fn read_cache(data_dir: &Path, id: &str) -> Vec<SourceEntry> {
    {
        let g = entry_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = g.get(id) {
            return cached.clone();
        }
    }
    let Ok(bytes) = std::fs::read(cache_file(data_dir, id)) else {
        return Vec::new();
    };
    let parsed: Vec<SourceEntry> = serde_json::from_slice(&bytes).unwrap_or_default();
    let mut g = entry_cache().lock().unwrap_or_else(|e| e.into_inner());
    g.insert(id.to_string(), parsed.clone());
    parsed
}

pub async fn list(pool: &Pool) -> Vec<DownloadSource> {
    load_sources(pool).await
}

pub async fn add(pool: &Pool, data_dir: &Path, raw_url: &str) -> Result<DownloadSource, String> {
    let url = validate_source_url(raw_url)?;
    let mut sources = load_sources(pool).await;
    if sources.iter().any(|s| s.url.eq_ignore_ascii_case(&url)) {
        return Err("That source URL is already added.".into());
    }

    let id = uuid::Uuid::new_v4().simple().to_string();
    let bytes = fetch_feed_bytes(&url).await?;
    let (name, entries) = parse_feed(&id, &url, &bytes)?;
    write_cache(data_dir, &id, &entries)?;

    let src = DownloadSource {
        id,
        name,
        url,
        enabled: true,
        item_count: entries.len(),
        last_synced: database::now(),
        last_error: None,
    };
    sources.push(src.clone());
    save_sources(pool, &sources).await?;
    Ok(src)
}

pub async fn refresh(pool: &Pool, data_dir: &Path, id: &str) -> Result<DownloadSource, String> {
    let mut sources = load_sources(pool).await;
    let Some(pos) = sources.iter().position(|s| s.id == id) else {
        return Err("Source not found.".into());
    };
    let url = sources[pos].url.clone();
    match fetch_feed_bytes(&url).await.and_then(|b| parse_feed(id, &url, &b)) {
        Ok((name, entries)) => {
            write_cache(data_dir, id, &entries)?;
            sources[pos].name = name;
            sources[pos].item_count = entries.len();
            sources[pos].last_synced = database::now();
            sources[pos].last_error = None;
            let updated = sources[pos].clone();
            save_sources(pool, &sources).await?;
            Ok(updated)
        }
        Err(msg) => {
            sources[pos].last_error = Some(msg.clone());
            save_sources(pool, &sources).await?;
            Err(msg)
        }
    }
}

pub async fn toggle(pool: &Pool, id: &str, enabled: bool) -> Result<Vec<DownloadSource>, String> {
    let mut sources = load_sources(pool).await;
    if let Some(s) = sources.iter_mut().find(|s| s.id == id) {
        s.enabled = enabled;
        save_sources(pool, &sources).await?;
    }
    Ok(sources)
}

pub async fn remove(pool: &Pool, data_dir: &Path, id: &str) -> Result<Vec<DownloadSource>, String> {
    let mut sources = load_sources(pool).await;
    sources.retain(|s| s.id != id);
    let _ = std::fs::remove_file(cache_file(data_dir, id));
    {
        let mut g = entry_cache().lock().unwrap_or_else(|e| e.into_inner());
        g.remove(id);
    }
    save_sources(pool, &sources).await?;
    Ok(sources)
}

fn normalize_tokens(raw: &str) -> Vec<String> {
    let lower = raw
        .to_ascii_lowercase()
        .replace('\u{00ae}', " ")
        .replace('\u{2122}', " ")
        .replace('\u{00a9}', " ");
    let mut cleaned = String::with_capacity(lower.len());
    for c in lower.chars() {
        if c.is_ascii_alphanumeric() {
            cleaned.push(c);
        } else {
            cleaned.push(' ');
        }
    }
    let mut out = Vec::new();
    for tok in cleaned.split_whitespace() {
        match tok {
            "the" | "a" | "an" | "of" => continue,
            "gta" => {
                out.push("grand".into());
                out.push("theft".into());
                out.push("auto".into());
            }
            "cod" => {
                out.push("call".into());
                out.push("duty".into());
            }
            "rdr" => {
                out.push("red".into());
                out.push("dead".into());
                out.push("redemption".into());
            }
            "mw" => {
                out.push("modern".into());
                out.push("warfare".into());
            }
            "bo" => {
                out.push("black".into());
                out.push("ops".into());
            }
            "nfs" => {
                out.push("need".into());
                out.push("for".into());
                out.push("speed".into());
            }
            "fh" => {
                out.push("forza".into());
                out.push("horizon".into());
            }
            "re" => {
                out.push("resident".into());
                out.push("evil".into());
            }
            "mk" => {
                out.push("mortal".into());
                out.push("kombat".into());
            }
            "i" => out.push("1".into()),
            "ii" => out.push("2".into()),
            "iii" => out.push("3".into()),
            "iv" => out.push("4".into()),
            "v" => out.push("5".into()),
            "vi" => out.push("6".into()),
            "vii" => out.push("7".into()),
            "viii" => out.push("8".into()),
            "ix" => out.push("9".into()),
            "x" => out.push("10".into()),
            // Split compact tokens like "mw4", "bo6", "re4", "mk11", "fh5".
            other => {
                if let Some(split) = split_abbrev_num(other) {
                    out.extend(split);
                } else {
                    out.push(other.to_string());
                }
            }
        }
    }
    out
}

fn split_abbrev_num(tok: &str) -> Option<Vec<String>> {
    let idx = tok.find(|c: char| c.is_ascii_digit())?;
    if idx == 0 || !tok[idx..].bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (prefix, num) = (&tok[..idx], &tok[idx..]);
    let mut v = match prefix {
        "mw" => vec!["modern".into(), "warfare".into()],
        "bo" => vec!["black".into(), "ops".into()],
        "re" => vec!["resident".into(), "evil".into()],
        "mk" => vec!["mortal".into(), "kombat".into()],
        "fh" => vec!["forza".into(), "horizon".into()],
        "gta" => vec!["grand".into(), "theft".into(), "auto".into()],
        "rdr" => vec!["red".into(), "dead".into(), "redemption".into()],
        "ac" => vec!["assassin".into(), "creed".into()],
        _ => return None,
    };
    v.push(num.to_string());
    Some(v)
}

/// Returns a lower-is-better match score (0 = exact), or `None` if not a match.
fn match_score(query: &str, entry_title: &str) -> Option<usize> {
    let q_low = query.trim().to_ascii_lowercase();
    let e_low = entry_title.trim().to_ascii_lowercase();
    if q_low.is_empty() {
        return Some(0);
    }
    if e_low == q_low {
        return Some(0);
    }
    let q_toks = normalize_tokens(&q_low);
    if q_toks.is_empty() {
        return e_low.contains(&q_low).then_some(10);
    }
    let e_toks = normalize_tokens(&e_low);
    if e_toks == q_toks {
        return Some(1);
    }
    // Every query token must match a whole token in the entry title (prevents "5" matching "50" or "gta 5" matching "gta 6").
    let all_present = q_toks.iter().all(|qt| e_toks.iter().any(|et| et == qt));
    if all_present {
        let extra = e_toks.len().saturating_sub(q_toks.len());
        return Some(2 + extra);
    }
    None
}

pub async fn search(pool: &Pool, data_dir: &Path, query: &str) -> Vec<SourceEntry> {
    let sources = load_sources(pool).await;
    let mut ranked: Vec<(usize, SourceEntry)> = Vec::new();
    for s in sources {
        if !s.enabled {
            continue;
        }
        for e in read_cache(data_dir, &s.id) {
            if let Some(score) = match_score(query, &e.title) {
                ranked.push((score, e));
            }
        }
    }
    ranked.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.title.len().cmp(&b.1.title.len())));
    ranked.into_iter().take(40).map(|(_, e)| e).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_source_url_https_only() {
        assert!(validate_source_url("https://example.com/feed.json").is_ok());
        assert!(validate_source_url("http://example.com/feed.json").is_err());
        assert!(validate_source_url("file:///C:/feed.json").is_err());
        assert!(validate_source_url("   ").is_err());
    }

    #[test]
    fn parses_generic_feed_and_filters_invalid_uris() {
        let raw = br#"{
            "name": "Demo Feed",
            "downloads": [
                { "title": "Valid HTTP", "uris": ["https://example.com/a.zip", "javascript:bad"], "fileSize": "120 MB" },
                { "title": "Valid Magnet", "uris": ["magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"], "file_size": "2 GB" },
                { "title": "No Valid Uri", "uris": ["ftp://bad.example/file"] }
            ]
        }"#;
        let (name, entries) = parse_feed("id1", "https://example.com/feed.json", raw).unwrap();
        assert_eq!(name, "Demo Feed");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].uris.len(), 1);
        assert_eq!(entries[0].file_size.as_deref(), Some("120 MB"));
        assert_eq!(entries[1].file_size.as_deref(), Some("2 GB"));
    }

    #[test]
    fn smart_matching_handles_abbreviations_and_punctuation() {
        assert!(match_score("Grand Theft Auto V", "GTA V [v1.68]").is_some());
        assert!(match_score("Call of Duty: Modern Warfare 4", "Call of Duty - MW4").is_some());
        assert!(match_score("The Witcher 3: Wild Hunt", "The.Witcher.3.Wild.Hunt").is_some());
        assert!(match_score("Grand Theft Auto V", "Grand Theft Auto VI").is_none());
        assert!(match_score("Resident Evil 4", "RE4 Remake").is_some());
    }
}
