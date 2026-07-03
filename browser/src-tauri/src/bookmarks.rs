use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use uuid::Uuid;

use crate::store::{load_json, save_json};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub title: String,
    pub url: String,
    pub created_at: String,
}

pub struct BookmarksState {
    pub items: Mutex<Vec<Bookmark>>,
    pub path: PathBuf,
}

impl BookmarksState {
    pub fn load(app_data_dir: &std::path::Path) -> Self {
        let path = app_data_dir.join("bookmarks.json");
        let items = load_json(&path, Vec::new());
        Self {
            items: Mutex::new(items),
            path,
        }
    }

    fn persist(&self, items: &[Bookmark]) {
        let _ = save_json(&self.path, &items.to_vec());
    }
}

#[tauri::command]
pub fn get_bookmarks(state: tauri::State<BookmarksState>) -> Vec<Bookmark> {
    state.items.lock().unwrap().clone()
}

#[tauri::command]
pub fn add_bookmark(state: tauri::State<BookmarksState>, title: String, url: String) -> Bookmark {
    let bookmark = Bookmark {
        id: Uuid::new_v4().to_string(),
        title,
        url,
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    let mut items = state.items.lock().unwrap();
    items.push(bookmark.clone());
    state.persist(&items);
    bookmark
}

#[tauri::command]
pub fn remove_bookmark(state: tauri::State<BookmarksState>, id: String) {
    let mut items = state.items.lock().unwrap();
    items.retain(|b| b.id != id);
    state.persist(&items);
}

#[tauri::command]
pub fn is_bookmarked(state: tauri::State<BookmarksState>, url: String) -> Option<String> {
    state
        .items
        .lock()
        .unwrap()
        .iter()
        .find(|b| b.url == url)
        .map(|b| b.id.clone())
}
