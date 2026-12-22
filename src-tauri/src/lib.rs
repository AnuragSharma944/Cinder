mod database;
mod identification;
mod igdb;
mod imgstats;
mod ludusavi;
mod scan;
mod sgdb;
mod steam;
mod updater;

use database::Game;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::process::Command;
use tauri::{Manager, State};

struct Db {
    pool: database::Pool,
    data_dir: std::path::PathBuf, // where Cinder keeps its files (database, profile pictures)
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

const HOUR: i64 = 3600;
const DAY: i64 = 24 * HOUR;

// ---------- Library ----------

#[tauri::command]
async fn get_library(state: State<'_, Db>) -> Result<Vec<Game>, String> {
    database::all_games(&state.pool).await.map_err(err)
}

/// Looks for installed games and saves them. Runs off the UI thread.
#[tauri::command]
async fn scan_library(state: State<'_, Db>) -> Result<Vec<Game>, String> {
    let found = tauri::async_runtime::spawn_blocking(scan::scan_all)
        .await
        .map_err(err)?;
    database::upsert_found(&state.pool, &found).await.map_err(err)?;
    // Games you added by hand are "installed" while their program file still exists.
    for (id, exe) in database::local_games(&state.pool).await.map_err(err)? {
        database::set_installed(&state.pool, &id, Path::new(&exe).is_file())
            .await
            .map_err(err)?;
    }
    identification::link_all(&state.pool).await.map_err(err)?;
    database::all_games(&state.pool).await.map_err(err)
}

#[tauri::command]
async fn toggle_favorite(state: State<'_, Db>, id: String) -> Result<bool, String> {
    database::toggle_favorite(&state.pool, &id).await.map_err(err)
}

/// Opens a native "choose file" window and returns the chosen program's path.
#[tauri::command]
async fn pick_executable() -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Programs", &["exe"])
            .set_title("Choose the game's program")
            .pick_file()
    })
    .await
    .map_err(err)?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

fn fnv(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// Adds a game you installed yourself. `sgdb_id` remembers which SteamGridDB entry
/// you confirmed, so its cover and art come from the right game.
#[tauri::command]
async fn add_local_game(
    state: State<'_, Db>,
    title: String,
    exe: String,
    sgdb_id: Option<u64>,
) -> Result<Game, String> {
    let path = Path::new(&exe);
    if !path.is_file() {
        return Err("That file does not exist.".into());
    }
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("Give the game a name.".into());
    }
    let id = format!("local:{:016x}", fnv(&exe.to_lowercase()));
    let dir = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    database::add_local(&state.pool, &id, &title, &exe, &dir)
        .await
        .map_err(err)?;
    if let Some(s) = sgdb_id {
        let _ = database::cache_put(&state.pool, &format!("sgdbid:{id}"), &s.to_string()).await;
    }
    identification::link_all(&state.pool).await.map_err(err)?;
    database::get_game(&state.pool, &id).await.map_err(err)
}

/// Removes a game that is not installed (or one added by hand) from the library.
#[tauri::command]
async fn remove_game(state: State<'_, Db>, id: String) -> Result<(), String> {
    database::remove_game(&state.pool, &id).await.map_err(err)
}

/// Removes every game that is marked not installed. Returns how many.
#[tauri::command]
async fn remove_uninstalled(state: State<'_, Db>) -> Result<u64, String> {
    database::remove_uninstalled(&state.pool).await.map_err(err)
}

/// Hands a link like steam://rungameid/123 to Windows, which opens the right program.
fn open_uri(uri: &str) -> Result<(), String> {
    #[cfg(windows)]
    let result = Command::new("explorer").arg(uri).spawn();
    #[cfg(not(windows))]
    let result = Command::new("xdg-open").arg(uri).spawn();
    result.map(|_| ()).map_err(err)
}

#[tauri::command]
async fn launch_game(state: State<'_, Db>, id: String) -> Result<(), String> {
    let game = database::get_game(&state.pool, &id).await.map_err(err)?;
    if !game.installed {
        return Err("This game is not installed.".into());
    }

    match game.source.as_str() {
        "steam" => open_uri(&format!("steam://rungameid/{}", game.source_id))?,
        "epic" => open_uri(&format!(
            "com.epicgames.launcher://apps/{}?action=launch&silent=true",
            game.source_id
        ))?,
        _ => {
            // Started directly, so we can time the session until the game exits.
            if game.exe.is_empty() {
                return Err("Cinder could not find this game's executable.".into());
            }
            let exe = Path::new(&game.exe);
            let dir = exe.parent().unwrap_or(Path::new("."));
            let mut child = Command::new(exe).current_dir(dir).spawn().map_err(err)?;
            let started = database::now();
            let pool = state.pool.clone();
            let game_id = id.clone();
            tauri::async_runtime::spawn(async move {
                let _ = tauri::async_runtime::spawn_blocking(move || child.wait()).await;
                let secs = database::now() - started;
                let _ = database::add_playtime(&pool, &game_id, secs).await;
            });
        }
    }

    database::mark_played(&state.pool, &id, database::now())
        .await
        .map_err(err)
}

