//! Official signed in-app updates via `tauri-plugin-updater`.
//!
//! Configuration lives in `src-tauri/tauri.conf.json` under `plugins.updater`
//! (`pubkey` + HTTPS `endpoints`). Until both are set, the app reports itself
//! as unconfigured and never downloads or executes anything.

use serde::Serialize;
use serde_json::Value;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current_version: String,
    pub configured: bool,
    pub endpoint: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub status: String, // "unconfigured" | "up_to_date" | "available"
    pub current_version: String,
    pub version: Option<String>,
    pub date: Option<String>,
    pub notes: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
}

/// Checks whether `plugins.updater` has both a non-empty public signing key
/// and at least one HTTPS update endpoint URL.
pub fn read_config(cfg: Option<&Value>) -> (bool, Option<String>) {
    let Some(obj) = cfg.and_then(|v| v.as_object()) else {
        return (false, None);
    };
    let pubkey_ok = obj
        .get("pubkey")
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let endpoint = obj
        .get("endpoints")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(str::trim)
                .find(|s| s.starts_with("https://"))
                .map(str::to_string)
        });
    (pubkey_ok && endpoint.is_some(), endpoint)
}

pub fn status(app: &AppHandle) -> UpdateStatus {
    let (configured, endpoint) = read_config(app.config().plugins.0.get("updater"));
    UpdateStatus {
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        configured,
        endpoint,
    }
}

pub async fn check(app: &AppHandle, pending: &PendingUpdate) -> Result<UpdateInfo, String> {
    let st = status(app);
    if !st.configured {
        return Ok(UpdateInfo {
            status: "unconfigured".into(),
            current_version: st.current_version,
            version: None,
            date: None,
            notes: None,
        });
    }

    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;

    let mut slot = pending.0.lock().unwrap_or_else(|e| e.into_inner());
    match update {
        Some(u) => {
            let info = UpdateInfo {
                status: "available".into(),
                current_version: st.current_version,
                version: Some(u.version.clone()),
                date: u.date.as_ref().map(|d| d.to_string()),
                notes: u.body.clone(),
            };
            *slot = Some(u);
            Ok(info)
        }
        None => {
            *slot = None;
            Ok(UpdateInfo {
                status: "up_to_date".into(),
                current_version: st.current_version,
                version: None,
                date: None,
                notes: None,
            })
        }
    }
}

pub async fn install(app: &AppHandle, pending: &PendingUpdate) -> Result<(), String> {
    let update = {
        let mut slot = pending.0.lock().unwrap_or_else(|e| e.into_inner());
        slot.take()
    }
    .ok_or_else(|| "No update is ready to install. Check for updates first.".to_string())?;

    let handle = app.clone();
    let mut downloaded: u64 = 0;
    update
        .download_and_install(
            move |chunk, total| {
                downloaded = downloaded.saturating_add(chunk as u64);
                let _ = handle.emit("update-progress", UpdateProgress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn unconfigured_when_missing_or_empty() {
        assert_eq!(read_config(None), (false, None));
        assert_eq!(read_config(Some(&json!({}))), (false, None));
        assert_eq!(
            read_config(Some(&json!({
                "pubkey": "   ",
                "endpoints": ["https://example.com/latest.json"]
            }))),
            (false, Some("https://example.com/latest.json".into()))
        );
    }

    #[test]
    fn configured_requires_pubkey_and_https_endpoint() {
        let cfg = json!({
            "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ6IHB1YmxpYyBrZXk=",
            "endpoints": ["https://releases.example.com/latest.json"]
        });
        assert_eq!(
            read_config(Some(&cfg)),
            (true, Some("https://releases.example.com/latest.json".into()))
        );
    }

    #[test]
    fn rejects_http_endpoint() {
        let cfg = json!({
            "pubkey": "abc",
            "endpoints": ["http://insecure.example.com/latest.json"]
        });
        assert_eq!(read_config(Some(&cfg)), (false, None));
    }
}
