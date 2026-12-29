//! Finds games installed through Steam, Epic Games, and GOG.
//! Only reads files and registry keys that those launchers write themselves.

use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Found {
    pub source: &'static str, // "steam" | "epic" | "gog"
    pub source_id: String,
    pub title: String,
    pub install_dir: String,
    pub exe: String, // empty when the store client launches the game
    pub size_bytes: i64,
    pub last_played: i64, // unix seconds, 0 if unknown
    pub playtime_secs: i64, // lifetime playtime seconds, 0 if unknown
}

#[allow(dead_code)]
pub fn scan_all() -> Vec<Found> {
    scan_all_with_dirs(&[])
}

pub fn scan_all_with_dirs(extra_dirs: &[PathBuf]) -> Vec<Found> {
    let mut out = Vec::new();
    out.extend(scan_steam());
    out.extend(scan_epic());
    out.extend(scan_gog());
    out.extend(scan_riot());
    out.extend(scan_ubisoft());
    // Deduplicate by (source, source_id) in case a launcher writes both manifest + registry/dat.
    let mut seen = std::collections::HashSet::new();
    out.retain(|f| seen.insert((f.source, f.source_id.clone())));

    // Track normalized install folders already claimed by a launcher so standalone scan never duplicates them.
    let mut claimed_dirs: std::collections::HashSet<String> = out
        .iter()
        .filter(|f| !f.install_dir.trim().is_empty())
        .map(|f| norm_dir_key(&f.install_dir))
        .collect();

    for dir in extra_dirs {
        for f in scan_standalone_folder(dir, &claimed_dirs) {
            claimed_dirs.insert(norm_dir_key(&f.install_dir));
            out.push(f);
        }
    }
    out
}

fn norm_dir_key(p: &str) -> String {
    p.replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn is_helper_exe(name_lower: &str) -> bool {
    name_lower.starts_with("unins")
        || name_lower.starts_with("setup")
        || name_lower.starts_with("install")
        || name_lower.starts_with("vcredist")
        || name_lower.starts_with("dxsetup")
        || name_lower.starts_with("dxwebsetup")
        || name_lower.starts_with("dotnet")
        || name_lower.starts_with("oalinst")
        || name_lower.starts_with("quicksfv")
        || name_lower.starts_with("elevate")
        || name_lower.starts_with("cleaner")
        || name_lower.contains("crashhandler")
        || name_lower.contains("crashreport")
        || name_lower.contains("redist")
        || name_lower.contains("beservice")
        || name_lower.ends_with("_be.exe")
        || name_lower.starts_with("ueprereq")
        || name_lower.starts_with("unity")
}

fn is_skipped_subdir(name_lower: &str) -> bool {
    matches!(
        name_lower,
        "_redist" | "_commonredist" | "redist" | "directx" | "battleye" | "easyanticheat" | "support" | "resources" | "mono" | "monobleedingedge" | "engine"
    )
}

fn norm_tokens_simple(s: &str) -> String {
    s.to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

fn pick_best_game_exe(game_dir: &Path, folder_title: &str) -> Option<PathBuf> {
    let want = norm_tokens_simple(folder_title);
    let mut candidates: Vec<(usize, i32, u64, PathBuf)> = Vec::new();
    let mut stack: Vec<(usize, PathBuf)> = vec![(0, game_dir.to_path_buf())];

    while let Some((depth, cur)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&cur) else {
            continue;
        };
        for entry in rd.flatten() {
            let path = entry.path();
            let file_name = entry.file_name().to_string_lossy().to_string();
            let lower = file_name.to_ascii_lowercase();
            if path.is_dir() {
                if depth < 2 && !is_skipped_subdir(&lower) {
                    stack.push((depth + 1, path));
                }
                continue;
            }
            if !lower.ends_with(".exe") || is_helper_exe(&lower) {
                continue;
            }
            let stem = norm_tokens_simple(path.file_stem().and_then(|s| s.to_str()).unwrap_or(""));
            let name_score = if !want.is_empty() && stem == want {
                0
            } else if !want.is_empty() && (stem.contains(&want) || want.contains(&stem)) && stem.len() >= 4 {
                1
            } else if lower == "launcher.exe" {
                3
            } else {
                2
            };
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            candidates.push((depth, name_score, u64::MAX - size, path));
        }
    }
    candidates.sort_by_key(|(d, s, inv_sz, _)| (*s, *d, *inv_sz));
    candidates.into_iter().next().map(|(_, _, _, p)| p)
}

fn folder_hash_id(path: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in norm_dir_key(path).bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("scan_{h:016x}")
}

fn scan_standalone_folder(root: &Path, claimed: &std::collections::HashSet<String>) -> Vec<Found> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let dir_str = dir.to_string_lossy().to_string();
        if claimed.contains(&norm_dir_key(&dir_str)) {
            continue;
        }
        let raw_name = entry.file_name().to_string_lossy().to_string();
        if raw_name.starts_with('.') || is_skipped_subdir(&raw_name.to_ascii_lowercase()) {
            continue;
        }
        let Some(exe) = pick_best_game_exe(&dir, &raw_name) else {
            continue;
        };
        let title = raw_name
            .replace(['.', '_'], " ")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if title.is_empty() {
            continue;
        }
        out.push(Found {
            source: "local",
            source_id: folder_hash_id(&dir_str),
            title,
            install_dir: dir_str,
            exe: exe.to_string_lossy().to_string(),
            size_bytes: 0,
            last_played: 0,
            playtime_secs: 0,
        });
    }
    out
}

