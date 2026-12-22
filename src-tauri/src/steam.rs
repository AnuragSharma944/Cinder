//! Public Steam store data. No API key needed.
//! Game details and reviews are cached in the local database by the caller.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

const ASSET_HOST: &str = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps";

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Capsule {
    pub id: u64,
    pub name: String,
    pub header: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Screenshot {
    pub thumb: String,
    pub full: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Details {
    pub app_id: u64,
    pub name: String,
    pub short_description: String,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
    pub release_date: String,
    pub genres: Vec<String>,
    pub header_image: String,
    pub screenshots: Vec<Screenshot>,
    pub review_desc: String,
    pub total_reviews: u64,
    #[serde(default)]
    pub kind: String, // "game", "dlc", "hardware", ...
    #[serde(default)]
    pub mature: bool, // adult-only or frequent sexual content
    #[serde(default)]
    pub recs: u64, // number of user recommendations
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Featured {
    pub new_popular: Vec<Capsule>,
    pub top_sellers: Vec<Capsule>,
    pub on_sale: Vec<Capsule>,
    pub upcoming: Vec<Capsule>,
}

pub async fn get_json(url: &str, query: &[(&str, &str)]) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(url)
        .query(query)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Steam returned {}", resp.status()));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

fn text(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string()
}

fn strings(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

/// Lowercase letters and digits only, so "Marvel's Spider-Man" matches "marvels spiderman".
pub fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

pub fn parse_details(app_id: u64, root: &Value, reviews: Option<&Value>) -> Option<Details> {
    let entry = root.get(app_id.to_string())?;
    if entry.get("success").and_then(|s| s.as_bool()) != Some(true) {
        return None;
    }
    let d = entry.get("data")?;
    let genres: Vec<String> = d
        .get("genres")
        .and_then(|g| g.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.get("description").and_then(|s| s.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let screenshots: Vec<Screenshot> = d
        .get("screenshots")
        .and_then(|s| s.as_array())
        .map(|a| {
            a.iter()
                .map(|x| Screenshot {
                    thumb: text(x, "path_thumbnail"),
                    full: text(x, "path_full"),
                })
                .collect()
        })
        .unwrap_or_default();
    let release_date = d
        .get("release_date")
        .map(|r| text(r, "date"))
        .unwrap_or_default();
    let mature = d
        .get("content_descriptors")
        .and_then(|c| c.get("ids"))
        .and_then(|i| i.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_u64()).any(|n| n == 3 || n == 4))
        .unwrap_or(false);
    let recs = d
        .get("recommendations")
        .and_then(|r| r.get("total"))
        .and_then(|n| n.as_u64())
        .unwrap_or(0);
    let summary = reviews.and_then(|r| r.get("query_summary"));
    let review_desc = summary
        .map(|s| text(s, "review_score_desc"))
        .unwrap_or_default();
    let total_reviews = summary
        .and_then(|s| s.get("total_reviews"))
        .and_then(|n| n.as_u64())
        .unwrap_or(0);

    Some(Details {
        app_id,
        name: text(d, "name"),
        short_description: text(d, "short_description"),
        developers: strings(d, "developers"),
        publishers: strings(d, "publishers"),
        release_date,
        genres,
        header_image: text(d, "header_image"),
        screenshots,
        review_desc,
        total_reviews,
        kind: text(d, "type"),
        mature,
        recs,
    })
}

fn capsules(section: Option<&Value>) -> Vec<Capsule> {
    section
        .and_then(|c| c.get("items"))
        .and_then(|i| i.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|it| {
                    let id = it.get("id")?.as_u64()?;
                    let name = text(it, "name");
                    if name.is_empty() {
                        return None;
                    }
                    let header = text(it, "header_image");
                    Some(Capsule {
                        id,
                        name,
                        header: if header.is_empty() {
                            format!("{ASSET_HOST}/{id}/header.jpg")
                        } else {
                            header
                        },
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_featured(root: &Value) -> Featured {
    // Used only as a fallback when Steam's store search is unavailable.
    Featured {
        new_popular: capsules(root.get("new_releases")),
        top_sellers: capsules(root.get("top_sellers")),
        on_sale: capsules(root.get("specials")),
        upcoming: capsules(root.get("coming_soon")),
    }
}

pub fn parse_search(root: &Value) -> Vec<Capsule> {
    root.get("items")
        .and_then(|i| i.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|it| {
                    let kind = text(it, "type");
                    if !kind.is_empty() && kind != "app" {
                        return None;
                    }
                    let id = it.get("id")?.as_u64()?;
                    let name = text(it, "name");
                    if name.is_empty() {
                        return None;
                    }
                    Some(Capsule {
                        id,
                        name,
                        header: format!("{ASSET_HOST}/{id}/header.jpg"),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// "Cyberpunk 2077: Ultimate Edition" -> "Cyberpunk 2077". Only the shop listings
/// use this; your library always shows the edition you actually own.
pub fn clean_title(name: &str) -> String {
    let name = name.replace(['\u{00AE}', '\u{2122}', '\u{00A9}'], "");
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    const WORDS: [&str; 15] = [
        "Digital Deluxe", "Game of the Year", "Collector's", "Definitive", "Anniversary",
        "Ultimate", "Deluxe", "Complete", "Premium", "Standard", "Platinum", "Legendary",
        "Special", "Gold", "GOTY",
    ];
    let trimmed = name.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.ends_with(" edition") {
        return trimmed.to_string();
    }
    let base = &trimmed[..trimmed.len() - " edition".len()];
    let base_lower = base.to_ascii_lowercase();
    for w in WORDS {
        if base_lower.ends_with(&w.to_ascii_lowercase()) {
            let cut = &base[..base.len() - w.len()];
            let clean = cut
                .trim_end_matches(|c: char| c.is_whitespace() || ":-\u{2013}\u{2014},".contains(c))
                .to_string();
            if clean.chars().count() >= 3 {
                return clean;
            }
        }
    }
    trimmed.to_string()
}

/// Soundtracks, hardware, demos, and similar entries that are not games.
pub fn is_noise(name: &str) -> bool {
    let lower = name.to_lowercase();
    const PHRASES: [&str; 11] = [
        "art book", "season pass", "dedicated server", "original score", "steam deck",
        "steam machine", "steam controller", "steam link", "valve index", "steam frame",
        "digital art",
    ];
    if PHRASES.iter().any(|p| lower.contains(p)) {
        return true;
    }
    const WORDS: [&str; 8] = ["soundtrack", "ost", "artbook", "demo", "playtest", "beta", "bundle", "dlc"];
    lower
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| WORDS.contains(&w))
}

pub fn header_url(id: u64) -> String {
    format!("{ASSET_HOST}/{id}/header.jpg")
}

pub async fn get_text(url: &str, query: &[(&str, &str)]) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(url)
        .query(query)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Steam returned {}", resp.status()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

fn scan_ids(text: &str, needle: &str) -> Vec<u64> {
    let mut out: Vec<u64> = Vec::new();
    let mut rest = text;
    while let Some(pos) = rest.find(needle) {
        rest = &rest[pos + needle.len()..];
        let head: String = rest.chars().take(24).collect();
        let digits: String = head
            .chars()
            .skip_while(|c| !c.is_ascii_digit())
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(id) = digits.parse::<u64>() {
            if !out.contains(&id) {
                out.push(id);
            }
        }
    }
    out
}

/// App ids from a Steam store search page, in the order Steam ranks them.
pub fn extract_ids(text: &str) -> Vec<u64> {
    let a = scan_ids(text, "data-ds-appid=");
    if !a.is_empty() {
        a
    } else {
        scan_ids(text, "/steam/apps/")
    }
}

/// Image addresses Steam itself publishes for a game. Newer games use hashed paths
/// that cannot be guessed from the app id, so these come from Steam's store service.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SteamAssets {
    pub capsule: Option<String>, // portrait cover (600x900)
    pub hero: Option<String>,    // wide banner
    pub logo: Option<String>,
    pub main: Option<String>,    // 616x353 store image
    pub header: Option<String>,
}

const STORE_ASSETS: &str = "https://shared.steamstatic.com/store_item_assets/";

pub fn parse_assets(root: &Value) -> HashMap<u64, SteamAssets> {
    let mut out = HashMap::new();
    let items = root
        .get("response")
        .and_then(|r| r.get("store_items"))
        .and_then(|i| i.as_array());
    for it in items.into_iter().flatten() {
        let id = match it
            .get("appid")
            .and_then(|x| x.as_u64())
            .or_else(|| it.get("id").and_then(|x| x.as_u64()))
        {
            Some(i) => i,
            None => continue,
        };
        let Some(a) = it.get("assets") else {
            continue;
        };
        let fmt = text(a, "asset_url_format");
        if fmt.is_empty() {
            continue;
        }
        let url = |keys: &[&str]| -> Option<String> {
            for k in keys {
                let name = text(a, k);
                if !name.is_empty() {
                    return Some(format!("{STORE_ASSETS}{}", fmt.replace("${FILENAME}", &name)));
                }
            }
            None
        };
        out.insert(
            id,
            SteamAssets {
                capsule: url(&["library_capsule_2x", "library_capsule"]),
                hero: url(&["library_hero_2x", "library_hero"]),
                logo: url(&["library_logo_2x", "library_logo"]),
                main: url(&["main_capsule"]),
                header: url(&["header"]),
            },
        );
    }
    out
}
