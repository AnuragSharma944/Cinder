//! Game save backup and restore, powered by the bundled Ludusavi sidecar
//! (https://github.com/mtkennerly/ludusavi, MIT license).
//!
//! Cinder ships `ludusavi.exe` alongside the app so users install nothing.
//! It always runs with Cinder's own `--config` folder and `--api` JSON output.

use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::process::Command;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SavesRun {
    pub name: String,
    pub found: bool,
    pub files: usize,
    pub bytes: u64,
    pub message: Option<String>,
}

pub struct Out {
    pub json: Option<Value>,
    pub stderr: String,
    pub ok: bool,
}

fn plain(tool: &Path) -> Command {
    let mut cmd = Command::new(tool);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window flashing up
    }
    cmd
}

/// "ludusavi 0.31.0" if `tool` really is Ludusavi.
pub fn version(tool: &Path) -> Option<String> {
    let out = plain(tool).arg("--version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.to_lowercase().contains("ludusavi") {
        Some(text)
    } else {
        None
    }
}

/// Finds the save engine:
/// 1. User override saved in Settings (if set and valid)
/// 2. Bundled sidecar next to Cinder's executable (`ludusavi.exe`)
/// 3. System PATH (`ludusavi`)
/// Returns (path to run, version text).
pub fn locate(saved: Option<&str>) -> Option<(String, String)> {
    if let Some(p) = saved.filter(|p| !p.trim().is_empty()) {
        if let Some(v) = version(Path::new(p)) {
            return Some((p.to_string(), v));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sidecar_name = if cfg!(windows) { "ludusavi.exe" } else { "ludusavi" };
            let candidate = dir.join(sidecar_name);
            if candidate.is_file() {
                if let Some(v) = version(&candidate) {
                    return Some((candidate.to_string_lossy().to_string(), v));
                }
            }
        }
    }
    version(Path::new("ludusavi")).map(|v| ("ludusavi".to_string(), v))
}

pub fn run(tool: &Path, config: &Path, args: &[&str]) -> Result<Out, String> {
    let out = plain(tool)
        .arg("--config")
        .arg(config)
        .args(args)
        .output()
        .map_err(|e| format!("Could not start Ludusavi: {e}"))?;
    // Ludusavi prints nothing on some errors, so blank output is "no JSON", not a crash.
    let json = if out.stdout.iter().all(|b| b.is_ascii_whitespace()) {
        None
    } else {
        serde_json::from_slice::<Value>(&out.stdout).ok()
    };
    Ok(Out {
        json,
        stderr: String::from_utf8_lossy(&out.stderr).trim().chars().take(400).collect(),
        ok: out.status.success(),
    })
}

fn game_names(v: &Value) -> Vec<String> {
    v.get("games")
        .and_then(|g| g.as_object())
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default()
}

/// Ludusavi identifies games by its own titles. Ask it for ours (Steam id, exact title,
/// then normalized title); if it cannot say, fall back to our title.
pub fn resolve_name(tool: &Path, config: &Path, title: &str, steam_id: Option<&str>) -> String {
    if let Some(id) = steam_id {
        if let Ok(o) = run(tool, config, &["find", "--api", "--steam-id", id]) {
            if let Some(n) = o.json.as_ref().map(game_names).and_then(|v| v.into_iter().next()) {
                return n;
            }
        }
    }
    if let Ok(o) = run(tool, config, &["find", "--api", title]) {
        if let Some(n) = o.json.as_ref().map(game_names).and_then(|v| v.into_iter().next()) {
            return n;
        }
    }
    if let Ok(o) = run(tool, config, &["find", "--api", "--normalized", title]) {
        if let Some(n) = o.json.as_ref().map(game_names).and_then(|v| v.into_iter().next()) {
            return n;
        }
    }
    title.to_string()
}