// ---------- Steam ----------

/// Steam's text files look like:  "key"<tabs>"value"
fn vdf_pair(line: &str) -> Option<(&str, &str)> {
    let parts: Vec<&str> = line.split('"').collect();
    if parts.len() >= 5 {
        Some((parts[1], parts[3]))
    } else {
        None
    }
}

fn steam_root() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Valve\\Steam") {
            if let Ok(p) = key.get_value::<String, _>("SteamPath") {
                let path = PathBuf::from(p);
                if path.exists() {
                    return Some(path);
                }
            }
        }
        let default = PathBuf::from(r"C:\Program Files (x86)\Steam");
        if default.exists() {
            return Some(default);
        }
    }
    None
}

fn steam_library_dirs(root: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![root.join("steamapps")];
    if let Ok(text) = fs::read_to_string(root.join("steamapps").join("libraryfolders.vdf")) {
        for line in text.lines() {
            if let Some(("path", v)) = vdf_pair(line) {
                let p = PathBuf::from(v.replace("\\\\", "\\")).join("steamapps");
                if p.exists() && !dirs.contains(&p) {
                    dirs.push(p);
                }
            }
        }
    }
    dirs
}

fn is_steam_tool(appid: &str, title: &str) -> bool {
    appid == "228980"
        || title.contains("Steamworks Common Redistributables")
        || title.starts_with("Proton")
        || title.starts_with("Steam Linux Runtime")
}

/// Extracts `{ appid -> playtime_secs }` from a Steam `localconfig.vdf` file.
pub fn parse_steam_playtimes(text: &str) -> std::collections::HashMap<String, i64> {
    let mut out = std::collections::HashMap::new();
    let mut stack: Vec<String> = Vec::new();
    let mut pending_key: Option<String> = None;

    for raw in text.lines() {
        let line = raw.trim();
        if line == "{" {
            stack.push(pending_key.take().unwrap_or_default());
            continue;
        }
        if line == "}" {
            stack.pop();
            pending_key = None;
            continue;
        }
        let parts: Vec<&str> = line.split('"').collect();
        if parts.len() == 3 {
            // Section header like `"460790"` before `{` on the next line.
            pending_key = Some(parts[1].to_string());
        } else if parts.len() >= 5 {
            let (k, v) = (parts[1], parts[3]);
            if k == "Playtime" {
                if let Some(appid) = stack.last().filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit())) {
                    if let Ok(mins) = v.parse::<i64>() {
                        if mins > 0 {
                            let secs = mins.saturating_mul(60);
                            out.entry(appid.clone())
                                .and_modify(|e| {
                                    if secs > *e {
                                        *e = secs;
                                    }
                                })
                                .or_insert(secs);
                        }
                    }
                }
            }
        }
    }
    out
}

/// Loads Steam playtime maps keyed by Steam32 account ID (`userdata/<id>/config/localconfig.vdf`).
fn load_steam_playtimes(root: &Path) -> std::collections::HashMap<String, std::collections::HashMap<String, i64>> {
    let mut by_account = std::collections::HashMap::new();
    let Ok(entries) = fs::read_dir(root.join("userdata")) else {
        return by_account;
    };
    for entry in entries.flatten() {
        let acc = entry.file_name().to_string_lossy().to_string();
        if !acc.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let cfg = entry.path().join("config").join("localconfig.vdf");
        if let Ok(text) = fs::read_to_string(cfg) {
            by_account.insert(acc, parse_steam_playtimes(&text));
        }
    }
    by_account
}

