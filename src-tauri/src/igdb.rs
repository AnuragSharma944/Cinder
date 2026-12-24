//! IGDB (the game database run by Twitch): covers, artworks, screenshots, details, and
//! ranked lists for games from ANY store. Needs a free Twitch app (client id + secret).
//!
//! IGDB has no logos or icons; those still come from Steam / SteamGridDB.
//! Terms: IGDB requires crediting IGDB.com, and its free tier is for non-commercial use.
//! Limit: 4 requests per second (enforced here by `throttle`).

use crate::steam::{clean_title, normalize};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const API: &str = "https://api.igdb.com/v4";
const TOKEN_URL: &str = "https://id.twitch.tv/oauth2/token";
const IMAGES: &str = "https://images.igdb.com/igdb/image/upload";
pub const PROXY: &str = "https://cinder-api-lilac.vercel.app";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IgdbCard {
    pub id: u64,
    pub name: String,
    pub cover: Option<String>,
    pub release: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct IgdbLists {
    pub new_popular: Vec<IgdbCard>,
    pub top_rated: Vec<IgdbCard>,
    pub popular: Vec<IgdbCard>,
    pub upcoming: Vec<IgdbCard>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StoreLink {
    pub store: String, // "steam" | "epic" | "gog" | "itch"
    pub url: String,
    pub app_id: Option<String>, // Steam app id when the store is Steam
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IgdbShot {
    pub thumb: String,
    pub full: String,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IgdbGame {
    pub id: u64,
    pub name: String,
    pub summary: String,
    pub release_date: String,
    pub genres: Vec<String>,
    pub developers: Vec<String>,
    pub platforms: Vec<String>,
    pub rating: Option<u32>,
    pub rating_count: u32,
    pub cover: Option<String>,
    pub hero: Option<String>,
    pub screenshots: Vec<IgdbShot>,
    pub stores: Vec<StoreLink>,
}

/// Just the pictures, for library games.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct IgdbArt {
    pub igdb_id: u64,
    pub cover: Option<String>,
    pub hero: Option<String>,
    pub screenshots: Vec<String>,
}

pub fn art_from(g: &IgdbGame) -> IgdbArt {
    IgdbArt {
        igdb_id: g.id,
        cover: g.cover.clone(),
        hero: g.hero.clone(),
        screenshots: g.screenshots.iter().map(|s| s.full.clone()).collect(),
    }
}

// ---------- access token + rate limit ----------

struct Token {
    key: String,
    value: String,
    expires: Instant,
}

fn token_slot() -> &'static Mutex<Option<Token>> {
    static SLOT: OnceLock<Mutex<Option<Token>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn next_slot() -> &'static Mutex<Instant> {
    static NEXT: OnceLock<Mutex<Instant>> = OnceLock::new();
    NEXT.get_or_init(|| Mutex::new(Instant::now()))
}

/// At most about 3.7 requests per second, shared by everything in the app.
async fn throttle() {
    let wait = {
        let mut next = next_slot().lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let at = if *next > now { *next } else { now };
        *next = at + Duration::from_millis(270);
        at.saturating_duration_since(now)
    };
    if !wait.is_zero() {
        tokio::time::sleep(wait).await;
    }
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

async fn token(id: &str, secret: &str, force: bool) -> Result<String, String> {
    let key = format!("{id}:{secret}");
    if !force {
        let guard = token_slot().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(t) = guard.as_ref() {
            if t.key == key && t.expires > Instant::now() {
                return Ok(t.value.clone());
            }
        }
    }
    let resp = http()?
        .post(TOKEN_URL)
        .query(&[
            ("client_id", id),
            ("client_secret", secret),
            ("grant_type", "client_credentials"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    if status.as_u16() == 400 || status.as_u16() == 401 || status.as_u16() == 403 {
        return Err("Twitch rejected the Client ID or Secret. Check them in Settings.".into());
    }
    if !status.is_success() {
        return Err(format!("Twitch returned {status}"));
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    let value = v
        .get("access_token")
        .and_then(|x| x.as_str())
        .ok_or("Twitch sent no access token.")?
        .to_string();
    let secs = v.get("expires_in").and_then(|x| x.as_u64()).unwrap_or(3600);
    let mut guard = token_slot().lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(Token {
        key,
        value: value.clone(),
        expires: Instant::now() + Duration::from_secs(secs.saturating_sub(120)),
    });
    Ok(value)
}

/// One IGDB query (Apicalypse text). When credentials are empty, routes through
/// Cinder's Vercel proxy so users need zero API keys.
async fn query(id: &str, secret: &str, endpoint: &str, body: &str) -> Result<Value, String> {
    let client = http()?;
    let use_proxy = id.trim().is_empty() || secret.trim().is_empty();
    for attempt in 0..3 {
        throttle().await;
        let resp = if use_proxy {
            client
                .post(format!("{PROXY}/api/igdb"))
                .query(&[("endpoint", endpoint)])
                .header("content-type", "text/plain")
                .body(body.to_string())
                .send()
                .await
                .map_err(|e| e.to_string())?
        } else {
            let tok = token(id, secret, attempt == 1).await?;
            client
                .post(format!("{API}/{endpoint}"))
                .header("Client-ID", id)
                .bearer_auth(&tok)
                .body(body.to_string())
                .send()
                .await
                .map_err(|e| e.to_string())?
        };
        let status = resp.status();
        if status.as_u16() == 401 && attempt == 0 {
            continue;
        }
        if status.as_u16() == 429 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            continue;
        }
        if !status.is_success() {
            return Err(format!("IGDB returned {status}"));
        }
        return resp.json::<Value>().await.map_err(|e| e.to_string());
    }
    Err("IGDB did not answer. Try again in a moment.".into())
}

// ---------- parsing helpers ----------

fn image(kind: &str, image_id: &str) -> String {
    format!("{IMAGES}/{kind}/{image_id}.jpg")
}

/// Unix seconds -> "Nov 21, 2025".
pub fn fmt_date(ts: i64) -> String {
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
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    format!("{} {}, {}", MONTHS[(m - 1) as usize], d, y)
}

/// Adult-themed games are left out of the browse lists (IGDB theme 42 = "Erotic").
fn erotic(g: &Value) -> bool {
    g.get("themes")
        .and_then(|t| t.as_array())
        .map(|a| a.iter().any(|x| x.as_u64() == Some(42)))
        .unwrap_or(false)
}

fn card(g: &Value) -> Option<IgdbCard> {
    if erotic(g) {
        return None;
    }
    Some(IgdbCard {
        id: g.get("id")?.as_u64()?,
        name: g.get("name")?.as_str()?.to_string(),
        cover: g
            .get("cover")
            .and_then(|c| c.get("image_id"))
            .and_then(|i| i.as_str())
            .map(|i| image("t_cover_big_2x", i)),
        release: g.get("first_release_date").and_then(|x| x.as_i64()).map(fmt_date),
    })
}

fn cards(v: &Value) -> Vec<IgdbCard> {
    v.as_array()
        .map(|a| a.iter().filter_map(card).collect())
        .unwrap_or_default()
}

pub fn store_link(url: &str) -> Option<StoreLink> {
    if !url.starts_with("http") {
        return None;
    }
    let lower = url.to_ascii_lowercase();
    if lower.contains("store.steampowered.com") {
        let app_id = lower
            .split("/app/")
            .nth(1)
            .and_then(|r| r.split('/').next())
            .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
            .map(String::from);
        return Some(StoreLink { store: "steam".into(), url: url.to_string(), app_id });
    }
    let store = if lower.contains("epicgames.com") {
        "epic"
    } else if lower.contains("gog.com") {
        "gog"
    } else if lower.contains("itch.io") {
        "itch"
    } else {
        return None;
    };
    Some(StoreLink { store: store.into(), url: url.to_string(), app_id: None })
}

fn image_ids(g: &Value, key: &str) -> Vec<String> {
    g.get(key)
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.get("image_id").and_then(|i| i.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

fn names(g: &Value, key: &str, field: &str) -> Vec<String> {
    g.get(key)
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.get(field).and_then(|n| n.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_game(g: &Value) -> Option<IgdbGame> {
    let id = g.get("id")?.as_u64()?;
    let name = g.get("name")?.as_str()?.to_string();
    let developers: Vec<String> = g
        .get("involved_companies")
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter(|x| x.get("developer").and_then(|d| d.as_bool()).unwrap_or(false))
                .filter_map(|x| {
                    x.get("company")
                        .and_then(|c| c.get("name"))
                        .and_then(|n| n.as_str())
                        .map(String::from)
                })
                .collect()
        })
        .unwrap_or_default();
    let screenshots: Vec<IgdbShot> = image_ids(g, "screenshots")
        .iter()
        .map(|i| IgdbShot {
            thumb: image("t_screenshot_med", i),
            full: image("t_1080p", i),
        })
        .collect();
    let hero = image_ids(g, "artworks")
        .first()
        .map(|i| image("t_1080p", i))
        .or_else(|| screenshots.first().map(|s| s.full.clone()));
    let stores: Vec<StoreLink> = names(g, "websites", "url")
        .iter()
        .filter_map(|u| store_link(u))
        .collect();
    Some(IgdbGame {
        id,
        name,
        summary: g.get("summary").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        release_date: g
            .get("first_release_date")
            .and_then(|x| x.as_i64())
            .map(fmt_date)
            .unwrap_or_default(),
        genres: names(g, "genres", "name"),
        developers,
        platforms: names(g, "platforms", "abbreviation"),
        rating: g
            .get("total_rating")
            .and_then(|x| x.as_f64())
            .map(|r| r.round().clamp(0.0, 100.0) as u32),
        rating_count: g.get("total_rating_count").and_then(|x| x.as_u64()).unwrap_or(0) as u32,
        cover: g
            .get("cover")
            .and_then(|c| c.get("image_id"))
            .and_then(|i| i.as_str())
            .map(|i| image("t_cover_big_2x", i)),
        hero,
        screenshots,
        stores,
    })
}

/// Text that is safe to place inside an Apicalypse string.
fn clean_term(t: &str) -> String {
    t.chars()
        .map(|c| if c == '"' || c == '\\' || c == ';' { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_string()
}

// ---------- public API ----------

/// Checks that the Twitch credentials work.
pub async fn check(id: &str, secret: &str) -> Result<(), String> {
    query(id, secret, "games", "fields id; limit 1;").await.map(|_| ())
}

const CARD_FIELDS: &str = "fields id,name,cover.image_id,first_release_date,themes;";

pub async fn lists(id: &str, secret: &str, now: i64) -> Result<IgdbLists, String> {
    let new_popular = format!(
        "{CARD_FIELDS} where first_release_date >= {} & first_release_date <= {now} & total_rating_count >= 3 & cover != null & version_parent = null; sort total_rating_count desc; limit 40;",
        now - 150 * 86_400
    );
    let top_rated = format!(
        "{CARD_FIELDS} where total_rating_count >= 400 & total_rating >= 85 & cover != null & version_parent = null; sort total_rating desc; limit 40;"
    );
    let popular = format!(
        "{CARD_FIELDS} where total_rating_count >= 300 & cover != null & version_parent = null; sort total_rating_count desc; limit 40;"
    );
    let upcoming = format!(
        "{CARD_FIELDS} where first_release_date > {now} & hypes >= 3 & cover != null & version_parent = null; sort hypes desc; limit 40;"
    );
    let take = |v: Value| cards(&v).into_iter().take(20).collect::<Vec<_>>();
    let spawn_q = |q: String| {
        let (id, secret) = (id.to_string(), secret.to_string());
        tauri::async_runtime::spawn(async move { query(&id, &secret, "games", &q).await })
    };
    let h_np = spawn_q(new_popular);
    let h_tr = spawn_q(top_rated);
    let h_pop = spawn_q(popular);
    let h_up = spawn_q(upcoming);
    let np = h_np.await.map_err(|e| e.to_string())??;
    let tr = h_tr.await.map_err(|e| e.to_string())??;
    let pop = h_pop.await.map_err(|e| e.to_string())??;
    let up = h_up.await.map_err(|e| e.to_string())??;
    Ok(IgdbLists {
        new_popular: take(np),
        top_rated: take(tr),
        popular: take(pop),
        upcoming: take(up),
    })
}

pub async fn search(id: &str, secret: &str, term: &str) -> Result<Vec<IgdbCard>, String> {
    let term = clean_term(term);
    if term.chars().count() < 2 {
        return Ok(Vec::new());
    }
    let body = format!("search \"{term}\"; {CARD_FIELDS} where version_parent = null; limit 14;");
    Ok(cards(&query(id, secret, "games", &body).await?))
}

pub async fn game(id: &str, secret: &str, igdb_id: u64) -> Result<IgdbGame, String> {
    let body = format!(
        "fields id,name,summary,first_release_date,genres.name,involved_companies.developer,involved_companies.company.name,platforms.abbreviation,total_rating,total_rating_count,cover.image_id,artworks.image_id,screenshots.image_id,websites.url; where id = {igdb_id};"
    );
    let v = query(id, secret, "games", &body).await?;
    v.as_array()
        .and_then(|a| a.first())
        .and_then(parse_game)
        .ok_or_else(|| "IGDB has no entry for this game.".to_string())
}

/// IGDB id for a title, only on an exact (edition-insensitive) name match.
pub async fn resolve(id: &str, secret: &str, title: &str) -> Result<Option<u64>, String> {
    let term = clean_term(title);
    if term.chars().count() < 2 {
        return Ok(None);
    }
    let body = format!("search \"{term}\"; fields id,name; where version_parent = null; limit 8;");
    let v = query(id, secret, "games", &body).await?;
    let want = normalize(&clean_title(title));
    Ok(v.as_array().and_then(|a| {
        a.iter().find_map(|g| {
            let n = g.get("name")?.as_str()?;
            if normalize(&clean_title(n)) == want {
                g.get("id")?.as_u64()
            } else {
                None
            }
        })
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn dates_are_formatted_in_utc() {
        assert_eq!(fmt_date(0), "Jan 1, 1970");
        assert_eq!(fmt_date(1_609_459_200), "Jan 1, 2021");
        assert_eq!(fmt_date(1_732_147_200), "Nov 21, 2024");
    }

    #[test]
    fn store_links_are_recognised() {
        let s = store_link("https://store.steampowered.com/app/1091500/Cyberpunk_2077/").unwrap();
        assert_eq!(s.store, "steam");
        assert_eq!(s.app_id.as_deref(), Some("1091500"));
        assert_eq!(store_link("https://www.gog.com/game/x").unwrap().store, "gog");
        assert_eq!(store_link("https://store.epicgames.com/p/x").unwrap().store, "epic");
        assert!(store_link("https://en.wikipedia.org/wiki/X").is_none());
        assert!(store_link("javascript:alert(1)").is_none());
    }

    #[test]
    fn search_text_cannot_break_the_query() {
        assert_eq!(clean_term("a\"b;c\\d"), "a b c d");
    }

    #[test]
    fn adult_themed_games_are_hidden_from_cards() {
        let ok = json!({"id": 1, "name": "A", "themes": [1, 17]});
        let bad = json!({"id": 2, "name": "B", "themes": [42]});
        assert!(card(&ok).is_some());
        assert!(card(&bad).is_none());
    }

    #[test]
    fn game_details_are_parsed() {
        let g = json!({
            "id": 7, "name": "Hades", "summary": "Escape.",
            "first_release_date": 1_600_000_000,
            "genres": [{"id": 1, "name": "Roguelike"}],
            "involved_companies": [
                {"developer": true, "company": {"name": "Supergiant"}},
                {"developer": false, "company": {"name": "Publisher Co"}}
            ],
            "cover": {"id": 1, "image_id": "co1abc"},
            "artworks": [{"image_id": "ar1"}],
            "screenshots": [{"image_id": "sc1"}, {"image_id": "sc2"}],
            "websites": [{"url": "https://store.steampowered.com/app/1145360"}, {"url": "https://example.com"}]
        });
        let p = parse_game(&g).unwrap();
        assert_eq!(p.developers, vec!["Supergiant"]);
        assert_eq!(p.screenshots.len(), 2);
        assert!(p.cover.unwrap().contains("t_cover_big_2x/co1abc.jpg"));
        assert!(p.hero.unwrap().contains("t_1080p/ar1.jpg"));
        assert_eq!(p.stores.len(), 1);
    }
}