// ---------- Local profile and device ----------

#[tauri::command]
async fn get_profile(state: State<'_, Db>) -> Result<database::LocalProfile, String> {
    database::get_profile(&state.pool).await.map_err(err)
}

#[tauri::command]
async fn save_profile(
    state: State<'_, Db>,
    display_name: String,
    bio: String,
    accent_color: String,
) -> Result<database::LocalProfile, String> {
    database::save_profile(&state.pool, &display_name, &bio, &accent_color)
        .await
        .map_err(err)
}

#[tauri::command]
async fn get_device(state: State<'_, Db>) -> Result<database::Device, String> {
    database::ensure_device(&state.pool).await.map_err(err)
}

// ---------- Steam store data ----------

async fn fetch_app_details(app_id: u64) -> Option<steam::Details> {
    let id = app_id.to_string();
    let root = steam::get_json(
        "https://store.steampowered.com/api/appdetails",
        &[("appids", id.as_str()), ("l", "english")],
    )
    .await
    .ok()?;
    steam::parse_details(app_id, &root, None)
}

fn names_match(a: &str, b: &str) -> bool {
    let (a, b) = (steam::normalize(a), steam::normalize(b));
    !a.is_empty() && !b.is_empty() && (a == b || a.starts_with(&b) || b.starts_with(&a))
}

/// Steam's featured lists mix in bundles, DLC, and hardware. Keep only real games:
/// each entry is checked against Steam's own record of that id, which must be a
/// "game" with the same name. Shop titles are shown without "Ultimate Edition" etc.
async fn only_games(caps: Vec<steam::Capsule>, take: usize) -> Vec<steam::Capsule> {
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    let candidates: Vec<steam::Capsule> = caps
        .into_iter()
        .filter(|c| {
            !steam::is_noise(&c.name) && ids.insert(c.id) && names.insert(steam::normalize(&c.name))
        })
        .take(take * 2)
        .collect();

    let mut valid: Vec<steam::Capsule> = Vec::new();
    for chunk in candidates.chunks(6) {
        let handles: Vec<_> = chunk
            .iter()
            .cloned()
            .map(|c| {
                tauri::async_runtime::spawn(async move {
                    let d = fetch_app_details(c.id).await?;
                    if d.kind == "game" && names_match(&d.name, &c.name) {
                        Some(c)
                    } else {
                        None
                    }
                })
            })
            .collect();
        for h in handles {
            if let Ok(Some(c)) = h.await {
                valid.push(c);
            }
        }
    }

    let mut seen = HashSet::new();
    valid
        .into_iter()
        .filter_map(|mut c| {
            let clean = steam::clean_title(&c.name);
            if !seen.insert(steam::normalize(&clean)) {
                return None;
            }
            c.name = clean;
            Some(c)
        })
        .take(take)
        .collect()
}

#[tauri::command]
async fn steam_details(state: State<'_, Db>, app_id: u64) -> Result<steam::Details, String> {
    let key = format!("details:{app_id}");
    let cached = database::cache_get(&state.pool, &key, 7 * DAY).await;
    if let Some(hit) = cached {
        if let Ok(d) = serde_json::from_str::<steam::Details>(&hit) {
            return Ok(d);
        }
    }

    let id = app_id.to_string();
    let root = steam::get_json(
        "https://store.steampowered.com/api/appdetails",
        &[("appids", id.as_str()), ("l", "english")],
    )
    .await;
    let reviews = steam::get_json(
        &format!("https://store.steampowered.com/appreviews/{app_id}"),
        &[
            ("json", "1"),
            ("language", "all"),
            ("purchase_type", "all"),
            ("num_per_page", "0"),
        ],
    )
    .await
    .ok();

    let root = match root {
        Ok(r) => r,
        Err(e) => {
            // Offline or rate limited: fall back to an older saved copy if there is one.
            if let Some(old) = database::cache_get(&state.pool, &key, i64::MAX).await {
                if let Ok(d) = serde_json::from_str::<steam::Details>(&old) {
                    return Ok(d);
                }
            }
            return Err(e);
        }
    };

    let details = steam::parse_details(app_id, &root, reviews.as_ref())
        .ok_or("Steam has no store page for this game.")?;
    let _ = database::cache_put(&state.pool, &key, &serde_json::to_string(&details).map_err(err)?).await;
    Ok(details)
}