fn steam64_to_account32(steam64: &str) -> Option<String> {
    let id = steam64.trim().parse::<u64>().ok()?;
    const BASE: u64 = 76_561_197_960_265_728;
    (id > BASE).then(|| (id - BASE).to_string())
}

fn scan_steam() -> Vec<Found> {
    let Some(root) = steam_root() else {
        return Vec::new();
    };
    let playtimes = load_steam_playtimes(&root);
    let mut out = Vec::new();
    for steamapps in steam_library_dirs(&root) {
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !(name.starts_with("appmanifest_") && name.ends_with(".acf")) {
                continue;
            }
            let Ok(text) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let (mut appid, mut title, mut dir, mut owner) =
                (String::new(), String::new(), String::new(), String::new());
            let (mut size, mut last) = (0i64, 0i64);
            for line in text.lines() {
                if let Some((k, v)) = vdf_pair(line) {
                    match k {
                        "appid" => appid = v.to_string(),
                        "name" => title = v.to_string(),
                        "installdir" => dir = v.to_string(),
                        "LastOwner" => owner = v.to_string(),
                        "SizeOnDisk" => size = v.parse().unwrap_or(0),
                        "LastPlayed" => last = v.parse().unwrap_or(0),
                        _ => {}
                    }
                }
            }
            if appid.is_empty() || title.is_empty() || is_steam_tool(&appid, &title) {
                continue;
            }
            let playtime_secs = steam64_to_account32(&owner)
                .and_then(|acc| playtimes.get(&acc))
                .and_then(|m| m.get(&appid).copied())
                .unwrap_or_else(|| {
                    playtimes
                        .values()
                        .filter_map(|m| m.get(&appid).copied())
                        .max()
                        .unwrap_or(0)
                });
            out.push(Found {
                source: "steam",
                source_id: appid,
                title,
                install_dir: steamapps.join("common").join(dir).to_string_lossy().to_string(),
                exe: String::new(),
                size_bytes: size,
                last_played: last,
                playtime_secs,
            });
        }
    }
    out
}

// ---------- Epic Games ----------

fn epic_manifest_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(pd) = std::env::var("PROGRAMDATA") {
        let p = PathBuf::from(pd)
            .join("Epic")
            .join("EpicGamesLauncher")
            .join("Data")
            .join("Manifests");
        if p.is_dir() && !dirs.contains(&p) {
            dirs.push(p);
        }
    }
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
        if let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey("SOFTWARE\\WOW6432Node\\Epic Games\\EpicGamesLauncher")
        {
            if let Ok(app_data) = k.get_value::<String, _>("AppDataPath") {
                let p = PathBuf::from(app_data).join("Manifests");
                if p.is_dir() && !dirs.contains(&p) {
                    dirs.push(p);
                }
            }
        }
    }
    let fallback = PathBuf::from(r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests");
    if fallback.is_dir() && !dirs.contains(&fallback) {
        dirs.push(fallback);
    }
    dirs
}

fn parse_epic_manifest(v: &serde_json::Value) -> Option<Found> {
    let get = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let (app_name, title, location) = (get("AppName"), get("DisplayName"), get("InstallLocation"));
    if app_name.is_empty() || title.is_empty() {
        return None;
    }
    if v.get("bIsIncompleteInstall").and_then(|x| x.as_bool()).unwrap_or(false) {
        return None;
    }
    // Skip DLC/add-ons whose MainGameAppName points to a different base app.
    let main_app = get("MainGameAppName");
    if !main_app.is_empty() && main_app != app_name {
        return None;
    }
    // Skip pure Unreal Engine editor plugins / redistributables.
    let lower_title = title.to_ascii_lowercase();
    if lower_title.starts_with("unreal engine")
        || lower_title.contains("redistributable")
        || lower_title.contains("quixel bridge")
    {
        return None;
    }
    Some(Found {
        source: "epic",
        source_id: app_name,
        title,
        install_dir: location,
        exe: String::new(),
        size_bytes: v.get("InstallSize").and_then(|x| x.as_i64()).unwrap_or(0),
        last_played: 0,
        playtime_secs: 0,
    })
}

