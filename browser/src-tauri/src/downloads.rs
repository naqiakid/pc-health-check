use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use uuid::Uuid;

use crate::store::{load_json, save_json};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRecord {
    pub id: String,
    pub url: String,
    pub filename: String,
    pub path: Option<String>,
    pub status: String, // "in_progress" | "completed" | "failed"
    pub started_at: String,
}

pub struct DownloadsState {
    pub items: Mutex<Vec<DownloadRecord>>,
    pub path: PathBuf,
}

impl DownloadsState {
    pub fn load(app_data_dir: &std::path::Path) -> Self {
        let path = app_data_dir.join("downloads.json");
        let items = load_json(&path, Vec::new());
        Self {
            items: Mutex::new(items),
            path,
        }
    }

    fn persist(&self, items: &[DownloadRecord]) {
        let _ = save_json(&self.path, &items.to_vec());
    }

    /// Called from the webview's on_download(Requested) callback.
    pub fn record_requested(&self, id: String, url: String, filename: String, dest: Option<String>) {
        let mut items = self.items.lock().unwrap();
        items.push(DownloadRecord {
            id,
            url,
            filename,
            path: dest,
            status: "in_progress".into(),
            started_at: chrono::Utc::now().to_rfc3339(),
        });
        self.persist(&items);
    }

    /// Called from the webview's on_download(Finished) callback. Tauri doesn't thread
    /// an id between the Requested/Finished events, so correlate by matching the most
    /// recent in-progress record for the same URL.
    pub fn record_finished(&self, url: &str, path: Option<String>, success: bool) {
        let mut items = self.items.lock().unwrap();
        if let Some(item) = items
            .iter_mut()
            .rev()
            .find(|d| d.url == url && d.status == "in_progress")
        {
            item.status = if success { "completed".into() } else { "failed".into() };
            if path.is_some() {
                item.path = path;
            }
        }
        self.persist(&items);
    }
}

#[tauri::command]
pub fn get_downloads(state: tauri::State<DownloadsState>) -> Vec<DownloadRecord> {
    let mut items = state.items.lock().unwrap().clone();
    items.reverse();
    items
}

#[tauri::command]
pub fn clear_downloads(state: tauri::State<DownloadsState>) {
    let mut items = state.items.lock().unwrap();
    items.retain(|d| d.status == "in_progress");
    state.persist(&items);
}

/// Opens the OS file manager with the downloaded file selected/highlighted.
#[tauri::command]
pub fn reveal_download(state: tauri::State<DownloadsState>, id: String) -> Result<(), String> {
    let path = {
        let items = state.items.lock().unwrap();
        items
            .iter()
            .find(|d| d.id == id)
            .and_then(|d| d.path.clone())
    };
    let Some(path) = path else {
        return Err("download has no local path".into());
    };

    #[cfg(target_os = "windows")]
    let result = Command::new("explorer")
        .arg(format!("/select,{path}"))
        .spawn();
    #[cfg(target_os = "macos")]
    let result = Command::new("open").args(["-R", &path]).spawn();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let result = {
        let parent = std::path::Path::new(&path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or(path.clone());
        Command::new("xdg-open").arg(parent).spawn()
    };

    result.map(|_| ()).map_err(|e| e.to_string())
}

pub fn suggest_filename(url: &str) -> String {
    url.rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or("download")
        .split('?')
        .next()
        .unwrap_or("download")
        .to_string()
}

pub fn new_download_id() -> String {
    Uuid::new_v4().to_string()
}