/// Steam's own store lists ("New & Trending", "Top Sellers", ...), games only.
/// Returns app ids in the order Steam ranks them.
async fn ids_for(filter: &str) -> Vec<u64> {
    let base = [
        ("query", ""),
        ("start", "0"),
        ("count", "50"),
        ("filter", filter),
        ("category1", "998"),
        ("cc", "us"),
        ("l", "english"),
    ];
    for extra in [("infinite", "1"), ("json", "1")] {
        let mut q: Vec<(&str, &str)> = base.to_vec();
        q.push(extra);
        if let Ok(text) = steam::get_text("https://store.steampowered.com/search/results/", &q).await {
            let ids = steam::extract_ids(&text);
            if !ids.is_empty() {
                return ids;
            }
        }
    }
    Vec::new()
}

/// Checks each id against Steam's own record: it must be a game, not adult-only,
/// and not a soundtrack or demo. Keeps Steam's ranking order.
async fn games_from_ids(ids: Vec<u64>, take: usize) -> Vec<steam::Capsule> {
    let candidates: Vec<u64> = ids.into_iter().take(take * 2).collect();
    let mut found: Vec<steam::Details> = Vec::new();
    for chunk in candidates.chunks(6) {
        let handles: Vec<_> = chunk
            .iter()
            .copied()
            .map(|id| tauri::async_runtime::spawn(async move { fetch_app_details(id).await }))
            .collect();
        for h in handles {
            if let Ok(Some(d)) = h.await {
                if d.kind == "game" && !d.mature && !steam::is_noise(&d.name) {
                    found.push(d);
                }
            }
        }
    }
    let mut seen = HashSet::new();
    found
        .into_iter()
        .filter_map(|d| {
            let name = steam::clean_title(&d.name);
            if !seen.insert(steam::normalize(&name)) {
                return None;
            }
            let header = if d.header_image.is_empty() {
                steam::header_url(d.app_id)
            } else {
                d.header_image.clone()
            };
            Some(steam::Capsule { id: d.app_id, name, header })
        })
        .take(take)
        .collect()
}

async fn list_games(filter: &'static str, take: usize) -> Vec<steam::Capsule> {
    let ids = ids_for(filter).await;
    games_from_ids(ids, take).await
}

#[tauri::command]
async fn steam_featured(state: State<'_, Db>) -> Result<steam::Featured, String> {
    let key = "featured:v3".to_string();
    let cached = database::cache_get(&state.pool, &key, 6 * HOUR).await;
    if let Some(hit) = cached {
        if let Ok(f) = serde_json::from_str::<steam::Featured>(&hit) {
            return Ok(f);
        }
    }

    // The four lists load side by side.
    let a = tauri::async_runtime::spawn(list_games("popularnew", 12));
    let b = tauri::async_runtime::spawn(list_games("topsellers", 12));
    let c = tauri::async_runtime::spawn(list_games("specials", 12));
    let d = tauri::async_runtime::spawn(list_games("popularcomingsoon", 12));
    let mut featured = steam::Featured {
        new_popular: a.await.unwrap_or_default(),
        top_sellers: b.await.unwrap_or_default(),
        on_sale: c.await.unwrap_or_default(),
        upcoming: d.await.unwrap_or_default(),
    };

    // If Steam's store search did not answer, fall back to the older featured feed.
    if featured.new_popular.is_empty()
        || featured.top_sellers.is_empty()
        || featured.on_sale.is_empty()
        || featured.upcoming.is_empty()
    {
        if let Ok(root) = steam::get_json(
            "https://store.steampowered.com/api/featuredcategories/",
            &[("cc", "us"), ("l", "english")],
        )
        .await
        {
            let fb = steam::parse_featured(&root);
            if featured.new_popular.is_empty() {
                featured.new_popular = only_games(fb.new_popular, 12).await;
            }
            if featured.top_sellers.is_empty() {
                featured.top_sellers = only_games(fb.top_sellers, 12).await;
            }
            if featured.on_sale.is_empty() {
                featured.on_sale = only_games(fb.on_sale, 12).await;
            }
            if featured.upcoming.is_empty() {
                featured.upcoming = only_games(fb.upcoming, 12).await;
            }
        }
    }

    let all_empty = featured.new_popular.is_empty()
        && featured.top_sellers.is_empty()
        && featured.on_sale.is_empty()
        && featured.upcoming.is_empty();
    if all_empty {
        // Offline: use an older saved copy if there is one.
        if let Some(old) = database::cache_get(&state.pool, &key, i64::MAX).await {
            if let Ok(f) = serde_json::from_str::<steam::Featured>(&old) {
                return Ok(f);
            }
        }
        return Err("Steam did not respond. Check your connection.".into());
    }
    let _ = database::cache_put(&state.pool, &key, &serde_json::to_string(&featured).map_err(err)?).await;
    Ok(featured)
}