fn scan_epic() -> Vec<Found> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for dir in epic_manifest_dirs() {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if entry.path().extension().and_then(|e| e.to_str()) != Some("item") {
                continue;
            }
            let Ok(text) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else {
                continue;
            };
            if let Some(f) = parse_epic_manifest(&v) {
                if seen.insert(f.source_id.clone()) {
                    out.push(f);
                }
            }
        }
    }

    // Fallback: Epic's `LauncherInstalled.dat` (sometimes populated when manifests live on custom drives).
    let mut dat_paths = Vec::new();
    if let Ok(pd) = std::env::var("PROGRAMDATA") {
        dat_paths.push(
            PathBuf::from(pd)
                .join("Epic")
                .join("UnrealEngineLauncher")
                .join("LauncherInstalled.dat"),
        );
    }
    dat_paths.push(PathBuf::from(
        r"C:\ProgramData\Epic\UnrealEngineLauncher\LauncherInstalled.dat",
    ));
    for dat in dat_paths {
        let Ok(text) = fs::read_to_string(&dat) else {
            continue;
        };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        let Some(list) = v.get("InstallationList").and_then(|x| x.as_array()) else {
            continue;
        };
        for item in list {
            let app_name = item.get("AppName").and_then(|x| x.as_str()).unwrap_or("");
            let location = item.get("InstallLocation").and_then(|x| x.as_str()).unwrap_or("");
            if app_name.is_empty() || location.is_empty() || seen.contains(app_name) {
                continue;
            }
            if app_name.starts_with("UE_") || app_name.eq_ignore_ascii_case("FabPlugin") {
                continue;
            }
            let title = Path::new(location)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(app_name)
                .to_string();
            seen.insert(app_name.to_string());
            out.push(Found {
                source: "epic",
                source_id: app_name.to_string(),
                title,
                install_dir: location.to_string(),
                exe: String::new(),
                size_bytes: 0,
                last_played: 0,
                playtime_secs: 0,
            });
        }
    }

    out
}

// ---------- Riot Games (VALORANT, League of Legends, TFT, etc.) ----------

