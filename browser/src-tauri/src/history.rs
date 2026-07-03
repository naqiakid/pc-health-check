use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use uuid::Uuid;

use crate::store::{load_json, save_json};

const MAX_HISTORY_ENTRIES: usize = 5000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub title: String,
    pub url: String,
    pub visited_at: String,
}

pub struct HistoryState {
    pub items: Mutex<Vec<HistoryEntry>>,
    pub path: PathBuf,
}

impl HistoryState {
    pub fn load(app_data_dir: &std::path::Path) -> Self {
        let path = app_data_dir.join("history.json");
        let items = load_json(&path, Vec::new());
        Self {
            items: Mutex::new(items),
            path,
        }
    }

    fn persist(&self, items: &[HistoryEntry]) {
        let _ = save_json(&self.path, &items.to_vec());
    }

    /// Records a visit. Called internally from the tab navigation callback,
    /// never exposed to any webview via IPC.
    pub fn record(&self, url: String, title: String) {
        if url.starts_with("about:") || url.is_empty() {
            return;
        }
        let mut items = self.items.lock().unwrap();
        items.push(HistoryEntry {
            id: Uuid::new_v4().to_string(),
            title,
            url,
            visited_at: chrono::Utc::now().to_rfc3339(),
        });
        if items.len() > MAX_HISTORY_ENTRIES {
            let overflow = items.len() - MAX_HISTORY_ENTRIES;
            items.drain(0..overflow);
        }
        self.persist(&items);
    }
}

#[tauri::command]
pub fn get_history(state: tauri::State<HistoryState>) -> Vec<HistoryEntry> {
    let mut items = state.items.lock().unwrap().clone();
    items.reverse();
    items
}

#[tauri::command]
pub fn delete_history_entry(state: tauri::State<HistoryState>, id: String) {
    let mut items = state.items.lock().unwrap();
    items.retain(|h| h.id != id);
    state.persist(&items);
}

#[tauri::command]
pub fn clear_history(state: tauri::State<HistoryState>) {
    let mut items = state.items.lock().unwrap();
    items.clear();
    state.persist(&items);
}
