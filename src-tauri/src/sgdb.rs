//! SteamGridDB: community artwork (portrait covers, heroes, logos, icons).
//! Needs a free API key from steamgriddb.com (profile > Preferences > API).

use crate::steam::normalize;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

const BASE: &str = "https://www.steamgriddb.com/api/v2";

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SgdbGame {
    pub id: u64,
    pub name: String,
    pub verified: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SgdbAssets {
    pub game_id: u64,
    pub name: String,
    pub grid: Option<String>,
    pub hero: Option<String>,
    pub logo: Option<String>,
    pub icon: Option<String>,
}

async fn get(key: &str, segments: &[&str], query: &[(&str, &str)]) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = if key.trim().is_empty() {
        let path = segments.join("/");
        let mut q: Vec<(&str, &str)> = Vec::with_capacity(query.len() + 1);
        q.push(("path", path.as_str()));
        q.extend_from_slice(query);
        client
            .get(format!("{}/api/sgdb", crate::igdb::PROXY))
            .query(&q)
            .send()
            .await
            .map_err(|e| e.to_string())?
    } else {
        let mut url = reqwest::Url::parse(BASE).map_err(|e| e.to_string())?;
        url.path_segments_mut()
            .map_err(|_| "invalid SteamGridDB address".to_string())?
            .extend(segments);
        client
            .get(url)
            .query(query)
            .bearer_auth(key)
            .send()
            .await
            .map_err(|e| e.to_string())?
    };
    let status = resp.status();
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err("SteamGridDB rejected the API key. Check it in Settings.".into());
    }
    if !status.is_success() {
        return Err(format!("SteamGridDB returned {status}"));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn search(key: &str, term: &str) -> Result<Vec<SgdbGame>, String> {
    let v = get(key, &["search", "autocomplete", term], &[]).await?;
    Ok(v.get("data")
        .and_then(|d| d.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|g| {
                    Some(SgdbGame {
                        id: g.get("id")?.as_u64()?,
                        name: g.get("name")?.as_str()?.to_string(),
                        verified: g.get("verified").and_then(|x| x.as_bool()).unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Picks the best image from a SteamGridDB list.
/// Order of preference: the wanted style first, then English or no-text, then the
/// community score. Adult, humor, and flashing images are skipped, and images that
/// are too small (or not PNG/WebP when that matters, e.g. logos) are skipped.
fn pick(v: &Value, prefs: &[&str], min_w: u64, png_only: bool) -> Option<String> {
    let items = v.get("data")?.as_array()?;
    let mut best: Option<(i64, &Value)> = None;
    for it in items {
        let flag = |k: &str| it.get(k).and_then(|x| x.as_bool()).unwrap_or(false);
        if flag("nsfw") || flag("humor") || flag("epilepsy") {
            continue;
        }
        if it.get("width").and_then(|x| x.as_u64()).unwrap_or(0) < min_w {
            continue;
        }
        let mime = it.get("mime").and_then(|x| x.as_str()).unwrap_or("");
        if png_only && !mime.contains("png") && !mime.contains("webp") {
            continue;
        }
        let style = it.get("style").and_then(|x| x.as_str()).unwrap_or("");
        let style_rank = prefs.iter().position(|p| *p == style).unwrap_or(prefs.len()) as i64;
        let lang = it.get("language").and_then(|x| x.as_str()).unwrap_or("");
        let lang_rank: i64 = if lang.starts_with("en") {
            0
        } else if lang.is_empty() {
            1
        } else {
            2
        };
        let score = it.get("score").and_then(|x| x.as_i64()).unwrap_or(0);
        let key = style_rank * 1_000_000 + lang_rank * 100_000 - score.clamp(-90_000, 90_000);
        if best.map_or(true, |(k, _)| key < k) {
            best = Some((key, it));
        }
    }
    best.and_then(|(_, it)| it.get("url"))
        .and_then(|u| u.as_str())
        .map(String::from)
}

/// Icons: prefer crisp high-resolution icons (>= 128px), then official style, then score.
fn pick_icon(v: &Value) -> Option<String> {
    let items = v.get("data")?.as_array()?;
    let mut best: Option<(i64, &Value)> = None;
    for it in items {
        let flag = |k: &str| it.get(k).and_then(|x| x.as_bool()).unwrap_or(false);
        if flag("nsfw") || flag("humor") || flag("epilepsy") {
            continue;
        }
        let width = it.get("width").and_then(|x| x.as_u64()).unwrap_or(0);
        if width != 0 && width < 32 {
            continue;
        }
        let crisp = width >= 128;
        let official = it.get("style").and_then(|x| x.as_str()) == Some("official");
        let score = it.get("score").and_then(|x| x.as_i64()).unwrap_or(0);
        let key = (if crisp { 0 } else { 2_000_000 })
            + (if official { 0 } else { 1_000_000 })
            - (width.min(512) as i64) * 1000
            - score.clamp(-900, 900);
        if best.map_or(true, |(k, _)| key < k) {
            best = Some((key, it));
        }
    }
    best.and_then(|(_, it)| it.get("url"))
        .and_then(|u| u.as_str())
        .map(String::from)
}

/// The SteamGridDB icon that looks like the one Steam itself shows for this game.
async fn match_icon(v: &Value, local: &[u8]) -> Option<String> {
    let items = v.get("data")?.as_array()?;
    let mut list: Vec<&Value> = items.iter().collect();
    list.sort_by_key(|i| -(i.get("score").and_then(|x| x.as_i64()).unwrap_or(0)));
    let mut best: Option<(f32, String)> = None;
    for it in list.into_iter().take(16) {
        let bad = ["nsfw", "humor", "epilepsy"]
            .iter()
            .any(|k| it.get(*k).and_then(|x| x.as_bool()).unwrap_or(false));
        if bad {
            continue;
        }
        let Some(url) = it.get("url").and_then(|u| u.as_str()) else {
            continue;
        };
        let probe = it.get("thumb").and_then(|u| u.as_str()).unwrap_or(url);
        let Ok(bytes) = crate::imgstats::fetch_bytes(probe).await else {
            continue;
        };
        if let Some(d) = crate::imgstats::difference(local, &bytes) {
            if best.as_ref().map_or(true, |(b, _)| d < *b) {
                best = Some((d, url.to_string()));
            }
        }
    }
    best.filter(|(d, _)| *d < 0.10).map(|(_, u)| u)
}

/// Same as `pick`, but if nothing is large enough, accept smaller images.
fn pick_relaxed(v: &Value, prefs: &[&str], min_w: u64, png_only: bool) -> Option<String> {
    pick(v, prefs, min_w, png_only).or_else(|| pick(v, prefs, 0, png_only))
}

/// Finds the game on SteamGridDB: by known id, by Steam id, or by title.
async fn find_game(
    key: &str,
    title: &str,
    steam_app_id: Option<u64>,
    known_id: Option<u64>,
) -> Result<(u64, String), String> {
    let mut found: Option<(u64, String)> = known_id.map(|id| (id, title.to_string()));

    if found.is_none() {
        if let Some(app) = steam_app_id {
            let app = app.to_string();
            if let Ok(v) = get(key, &["games", "steam", app.as_str()], &[]).await {
                let d = v.get("data");
                if let (Some(id), Some(name)) = (
                    d.and_then(|d| d.get("id")).and_then(|x| x.as_u64()),
                    d.and_then(|d| d.get("name")).and_then(|x| x.as_str()),
                ) {
                    found = Some((id, name.to_string()));
                }
            }
        }
    }
    if found.is_none() {
        let list = search(key, title).await?;
        let want = normalize(title);
        // Require an exact normalized title match so e.g. "Grand Theft Auto VI"
        // never accidentally pulls artwork for "Grand Theft Auto: Vice City".
        found = list
            .iter()
            .find(|g| normalize(&g.name) == want)
            .map(|g| (g.id, g.name.clone()));
    }
    found.ok_or_else(|| "No match on SteamGridDB.".to_string())
}

/// Just the portrait cover, for shop pages where the other artwork is not needed.
pub async fn cover(key: &str, title: &str, steam_app_id: Option<u64>) -> Result<Option<String>, String> {
    let (id, _) = find_game(key, title, steam_app_id, None).await?;
    let gid = id.to_string();
    let v = get(
        key,
        &["grids", "game", gid.as_str()],
        &[("dimensions", "600x900"), ("types", "static"), ("nsfw", "false"), ("humor", "false")],
    )
    .await?;
    Ok(pick_relaxed(&v, &["alternate", "blurred", "material", "white_logo", "no_logo"], 0, false))
}

/// Finds the game on SteamGridDB (by known id, Steam id, or title) and picks its artwork.
pub async fn assets(
    key: &str,
    title: &str,
    steam_app_id: Option<u64>,
    known_id: Option<u64>,
    local_icon: Option<Vec<u8>>,
) -> Result<SgdbAssets, String> {
    let (id, name) = find_game(key, title, steam_app_id, known_id).await?;

    let gid = id.to_string();
    let safe = [("nsfw", "false"), ("humor", "false")];
    let grid = get(
        key,
        &["grids", "game", gid.as_str()],
        &[("dimensions", "600x900"), ("types", "static"), safe[0], safe[1]],
    )
    .await
    .ok()
    .and_then(|v| pick_relaxed(&v, &["alternate", "blurred", "material", "white_logo", "no_logo"], 0, false));
    let hero = get(key, &["heroes", "game", gid.as_str()], &[("types", "static"), safe[0], safe[1]])
        .await
        .ok()
        .and_then(|v| pick_relaxed(&v, &["alternate", "blurred", "material"], 1600, false));
    let logo = get(key, &["logos", "game", gid.as_str()], &[("types", "static"), safe[0], safe[1]])
        .await
        .ok()
        .and_then(|v| pick_relaxed(&v, &["official", "white", "black", "custom"], 400, true));
    // Icons: if Steam's own icon is on this PC, pick the SteamGridDB icon that looks
    // like it (sharp version of the same picture). Otherwise the best "official" one.
    let icons = get(key, &["icons", "game", gid.as_str()], &[safe[0], safe[1]])
        .await
        .ok();
    let icon = match (&icons, &local_icon) {
        (Some(v), Some(local)) => match_icon(v, local).await.or_else(|| pick_icon(v)),
        (Some(v), None) => pick_icon(v),
        _ => None,
    };

    Ok(SgdbAssets { game_id: id, name, grid, hero, logo, icon })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pick_icon_prefers_crisp_hd_over_tiny_official() {
        let v = json!({
            "data": [
                { "url": "https://x/tiny.ico", "width": 32, "style": "official", "score": 50 },
                { "url": "https://x/hd.png", "width": 256, "style": "custom", "score": 10 },
                { "url": "https://x/best.png", "width": 256, "style": "official", "score": 5 }
            ]
        });
        assert_eq!(pick_icon(&v).as_deref(), Some("https://x/best.png"));
    }
}