pub fn riot_client_exe() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(pd) = std::env::var("PROGRAMDATA") {
        candidates.push(PathBuf::from(pd).join("Riot Games").join("RiotClientInstalls.json"));
    }
    candidates.push(PathBuf::from(r"C:\ProgramData\Riot Games\RiotClientInstalls.json"));
    for json_path in candidates {
        let Ok(text) = fs::read_to_string(&json_path) else {
            continue;
        };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        for key in ["rc_default", "rc_live", "rc_beta"] {
            if let Some(s) = v.get(key).and_then(|x| x.as_str()) {
                let p = PathBuf::from(s);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    let fallback = PathBuf::from(r"C:\Riot Games\Riot Client\RiotClientServices.exe");
    fallback.is_file().then_some(fallback)
}

fn parse_riot_product_from_uninstall(cmd: &str) -> Option<String> {
    let marker = "--uninstall-product=";
    let rest = cmd.split(marker).nth(1)?;
    let product = rest.split_whitespace().next()?.trim_matches('"').trim();
    (!product.is_empty()).then(|| product.to_string())
}

#[cfg(windows)]
fn scan_riot() -> Vec<Found> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        RegKey,
    };
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let roots = [
        (HKEY_CURRENT_USER, "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall"),
        (HKEY_LOCAL_MACHINE, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"),
        (HKEY_LOCAL_MACHINE, "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall"),
    ];
    for (hive, sub) in roots {
        let Ok(uninstall) = RegKey::predef(hive).open_subkey(sub) else {
            continue;
        };
        for name in uninstall.enum_keys().flatten() {
            if !name.starts_with("Riot Game ") {
                continue;
            }
            let Ok(k) = uninstall.open_subkey(&name) else {
                continue;
            };
            let title: String = k.get_value("DisplayName").unwrap_or_default();
            let dir: String = k.get_value("InstallLocation").unwrap_or_default();
            let uninst: String = k.get_value("UninstallString").unwrap_or_default();
            if title.is_empty() || title.eq_ignore_ascii_case("Riot Client") {
                continue;
            }
            let product = parse_riot_product_from_uninstall(&uninst).unwrap_or_else(|| {
                name.trim_start_matches("Riot Game ")
                    .trim()
                    .to_ascii_lowercase()
                    .replace(' ', "_")
            });
            if !seen.insert(product.clone()) {
                continue;
            }
            out.push(Found {
                source: "riot",
                source_id: product,
                title,
                install_dir: dir,
                exe: String::new(),
                size_bytes: 0,
                last_played: 0,
                playtime_secs: 0,
            });
        }
    }
    out
}

#[cfg(not(windows))]
fn scan_riot() -> Vec<Found> {
    Vec::new()
}

// ---------- Ubisoft Connect ----------

#[cfg(windows)]
fn scan_ubisoft() -> Vec<Found> {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let Ok(installs) =
        RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs")
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for id in installs.enum_keys().flatten() {
        let Ok(k) = installs.open_subkey(&id) else {
            continue;
        };
        let dir: String = k.get_value("InstallDir").unwrap_or_default();
        let trimmed = dir.trim_end_matches(&['\\', '/'][..]);
        if trimmed.is_empty() || !Path::new(trimmed).exists() {
            continue;
        }
        let title = Path::new(trimmed)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(&id)
            .to_string();
        out.push(Found {
            source: "ubisoft",
            source_id: id,
            title,
            install_dir: trimmed.to_string(),
            exe: String::new(),
            size_bytes: 0,
            last_played: 0,
            playtime_secs: 0,
        });
    }
    out
}

#[cfg(not(windows))]
fn scan_ubisoft() -> Vec<Found> {
    Vec::new()
}

// ---------- GOG ----------

#[cfg(windows)]
fn scan_gog() -> Vec<Found> {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let Ok(games) =
        RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\WOW6432Node\\GOG.com\\Games")
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for id in games.enum_keys().flatten() {
        let Ok(k) = games.open_subkey(&id) else {
            continue;
        };
        let title: String = k.get_value("gameName").unwrap_or_default();
        let path: String = k.get_value("path").unwrap_or_default();
        let exe: String = k.get_value("exe").unwrap_or_default();
        if title.is_empty() {
            continue;
        }
        out.push(Found {
            source: "gog",
            source_id: id,
            title,
            install_dir: path,
            exe,
            size_bytes: 0,
            last_played: 0,
            playtime_secs: 0,
        });
    }
    out
}

#[cfg(not(windows))]
fn scan_gog() -> Vec<Found> {
    Vec::new()
}

// ---------- Steam's own icons ----------

/// The icon file is named by a 40-character hash, e.g. "<sha1>.jpg".
fn is_icon_name(name: &str) -> bool {
    name.len() == 44
        && name.ends_with(".jpg")
        && name.get(..40).map_or(false, |h| h.chars().all(|c| c.is_ascii_hexdigit()))
}

/// The small icon Steam shows in its own library list (kept in its local cache).
pub fn steam_icon_file(app_id: &str) -> Option<PathBuf> {
    let cache = steam_root()?.join("appcache").join("librarycache");
    let flat = cache.join(format!("{app_id}_icon.jpg"));
    if flat.is_file() {
        return Some(flat);
    }
    let dir = cache.join(app_id);
    for entry in fs::read_dir(&dir).ok()?.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Ok(inner) = fs::read_dir(&path) {
                for e in inner.flatten() {
                    if is_icon_name(&e.file_name().to_string_lossy()) {
                        return Some(e.path());
                    }
                }
            }
        } else if is_icon_name(&entry.file_name().to_string_lossy()) {
            return Some(path);
        }
    }
    None
}

/// Parses a Windows `.url` shortcut file for `(steam_app_id, icon_file_path)`.
pub fn parse_steam_url_shortcut(text: &str) -> Option<(String, PathBuf)> {
    let mut app_id: Option<String> = None;
    let mut icon_file: Option<PathBuf> = None;
    for line in text.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("URL=steam://rungameid/") {
            let digits = rest.trim();
            if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
                app_id = Some(digits.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("IconFile=") {
            let p = PathBuf::from(rest.trim());
            if p.extension()
                .and_then(|s| s.to_str())
                .map(|s| s.eq_ignore_ascii_case("ico"))
                .unwrap_or(false)
            {
                icon_file = Some(p);
            }
        }
    }
    Some((app_id?, icon_file?))
}

/// Exact 256x256 `.ico` path Steam itself recorded in Desktop / Start Menu `.url` shortcuts.
pub fn steam_shortcut_icon(app_id: &str) -> Option<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        dirs.push(
            PathBuf::from(appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join("Steam"),
        );
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        dirs.push(PathBuf::from(profile).join("Desktop"));
    }
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if !p
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.eq_ignore_ascii_case("url"))
                .unwrap_or(false)
            {
                continue;
            }
            let Ok(text) = fs::read_to_string(&p) else {
                continue;
            };
            if let Some((id, icon)) = parse_steam_url_shortcut(&text) {
                if id == app_id && icon.is_file() {
                    return Some(icon);
                }
            }
        }
    }
    None
}

