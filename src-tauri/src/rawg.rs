//! RAWG (https://rawg.io): game catalogue, search, artwork, details, and store
//! links for games from ANY store. Only needs a single free API key (no Twitch 2FA).
//!
//! Reuses the shared card/list/game shapes from `igdb.rs` so the UI stays simple.
//! Terms: attribute RAWG.io with a link wherever RAWG data is shown. Free tier
//! allows 20,000 requests/month (lists and game details are cached in SQLite).

use crate::igdb::{fmt_date, store_link, IgdbCard, IgdbGame, IgdbLists, IgdbShot, StoreLink};
use serde_json::Value;
use std::time::Duration;

const API: &str = "https://api.rawg.io/api";

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

async fn get(key: &str, path: &str, params: &[(&str, String)]) -> Result<Value, String> {
    let use_proxy = key.trim().is_empty();
    let (url, query): (String, Vec<(&str, String)>) = if use_proxy {
        let mut q: Vec<(&str, String)> = Vec::with_capacity(params.len() + 1);
        q.push(("path", path.to_string()));
        q.extend_from_slice(params);
        (format!("{}/api/rawg", crate::igdb::PROXY), q)
    } else {
        let mut q: Vec<(&str, String)> = Vec::with_capacity(params.len() + 1);
        q.push(("key", key.to_string()));
        q.extend_from_slice(params);
        (format!("{API}/{path}"), q)
    };

    let resp = http()?
        .get(url)
        .query(&query)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err("RAWG rejected the API key. Check it in Settings.".into());
    }
    if status.as_u16() == 429 {
        return Err("RAWG rate limit reached. Try again in a moment.".into());
    }
    if !status.is_success() {
        return Err(format!("RAWG returned {status}"));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

/// Converts unix seconds into "YYYY-MM-DD" (UTC) for RAWG date filters.
pub fn ymd(ts: i64) -> String {
    let z = ts.div_euclid(86_400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

/// Converts "YYYY-MM-DD" into "Nov 21, 2024" (or keeps the original string if malformed).
pub fn fmt_iso_date(s: &str) -> String {
    let parts: Vec<&str> = s.split('-').collect();
    if parts.len() != 3 {
        return s.to_string();
    }
    let (Ok(y), Ok(m), Ok(d)) = (
        parts[0].parse::<i64>(),
        parts[1].parse::<i64>(),
        parts[2].parse::<i64>(),
    ) else {
        return s.to_string();
    };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return s.to_string();
    }
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    format!("{} {}, {}", MONTHS[(m - 1) as usize], d, y)
}

fn is_adult(g: &Value) -> bool {
    let esrb_ao = g
        .get("esrb_rating")
        .and_then(|r| r.get("slug"))
        .and_then(|s| s.as_str())
        .map(|s| s == "adults-only")
        .unwrap_or(false);
    if esrb_ao {
        return true;
    }
    g.get("tags")
        .and_then(|t| t.as_array())
        .map(|arr| {
            arr.iter().any(|tag| {
                matches!(
                    tag.get("slug").and_then(|s| s.as_str()),
                    Some("nsfw" | "hentai" | "adult" | "nudity")
                )
            })
        })
        .unwrap_or(false)
}

fn parse_card(g: &Value) -> Option<IgdbCard> {
    if is_adult(g) {
        return None;
    }
    let id = g.get("id")?.as_u64()?;
    let name = g.get("name")?.as_str()?.to_string();
    let cover = g
        .get("background_image")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("https://"))
        .map(String::from);
    let release = g
        .get("released")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(fmt_iso_date);
    Some(IgdbCard { id, name, cover, release })
}

fn parse_cards(v: &Value) -> Vec<IgdbCard> {
    v.get("results")
        .and_then(|r| r.as_array())
        .map(|arr| arr.iter().filter_map(parse_card).take(20).collect())
        .unwrap_or_default()
}

fn nested_names(g: &Value, key: &str, inner: Option<&str>) -> Vec<String> {
    g.get(key)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let target = match inner {
                        Some(k) => item.get(k)?,
                        None => item,
                    };
                    target.get("name").and_then(|n| n.as_str()).map(String::from)
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_stores(v: &Value) -> Vec<StoreLink> {
    v.get("results")
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.get("url").and_then(|u| u.as_str()))
                .filter_map(store_link)
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_screenshots(v: &Value) -> Vec<IgdbShot> {
    v.get("results")
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    if item.get("is_deleted").and_then(|b| b.as_bool()).unwrap_or(false) {
                        return None;
                    }
                    let img = item.get("image").and_then(|u| u.as_str())?;
                    if !img.starts_with("https://") {
                        return None;
                    }
                    Some(IgdbShot {
                        thumb: img.to_string(),
                        full: img.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_game(g: &Value, screenshots: Vec<IgdbShot>, stores: Vec<StoreLink>) -> Option<IgdbGame> {
    let id = g.get("id")?.as_u64()?;
    let name = g.get("name")?.as_str()?.to_string();
    let cover = g
        .get("background_image")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("https://"))
        .map(String::from);
    let hero = g
        .get("background_image_additional")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("https://"))
        .map(String::from)
        .or_else(|| cover.clone());
    let rating = g
        .get("metacritic")
        .and_then(|m| m.as_u64())
        .map(|m| m.min(100) as u32)
        .or_else(|| {
            g.get("rating")
                .and_then(|r| r.as_f64())
                .filter(|r| *r > 0.0)
                .map(|r| (r * 20.0).round().clamp(0.0, 100.0) as u32)
        });
    let rating_count = g.get("ratings_count").and_then(|c| c.as_u64()).unwrap_or(0) as u32;
    let release_date = g
        .get("released")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(fmt_iso_date)
        .unwrap_or_default();
    let summary = g
        .get("description_raw")
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    Some(IgdbGame {
        id,
        name,
        summary,
        release_date,
        genres: nested_names(g, "genres", None),
        developers: nested_names(g, "developers", None),
        platforms: nested_names(g, "platforms", Some("platform")),
        rating,
        rating_count,
        cover,
        hero,
        screenshots,
        stores,
    })
}

// Keep `fmt_date` re-used check clean for callers expecting consistent style.
#[allow(dead_code)]
fn _uses_fmt_date(ts: i64) -> String {
    fmt_date(ts)
}

// ---------- public API ----------

pub async fn check(key: &str) -> Result<(), String> {
    get(key, "games", &[("page_size", "1".into())])
        .await
        .map(|_| ())
}

pub async fn lists(key: &str, now: i64) -> Result<IgdbLists, String> {
    let recent_range = format!("{},{}", ymd(now - 180 * 86_400), ymd(now));
    let future_range = format!("{},{}", ymd(now + 86_400), ymd(now + 365 * 86_400));

    let spawn_g = |params: Vec<(&'static str, String)>| {
        let key = key.to_string();
        tauri::async_runtime::spawn(async move { get(&key, "games", &params).await })
    };
    let h_np = spawn_g(vec![
        ("platforms", "4".into()),
        ("dates", recent_range),
        ("ordering", "-added".into()),
        ("page_size", "24".into()),
    ]);
    let h_tr = spawn_g(vec![
        ("platforms", "4".into()),
        ("ordering", "-metacritic".into()),
        ("metacritic", "85,100".into()),
        ("page_size", "24".into()),
    ]);
    let h_pop = spawn_g(vec![
        ("platforms", "4".into()),
        ("ordering", "-added".into()),
        ("page_size", "24".into()),
    ]);
    let h_up = spawn_g(vec![
        ("platforms", "4".into()),
        ("dates", future_range),
        ("ordering", "-added".into()),
        ("page_size", "24".into()),
    ]);
    let new_popular = h_np.await.map_err(|e| e.to_string())??;
    let top_rated = h_tr.await.map_err(|e| e.to_string())??;
    let popular = h_pop.await.map_err(|e| e.to_string())??;
    let upcoming = h_up.await.map_err(|e| e.to_string())??;

    Ok(IgdbLists {
        new_popular: parse_cards(&new_popular),
        top_rated: parse_cards(&top_rated),
        popular: parse_cards(&popular),
        upcoming: parse_cards(&upcoming),
    })
}

pub async fn search(key: &str, term: &str) -> Result<Vec<IgdbCard>, String> {
    let term = term.trim();
    if term.chars().count() < 2 {
        return Ok(Vec::new());
    }
    let v = get(
        key,
        "games",
        &[("search", term.to_string()), ("page_size", "14".into())],
    )
    .await?;
    Ok(parse_cards(&v))
}

pub async fn game(key: &str, rawg_id: u64) -> Result<IgdbGame, String> {
    let details = get(key, &format!("games/{rawg_id}"), &[]).await?;
    let shots = get(key, &format!("games/{rawg_id}/screenshots"), &[("page_size", "8".into())])
        .await
        .map(|v| parse_screenshots(&v))
        .unwrap_or_default();
    let stores = get(key, &format!("games/{rawg_id}/stores"), &[])
        .await
        .map(|v| parse_stores(&v))
        .unwrap_or_default();
    parse_game(&details, shots, stores).ok_or_else(|| "RAWG has no entry for this game.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn formats_dates_for_rawg_queries_and_ui() {
        assert_eq!(ymd(0), "1970-01-01");
        assert_eq!(ymd(1_732_147_200), "2024-11-21");
        assert_eq!(fmt_iso_date("2024-11-21"), "Nov 21, 2024");
        assert_eq!(fmt_iso_date("bad-date"), "bad-date");
    }

    #[test]
    fn card_parses_and_filters_nsfw() {
        let ok = json!({
            "id": 3498,
            "name": "Grand Theft Auto V",
            "background_image": "https://media.rawg.io/media/games/abc.jpg",
            "released": "2013-09-17",
            "tags": [{"slug": "action"}]
        });
        let bad = json!({
            "id": 99,
            "name": "Nope",
            "esrb_rating": {"slug": "adults-only"}
        });
        let c = parse_card(&ok).unwrap();
        assert_eq!(c.id, 3498);
        assert_eq!(c.release.as_deref(), Some("Sep 17, 2013"));
        assert!(parse_card(&bad).is_none());
    }

    #[test]
    fn game_details_and_store_links_are_parsed() {
        let g = json!({
            "id": 4200,
            "name": "Portal 2",
            "description_raw": "Think with portals.",
            "released": "2011-04-18",
            "background_image": "https://media.rawg.io/bg.jpg",
            "background_image_additional": "https://media.rawg.io/hero.jpg",
            "metacritic": 95,
            "ratings_count": 5000,
            "genres": [{"name": "Puzzle"}],
            "developers": [{"name": "Valve"}],
            "platforms": [{"platform": {"name": "PC"}}]
        });
        let stores_json = json!({
            "results": [
                {"url": "https://store.steampowered.com/app/620/Portal_2/"},
                {"url": "https://www.gog.com/game/example"},
                {"url": "https://unknown.example.com/x"}
            ]
        });
        let stores = parse_stores(&stores_json);
        let parsed = parse_game(&g, vec![], stores).unwrap();
        assert_eq!(parsed.developers, vec!["Valve"]);
        assert_eq!(parsed.genres, vec!["Puzzle"]);
        assert_eq!(parsed.rating, Some(95));
        assert_eq!(parsed.release_date, "Apr 18, 2011");
        assert_eq!(parsed.stores.len(), 2);
        assert_eq!(parsed.stores[0].app_id.as_deref(), Some("620"));
    }
}