#[tauri::command]
async fn steam_search(term: String) -> Result<Vec<steam::Capsule>, String> {
    let term = term.trim().to_string();
    if term.chars().count() < 2 {
        return Ok(Vec::new());
    }
    let root = steam::get_json(
        "https://store.steampowered.com/api/storesearch/",
        &[("term", term.as_str()), ("l", "english"), ("cc", "US")],
    )
    .await?;
    let mut seen = HashSet::new();
    Ok(steam::parse_search(&root)
        .into_iter()
        .filter(|c| !steam::is_noise(&c.name))
        .filter_map(|mut c| {
            let clean = steam::clean_title(&c.name);
            if !seen.insert(steam::normalize(&clean)) {
                return None;
            }
            c.name = clean;
            Some(c)
        })
        .collect())
}

/// Finds the Steam page for a game from another store, by exact title match.
/// The answer (including "no match") is remembered for 30 days.
#[tauri::command]
async fn find_steam_app(state: State<'_, Db>, title: String) -> Result<Option<u64>, String> {
    let norm = steam::normalize(&title);
    if norm.is_empty() {
        return Ok(None);
    }
    let key = format!("resolve:{norm}");
    let cached = database::cache_get(&state.pool, &key, 30 * DAY).await;
    if let Some(hit) = cached {
        return Ok(hit.parse::<u64>().ok().filter(|n| *n > 0));
    }

    let root = steam::get_json(
        "https://store.steampowered.com/api/storesearch/",
        &[("term", title.as_str()), ("l", "english"), ("cc", "US")],
    )
    .await?;
    let found = steam::parse_search(&root)
        .into_iter()
        .find(|c| steam::normalize(&c.name) == norm)
        .map(|c| c.id);

    let _ = database::cache_put(&state.pool, &key, &found.unwrap_or(0).to_string()).await;
    Ok(found)
}

#[tauri::command]
fn open_store_page(app_id: u64) -> Result<(), String> {
    open_uri(&format!("https://store.steampowered.com/app/{app_id}"))
}

// ---------- SteamGridDB ----------

#[tauri::command]
async fn sgdb_search(api_key: String, term: String) -> Result<Vec<sgdb::SgdbGame>, String> {
    if api_key.trim().is_empty() || term.trim().chars().count() < 2 {
        return Ok(Vec::new());
    }
    sgdb::search(api_key.trim(), term.trim()).await
}

/// Cover, hero, logo, and icon for one game. Saved for 30 days.
#[tauri::command]
async fn sgdb_assets(
    state: State<'_, Db>,
    api_key: String,
    game_id: String,
    title: String,
    steam_app_id: Option<u64>,
) -> Result<sgdb::SgdbAssets, String> {
    let key = format!("sgdb4:{game_id}");
    let cached = database::cache_get(&state.pool, &key, 30 * DAY).await;
    let known_id = database::cache_get(&state.pool, &format!("sgdbid:{game_id}"), i64::MAX)
        .await
        .and_then(|s| s.parse::<u64>().ok());
    if let Some(hit) = cached {
        if let Ok(a) = serde_json::from_str::<sgdb::SgdbAssets>(&hit) {
            return Ok(a);
        }
    }

    let local_icon = steam_app_id
        .and_then(|id| scan::steam_icon_file(&id.to_string()))
        .and_then(|p| std::fs::read(p).ok());
    let assets = sgdb::assets(api_key.trim(), &title, steam_app_id, known_id, local_icon).await?;
    let _ = database::cache_put(&state.pool, &key, &serde_json::to_string(&assets).map_err(err)?).await;
    Ok(assets)
}

// ---------- Picture analysis ----------

/// Accent color and lightness of a picture (saved permanently after the first look).
#[tauri::command]
async fn image_stats(state: State<'_, Db>, url: String) -> Result<imgstats::ImageStats, String> {
    let key = format!("stats:{:016x}", fnv(&url));
    let cached = database::cache_get(&state.pool, &key, i64::MAX).await;
    if let Some(hit) = cached {
        if let Ok(st) = serde_json::from_str::<imgstats::ImageStats>(&hit) {
            return Ok(st);
        }
    }
    let bytes = imgstats::fetch_bytes(&url).await?;
    let stats = tauri::async_runtime::spawn_blocking(move || imgstats::analyze(&bytes))
        .await
        .map_err(err)?
        .ok_or("Could not read that picture.")?;
    let _ = database::cache_put(&state.pool, &key, &serde_json::to_string(&stats).map_err(err)?).await;
    Ok(stats)
}

