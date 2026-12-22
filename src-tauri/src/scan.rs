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
}

pub fn scan_all() -> Vec<Found> {
    let mut out = Vec::new();
    out.extend(scan_steam());
    out.extend(scan_epic());
    out.extend(scan_gog());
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

fn scan_steam() -> Vec<Found> {
    let Some(root) = steam_root() else {
        return Vec::new();
    };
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
            let (mut appid, mut title, mut dir) = (String::new(), String::new(), String::new());
            let (mut size, mut last) = (0i64, 0i64);
            for line in text.lines() {
                if let Some((k, v)) = vdf_pair(line) {
                    match k {
                        "appid" => appid = v.to_string(),
                        "name" => title = v.to_string(),
                        "installdir" => dir = v.to_string(),
                        "SizeOnDisk" => size = v.parse().unwrap_or(0),
                        "LastPlayed" => last = v.parse().unwrap_or(0),
                        _ => {}
                    }
                }
            }
            if appid.is_empty() || title.is_empty() || is_steam_tool(&appid, &title) {
                continue;
            }
            out.push(Found {
                source: "steam",
                source_id: appid,
                title,
                install_dir: steamapps.join("common").join(dir).to_string_lossy().to_string(),
                exe: String::new(),
                size_bytes: size,
                last_played: last,
            });
        }
    }
    out
}

// ---------- Epic Games ----------

fn scan_epic() -> Vec<Found> {
    let dir = PathBuf::from(r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests");
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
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
        let get = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let (app_name, title, location) = (get("AppName"), get("DisplayName"), get("InstallLocation"));
        if app_name.is_empty() || title.is_empty() {
            continue;
        }
        // Skip add-ons and tools: keep entries tagged "games" (or untagged).
        let is_game = v
            .get("AppCategories")
            .and_then(|c| c.as_array())
            .map(|a| a.iter().any(|x| x.as_str() == Some("games")))
            .unwrap_or(true);
        if !is_game {
            continue;
        }
        out.push(Found {
            source: "epic",
            source_id: app_name,
            title,
            install_dir: location,
            exe: String::new(),
            size_bytes: v.get("InstallSize").and_then(|x| x.as_i64()).unwrap_or(0),
            last_played: 0,
        });
    }
    out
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
}
