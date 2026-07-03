use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

use crate::store::{load_json, save_json};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub theme: String,
    pub homepage: String,
    pub search_engine_url: String,
    /// Minutes of inactivity before a background tab is suspended (webview destroyed, RAM freed).
    /// 0 means "never suspend".
    pub tab_suspend_minutes: u32,
    pub adblock_enabled: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            homepage: "about:newtab".into(),
            search_engine_url: "https://duckduckgo.com/?q=%s".into(),
            tab_suspend_minutes: 10,
            adblock_enabled: true,
        }
    }
}

pub struct SettingsState {
    pub settings: Mutex<Settings>,
    pub path: PathBuf,
}

impl SettingsState {
    pub fn load(app_data_dir: &std::path::Path) -> Self {
        let path = app_data_dir.join("settings.json");
        let settings = load_json(&path, Settings::default());
        Self {
            settings: Mutex::new(settings),
            path,
        }
    }

    pub fn snapshot(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    pub fn save(&self, settings: Settings) {
        *self.settings.lock().unwrap() = settings.clone();
        let _ = save_json(&self.path, &settings);
    }
}

#[tauri::command]
pub fn get_settings(state: tauri::State<SettingsState>) -> Settings {
    state.snapshot()
}

#[tauri::command]
pub fn update_settings(
    state: tauri::State<SettingsState>,
    tabs: tauri::State<crate::tabs::TabManager>,
    settings: Settings,
) -> Settings {
    tabs.adblock_enabled
        .store(settings.adblock_enabled, std::sync::atomic::Ordering::Relaxed);
    state.save(settings.clone());
    settings
}