/// Official high-resolution `.ico` files (up to 256x256) Steam stores in `steam/games/`.
pub fn steam_ico_files() -> Vec<PathBuf> {
    let Some(dir) = steam_root().map(|r| r.join("steam").join("games")) else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .and_then(|s| s.to_str())
                .map(|s| s.eq_ignore_ascii_case("ico"))
                .unwrap_or(false)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_steam_url_shortcut_icon() {
        let sample = "[InternetShortcut]\r\nURL=steam://rungameid/3240220\r\nIconFile=C:\\Program Files (x86)\\Steam\\steam\\games\\06b52e09.ico\r\n";
        let (id, icon) = parse_steam_url_shortcut(sample).unwrap();
        assert_eq!(id, "3240220");
        assert!(icon.to_string_lossy().ends_with("06b52e09.ico"));
        assert!(parse_steam_url_shortcut("URL=https://example.com\nIconFile=a.exe").is_none());
    }

    #[test]
    fn parses_epic_manifest_without_strict_category_drop() {
        let m = serde_json::json!({
            "AppName": "Sugar",
            "DisplayName": "Rocket League",
            "InstallLocation": "D:\\Epic\\RocketLeague",
            "AppCategories": ["public", "applications"],
            "MainGameAppName": "Sugar",
            "bIsIncompleteInstall": false,
            "InstallSize": 32000000000i64
        });
        let f = parse_epic_manifest(&m).expect("must accept valid Epic game even without 'games' category");
        assert_eq!(f.title, "Rocket League");
        assert_eq!(f.source, "epic");

        let dlc = serde_json::json!({
            "AppName": "DLC1",
            "DisplayName": "Bonus Pack",
            "InstallLocation": "D:\\Epic\\DLC1",
            "MainGameAppName": "Sugar"
        });
        assert!(parse_epic_manifest(&dlc).is_none());
    }

    #[test]
    fn parses_riot_product_from_uninstall_command() {
        let cmd = r#""C:\Riot Games\Riot Client\RiotClientServices.exe" --uninstall-product=valorant --uninstall-patchline=live"#;
        assert_eq!(parse_riot_product_from_uninstall(cmd).as_deref(), Some("valorant"));
    }

    #[test]
    fn picks_main_standalone_game_exe_and_skips_helpers() {
        let root = std::env::temp_dir().join(format!("cinder-scan-test-{}", uuid::Uuid::new_v4().simple()));
        let g = root.join("Hollow Knight");
        let redist = g.join("_Redist");
        fs::create_dir_all(&redist).unwrap();
        fs::write(g.join("hollow_knight.exe"), b"game").unwrap();
        fs::write(g.join("unins000.exe"), b"uninst").unwrap();
        fs::write(g.join("UnityCrashHandler64.exe"), b"crash").unwrap();
        fs::write(redist.join("dxwebsetup.exe"), b"dx").unwrap();

        let found = scan_standalone_folder(&root, &std::collections::HashSet::new());
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].title, "Hollow Knight");
        assert!(found[0].exe.ends_with("hollow_knight.exe"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_steam_localconfig_playtime_and_account_id() {
        let vdf = r#"
"UserLocalConfigStore"
{
    "Software"
    {
        "Valve"
        {
            "Steam"
            {
                "apps"
                {
                    "460790"
                    {
                        "LastPlayed"		"1700000000"
                        "Playtime"		"125"
                    }
                    "3240220"
                    {
                        "Playtime"		"60"
                    }
                }
            }
        }
    }
}
"#;
        let map = parse_steam_playtimes(vdf);
        assert_eq!(map.get("460790"), Some(&7500));
        assert_eq!(map.get("3240220"), Some(&3600));
        assert_eq!(steam64_to_account32("76561199229851261").as_deref(), Some("1269585533"));
    }
}