/// Portrait cover for a shop game from SteamGridDB (saved for 30 days; "" = none found).
#[tauri::command]
async fn sgdb_cover(
    state: State<'_, Db>,
    api_key: String,
    app_id: u64,
    title: String,
) -> Result<Option<String>, String> {
    let key = format!("sgdbcover2:{app_id}");
    let cached = database::cache_get(&state.pool, &key, 30 * DAY).await;
    if let Some(hit) = cached {
        return Ok(if hit.is_empty() { None } else { Some(hit) });
    }
    let found = sgdb::cover(api_key.trim(), &title, Some(app_id)).await?;
    let _ = database::cache_put(&state.pool, &key, found.as_deref().unwrap_or("")).await;
    Ok(found)
}

/// Of several candidate hero pictures, the one that looks fullest (least empty space).
/// The answer is saved, so each game is only judged once.
#[tauri::command]
async fn best_hero(state: State<'_, Db>, urls: Vec<String>) -> Result<Option<String>, String> {
    if urls.is_empty() {
        return Ok(None);
    }
    let key = format!("hero2:{:016x}", fnv(&urls.join("|")));
    let cached = database::cache_get(&state.pool, &key, i64::MAX).await;
    if let Some(hit) = cached {
        return Ok(if hit.is_empty() { None } else { Some(hit) });
    }

    let mut best: Option<(f32, String)> = None;
    for u in urls {
        let Ok(bytes) = imgstats::fetch_bytes(&u).await else {
            continue;
        };
        let score = tauri::async_runtime::spawn_blocking(move || imgstats::emptiness(&bytes))
            .await
            .ok()
            .flatten();
        if let Some(s) = score {
            if best.as_ref().map_or(true, |(b, _)| s < *b) {
                best = Some((s, u.clone()));
            }
        }
    }
    let chosen = best.map(|(_, u)| u);
    let _ = database::cache_put(&state.pool, &key, chosen.as_deref().unwrap_or("")).await;
    Ok(chosen)
}

// ---------- Steam's official image addresses and local icons ----------

/// Official image addresses for several games at once (saved for 7 days).
#[tauri::command]
async fn steam_assets(
    state: State<'_, Db>,
    app_ids: Vec<u64>,
) -> Result<HashMap<u64, steam::SteamAssets>, String> {
    let mut out: HashMap<u64, steam::SteamAssets> = HashMap::new();
    let mut missing: Vec<u64> = Vec::new();
    for id in &app_ids {
        let hit = database::cache_get(&state.pool, &format!("sassets:{id}"), 7 * DAY)
            .await
            .and_then(|j| serde_json::from_str::<steam::SteamAssets>(&j).ok());
        match hit {
            Some(a) => {
                out.insert(*id, a);
            }
            None => missing.push(*id),
        }
    }
    for chunk in missing.chunks(40) {
        let ids: Vec<serde_json::Value> = chunk.iter().map(|id| serde_json::json!({ "appid": id })).collect();
        let input = serde_json::json!({
            "ids": ids,
            "context": { "language": "english", "country_code": "US", "steam_realm": 1 },
            "data_request": { "include_assets": true }
        })
        .to_string();
        let root = steam::get_json(
            "https://api.steampowered.com/IStoreBrowseService/GetItems/v1",
            &[("input_json", input.as_str())],
        )
        .await;
        let Ok(root) = root else {
            continue;
        };
        let parsed = steam::parse_assets(&root);
        for id in chunk {
            let a = parsed.get(id).cloned().unwrap_or_default();
            let _ = database::cache_put(
                &state.pool,
                &format!("sassets:{id}"),
                &serde_json::to_string(&a).map_err(err)?,
            )
            .await;
            out.insert(*id, a);
        }
    }
    Ok(out)
}

/// The small icon Steam shows in its own library list, enlarged smoothly.
#[tauri::command]
fn steam_local_icon(app_id: u64) -> Result<Option<String>, String> {
    let Some(path) = scan::steam_icon_file(&app_id.to_string()) else {
        return Ok(None);
    };
    let bytes = std::fs::read(path).map_err(err)?;
    Ok(imgstats::upscale_data_url(&bytes))
}

// ---------- IGDB (games from every store) ----------

fn igdb_creds(id: &str, secret: &str) -> Result<(String, String), String> {
    let (id, secret) = (id.trim(), secret.trim());
    if id.is_empty() || secret.is_empty() {
        return Err("Add your IGDB (Twitch) Client ID and Secret in Settings > Integrations.".into());
    }
    Ok((id.to_string(), secret.to_string()))
}

