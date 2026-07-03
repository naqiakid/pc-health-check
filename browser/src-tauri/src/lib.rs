mod blocklist;
mod bookmarks;
mod downloads;
mod history;
mod proxy;
mod settings;
mod store;
mod tabs;

use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use tauri::Manager;

use bookmarks::BookmarksState;
use downloads::DownloadsState;
use history::HistoryState;
use settings::SettingsState;
use tabs::TabManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let app_data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data_dir)?;

            let settings_state = SettingsState::load(&app_data_dir);
            let adblock_enabled = Arc::new(AtomicBool::new(settings_state.snapshot().adblock_enabled));

            let proxy_port = proxy::spawn(adblock_enabled.clone())?;

            app.manage(settings_state);
            app.manage(BookmarksState::load(&app_data_dir));
            app.manage(HistoryState::load(&app_data_dir));
            app.manage(DownloadsState::load(&app_data_dir));
            app.manage(TabManager::new(proxy_port, adblock_enabled));

            tabs::watch_window_resize(&handle);
            tabs::spawn_suspend_sweep(handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            tabs::create_tab,
            tabs::close_tab,
            tabs::switch_tab,
            tabs::navigate_tab,
            tabs::go_back,
            tabs::go_forward,
            tabs::reload_tab,
            tabs::stop_tab,
            tabs::duplicate_tab,
            tabs::toggle_pin_tab,
            tabs::get_tabs,
            tabs::set_toolbar_height,
            tabs::set_content_visible,
            bookmarks::get_bookmarks,
            bookmarks::add_bookmark,
            bookmarks::remove_bookmark,
            bookmarks::is_bookmarked,
            history::get_history,
            history::delete_history_entry,
            history::clear_history,
            downloads::get_downloads,
            downloads::clear_downloads,
            downloads::reveal_download,
            settings::get_settings,
            settings::update_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