/// (found any files, number of files, total bytes) for one game in Ludusavi's JSON.
pub fn summarize(v: &Value, name: &str) -> (bool, usize, u64) {
    let files = v
        .get("games")
        .and_then(|g| g.get(name))
        .and_then(|g| g.get("files"))
        .and_then(|f| f.as_object());
    match files {
        Some(f) => {
            let bytes = f
                .values()
                .filter_map(|x| x.get("bytes").and_then(|b| b.as_u64()))
                .sum::<u64>();
            (!f.is_empty(), f.len(), bytes)
        }
        None => (false, 0, 0),
    }
}

fn has_errors(v: &Value) -> bool {
    v.get("errors")
        .and_then(|e| e.as_object())
        .map(|m| !m.is_empty())
        .unwrap_or(false)
}

/// action: "scan" | "backup" | "restore_preview" | "restore".
/// Before a real restore, the saves currently on this PC are backed up to `pre_dir`;
/// if that fails, nothing is restored.
pub fn perform(
    tool: &Path,
    config: &Path,
    dir: &Path,
    pre_dir: &Path,
    title: &str,
    steam_id: Option<&str>,
    action: &str,
) -> Result<SavesRun, String> {
    let name = resolve_name(tool, config, title, steam_id);
    let dir_s = dir.to_string_lossy().to_string();
    let pre_s = pre_dir.to_string_lossy().to_string();

    let out = match action {
        "scan" => run(tool, config, &["backup", "--preview", "--api", "--path", dir_s.as_str(), name.as_str()])?,
        "backup" => run(tool, config, &["backup", "--force", "--api", "--path", dir_s.as_str(), name.as_str()])?,
        "restore_preview" => run(tool, config, &["restore", "--preview", "--api", "--path", dir_s.as_str(), name.as_str()])?,
        "restore" => {
            let pre = run(tool, config, &["backup", "--force", "--api", "--path", pre_s.as_str(), name.as_str()])?;
            let safe = pre.ok && pre.json.as_ref().map(|j| !has_errors(j)).unwrap_or(true);
            if !safe {
                return Err("Your current saves could not be backed up first, so nothing was restored.".into());
            }
            run(tool, config, &["restore", "--force", "--api", "--path", dir_s.as_str(), name.as_str()])?
        }
        _ => return Err("Unknown action.".into()),
    };

    let Some(json) = out.json.as_ref() else {
        return Err(if out.stderr.is_empty() {
            "Ludusavi gave no answer.".to_string()
        } else {
            out.stderr
        });
    };
    let (found, files, bytes) = summarize(json, &name);
    let restoring = action.starts_with("restore");
    let message = if has_errors(json) {
        Some("Some files could not be copied.".to_string())
    } else if !found {
        Some(if restoring {
            "No backup of this game was found in your saves folder.".to_string()
        } else {
            "Ludusavi has no save location for this game, or no save files exist yet.".to_string()
        })
    } else {
        None
    };
    Ok(SavesRun { name, found, files, bytes, message })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn counts_files_and_bytes_for_the_named_game() {
        let v = json!({
            "errors": {},
            "overall": { "totalGames": 2 },
            "games": {
                "Game 1": { "decision": "Processed", "files": {
                    "/g/a.sav": { "bytes": 100 }, "/g/b.sav": { "bytes": 50 } }, "registry": {} },
                "Game 2": { "decision": "Ignored", "files": {}, "registry": {} }
            }
        });
        assert_eq!(summarize(&v, "Game 1"), (true, 2, 150));
        assert_eq!(summarize(&v, "Game 2"), (false, 0, 0));
        assert_eq!(summarize(&v, "Missing"), (false, 0, 0));
        assert!(!has_errors(&v));
    }

    #[test]
    fn errors_are_detected() {
        let v = json!({ "errors": { "someGamesFailed": true }, "games": {} });
        assert!(has_errors(&v));
    }

    #[test]
    fn game_titles_come_from_the_games_object() {
        let v = json!({ "games": { "Hades": {}, "Hades II": {} } });
        let mut n = game_names(&v);
        n.sort();
        assert_eq!(n, vec!["Hades", "Hades II"]);
    }
}