#[tauri::command]
async fn igdb_check(client_id: String, client_secret: String) -> Result<(), String> {
    let (id, secret) = igdb_creds(&client_id, &client_secret)?;
    igdb::check(&id, &secret).await
}

/// Ranked lists for the Catalogue (saved for 6 hours).
#[tauri::command]
async fn igdb_lists(
    state: State<'_, Db>,
    client_id: String,
    client_secret: String,
) -> Result<igdb::IgdbLists, String> {
    let (id, secret) = igdb_creds(&client_id, &client_secret)?;
    let key = "igdb:lists:v1".to_string();
    if let Some(hit) = database::cache_get(&state.pool, &key, 6 * HOUR).await {
        if let Ok(l) = serde_json::from_str::<igdb::IgdbLists>(&hit) {
            return Ok(l);
        }
    }
    match igdb::lists(&id, &secret, database::now()).await {
        Ok(lists) => {
            let _ = database::cache_put(&state.pool, &key, &serde_json::to_string(&lists).map_err(err)?).await;
            Ok(lists)
        }
        Err(e) => {
            // Offline or rate limited: an older saved copy is better than nothing.
            if let Some(old) = database::cache_get(&state.pool, &key, i64::MAX).await {
                if let Ok(l) = serde_json::from_str::<igdb::IgdbLists>(&old) {
                    return Ok(l);
                }
            }
            Err(e)
        }
    }
}

#[tauri::command]
async fn igdb_search(
    client_id: String,
    client_secret: String,
    term: String,
) -> Result<Vec<igdb::IgdbCard>, String> {
    let (id, secret) = igdb_creds(&client_id, &client_secret)?;
    igdb::search(&id, &secret, &term).await
}

async fn igdb_game_cached(
    pool: &database::Pool,
    id: &str,
    secret: &str,
    igdb_id: u64,
) -> Result<igdb::IgdbGame, String> {
    let key = format!("igdb:game:{igdb_id}");
    if let Some(hit) = database::cache_get(pool, &key, 7 * DAY).await {
        if let Ok(g) = serde_json::from_str::<igdb::IgdbGame>(&hit) {
            return Ok(g);
        }
    }
    let game = igdb::game(id, secret, igdb_id).await?;
    let _ = database::cache_put(pool, &key, &serde_json::to_string(&game).map_err(err)?).await;
    Ok(game)
}

#[tauri::command]
async fn igdb_game(
    state: State<'_, Db>,
    client_id: String,
    client_secret: String,
    igdb_id: u64,
) -> Result<igdb::IgdbGame, String> {
    let (id, secret) = igdb_creds(&client_id, &client_secret)?;
    igdb_game_cached(&state.pool, &id, &secret, igdb_id).await
}

/// Pictures for one library game, found by its title (saved for 30 days; none found is saved too).
#[tauri::command]
async fn igdb_art(
    state: State<'_, Db>,
    client_id: String,
    client_secret: String,
    game_id: String,
    title: String,
) -> Result<Option<igdb::IgdbArt>, String> {
    let (id, secret) = igdb_creds(&client_id, &client_secret)?;
    let key = format!("igdbart:{game_id}");
    if let Some(hit) = database::cache_get(&state.pool, &key, 30 * DAY).await {
        if hit.is_empty() {
            return Ok(None);
        }
        if let Ok(a) = serde_json::from_str::<igdb::IgdbArt>(&hit) {
            return Ok(Some(a));
        }
    }

    let resolve_key = format!("igdbid:{}", steam::normalize(&title));
    let known = database::cache_get(&state.pool, &resolve_key, 30 * DAY)
        .await
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|n| *n > 0);
    let igdb_id = match known {
        Some(n) => Some(n),
        None => {
            let found = igdb::resolve(&id, &secret, &title).await?;
            let _ = database::cache_put(&state.pool, &resolve_key, &found.unwrap_or(0).to_string()).await;
            found
        }
    };
    let Some(igdb_id) = igdb_id else {
        let _ = database::cache_put(&state.pool, &key, "").await;
        return Ok(None);
    };
    let game = igdb_game_cached(&state.pool, &id, &secret, igdb_id).await?;
    let art = igdb::art_from(&game);
    let _ = database::cache_put(&state.pool, &key, &serde_json::to_string(&art).map_err(err)?).await;
    Ok(Some(art))
}

