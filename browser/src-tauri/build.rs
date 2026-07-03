fn main() {
    let commands = tauri_build::AppManifest::new().commands(&[
        "create_tab",
        "close_tab",
        "switch_tab",
        "navigate_tab",
        "go_back",
        "go_forward",
        "reload_tab",
        "stop_tab",
        "duplicate_tab",
        "toggle_pin_tab",
        "get_tabs",
        "set_toolbar_height",
        "set_content_visible",
        "get_bookmarks",
        "add_bookmark",
        "remove_bookmark",
        "is_bookmarked",
        "get_history",
        "delete_history_entry",
        "clear_history",
        "get_downloads",
        "clear_downloads",
        "reveal_download",
        "get_settings",
        "update_settings",
    ]);

    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("failed to run tauri-build");
}