/// Opens a store page or a Steam install link. Only known stores are allowed.
#[tauri::command]
fn open_store_link(url: String) -> Result<(), String> {
    let allowed = if let Some(rest) = url.strip_prefix("steam://install/") {
        !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit())
    } else if let Ok(u) = reqwest::Url::parse(&url) {
        u.scheme() == "https"
            && u.host_str()
                .map(|h| {
                    matches!(
                        h,
                        "store.steampowered.com"
                            | "store.epicgames.com"
                            | "www.epicgames.com"
                            | "www.gog.com"
                            | "gog.com"
                    ) || h.ends_with(".itch.io")
                        || h == "itch.io"
                })
                .unwrap_or(false)
    } else {
        false
    };
    if !allowed {
        return Err("That link is not a known game store.".into());
    }
    open_uri(&url)
}

// ---------- Profile pictures ----------

/// Native "choose a picture" window. Returns the picture (shrunk to 1600px) for the cropper.
#[tauri::command]
async fn pick_image() -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Pictures", &["png", "jpg", "jpeg", "webp"])
            .set_title("Choose a picture")
            .pick_file()
    })
    .await
    .map_err(err)?;
    let Some(path) = picked else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || imgstats::load_picture(&path))
        .await
        .map_err(err)?
        .map(Some)
}

fn picture_file(state: &Db, kind: &str) -> Result<std::path::PathBuf, String> {
    if kind != "avatar" && kind != "banner" {
        return Err("Unknown picture type.".into());
    }
    Ok(state.data_dir.join("profile").join(format!("{kind}.png")))
}

/// Saves the cropped picture (a PNG from the cropper) as the avatar or banner.
#[tauri::command]
async fn save_profile_image(
    state: State<'_, Db>,
    kind: String,
    data_url: String,
) -> Result<database::LocalProfile, String> {
    let file = picture_file(&state, &kind)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || imgstats::decode_png_data_url(&data_url))
        .await
        .map_err(err)??;
    let dir = file.parent().ok_or("Bad picture folder.")?;
    std::fs::create_dir_all(dir).map_err(err)?;
    // Write to a temporary file first, then swap it in, so a crash never leaves half a picture.
    let tmp = file.with_extension("png.tmp");
    std::fs::write(&tmp, &bytes).map_err(err)?;
    std::fs::rename(&tmp, &file).map_err(err)?;
    let path = file.to_string_lossy().to_string();
    database::set_image_path(&state.pool, &kind, Some(path.as_str()))
        .await
        .map_err(err)
}

/// The saved avatar or banner as a data: address, or None if there is none.
#[tauri::command]
async fn get_profile_image(state: State<'_, Db>, kind: String) -> Result<Option<String>, String> {
    use base64::Engine;
    let file = picture_file(&state, &kind)?;
    match std::fs::read(&file) {
        Ok(bytes) => Ok(Some(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
async fn clear_profile_image(state: State<'_, Db>, kind: String) -> Result<database::LocalProfile, String> {
    let file = picture_file(&state, &kind)?;
    let _ = std::fs::remove_file(&file);
    database::set_image_path(&state.pool, &kind, None).await.map_err(err)
}

#[tauri::command]
async fn set_use_avatar_as_banner(state: State<'_, Db>, value: bool) -> Result<database::LocalProfile, String> {
    database::set_use_avatar_as_banner(&state.pool, value).await.map_err(err)
}

// ---------- Game saves (through Ludusavi) ----------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SavesStatus {
    installed: bool,
    tool_path: Option<String>,
    version: Option<String>,
    dir: String,
}

/// Where backups go: the folder chosen in Settings, or "Documents/Cinder Saves".
async fn saves_dir(state: &Db) -> Result<std::path::PathBuf, String> {
    if let Some(d) = database::get_setting(&state.pool, "saves_dir").await.map_err(err)? {
        if !d.trim().is_empty() {
            return Ok(std::path::PathBuf::from(d));
        }
    }
    #[cfg(windows)]
    {
        if let Ok(home) = std::env::var("USERPROFILE") {
            return Ok(std::path::PathBuf::from(home).join("Documents").join("Cinder Saves"));
        }
    }
    Ok(state.data_dir.join("saves"))
}

async fn saves_status_for(state: &Db) -> Result<SavesStatus, String> {
    let saved = database::get_setting(&state.pool, "ludusavi_path").await.map_err(err)?;
    let found = tauri::async_runtime::spawn_blocking(move || ludusavi::locate(saved.as_deref()))
        .await
        .map_err(err)?;
    let dir = saves_dir(state).await?.to_string_lossy().to_string();
    Ok(SavesStatus {
        installed: found.is_some(),
        tool_path: found.as_ref().map(|f| f.0.clone()),
        version: found.map(|f| f.1),
        dir,
    })
}

#[tauri::command]
async fn saves_status(state: State<'_, Db>) -> Result<SavesStatus, String> {
    saves_status_for(&state).await
}

/// Choose the folder that holds your save backups (put it inside OneDrive, Dropbox, or
/// Google Drive to have saves follow you to other PCs).
#[tauri::command]
async fn saves_pick_dir(state: State<'_, Db>) -> Result<SavesStatus, String> {
    let picked = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new().set_title("Choose the saves backup folder").pick_folder()
    })
    .await
    .map_err(err)?;
    if let Some(p) = picked {
        database::set_setting(&state.pool, "saves_dir", &p.to_string_lossy())
            .await
            .map_err(err)?;
    }
    saves_status_for(&state).await
}

/// Point Cinder at ludusavi.exe when it is not on the PATH.
#[tauri::command]
async fn saves_pick_tool(state: State<'_, Db>) -> Result<SavesStatus, String> {
    let picked = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Ludusavi", &["exe"])
            .set_title("Choose ludusavi.exe")
            .pick_file()
    })
    .await
    .map_err(err)?;
    if let Some(p) = picked {
        let check = p.clone();
        let ok = tauri::async_runtime::spawn_blocking(move || ludusavi::version(&check).is_some())
            .await
            .map_err(err)?;
        if !ok {
            return Err("That file does not look like Ludusavi.".into());
        }
        database::set_setting(&state.pool, "ludusavi_path", &p.to_string_lossy())
            .await
            .map_err(err)?;
    }
    saves_status_for(&state).await
}

/// action: "scan", "backup", "restore_preview", or "restore".
#[tauri::command]
async fn saves_run(state: State<'_, Db>, game_id: String, action: String) -> Result<ludusavi::SavesRun, String> {
    let game = database::get_game(&state.pool, &game_id).await.map_err(err)?;
    let saved = database::get_setting(&state.pool, "ludusavi_path").await.map_err(err)?;
    let located = tauri::async_runtime::spawn_blocking(move || ludusavi::locate(saved.as_deref()))
        .await
        .map_err(err)?;
    let Some((tool, _)) = located else {
        return Err("Ludusavi was not found. Set it up in Settings > Saves.".into());
    };
    let dir = saves_dir(&state).await?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    let config = state.data_dir.join("ludusavi-config");
    let pre = state.data_dir.join("saves-pre-restore");
    let steam_id = (game.source == "steam").then(|| game.source_id.clone());
    let title = game.title.clone();
    tauri::async_runtime::spawn_blocking(move || {
        ludusavi::perform(Path::new(&tool), &config, &dir, &pre, &title, steam_id.as_deref(), &action)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
fn update_status(app: tauri::AppHandle) -> updater::UpdateStatus {
    updater::status(&app)
}

#[tauri::command]
async fn update_check(
    app: tauri::AppHandle,
    pending: State<'_, updater::PendingUpdate>,
) -> Result<updater::UpdateInfo, String> {
    updater::check(&app, &pending).await
}

#[tauri::command]
async fn update_install(
    app: tauri::AppHandle,
    pending: State<'_, updater::PendingUpdate>,
) -> Result<(), String> {
    updater::install(&app, &pending).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Logs go to the console in development. No secrets are ever logged.
    tracing_subscriber::fmt::init();
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let pool = tauri::async_runtime::block_on(database::connect(&dir.join("library.db")))?;
            // Housekeeping that must never stop the app from starting.
            tauri::async_runtime::block_on(async {
                if let Err(e) = database::backup_if_due(&pool, &dir.join("backups")).await {
                    tracing::warn!("database backup skipped: {e}");
                }
                if let Err(e) = database::ensure_device(&pool).await {
                    tracing::warn!("device record not updated: {e}");
                }
                if let Err(e) = identification::link_all(&pool).await {
                    tracing::warn!("canonical game ids not updated: {e}");
                }
            });
            if updater::status(app.handle()).configured {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            app.manage(Db { pool, data_dir: dir.clone() });
            app.manage(updater::PendingUpdate::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_library,
            scan_library,
            launch_game,
            toggle_favorite,
            pick_executable,
            add_local_game,
            remove_game,
            steam_details,
            steam_featured,
            steam_search,
            find_steam_app,
            open_store_page,
            sgdb_search,
            sgdb_assets,
            sgdb_cover,
            image_stats,
            best_hero,
            steam_assets,
            steam_local_icon,
            get_profile,
            save_profile,
            get_device,
            remove_uninstalled,
            igdb_check,
            igdb_lists,
            igdb_search,
            igdb_game,
            igdb_art,
            open_store_link,
            pick_image,
            save_profile_image,
            get_profile_image,
            clear_profile_image,
            set_use_avatar_as_banner,
            saves_status,
            saves_pick_dir,
            saves_pick_tool,
            saves_run,
            update_status,
            update_check,
            update_install
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cinder");
}
