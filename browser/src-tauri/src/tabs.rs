use serde::Serialize;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::webview::{DownloadEvent, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Webview, WebviewUrl, Window};

use crate::downloads::{self, DownloadsState};
use crate::history::HistoryState;
use crate::settings::SettingsState;

const DEFAULT_TOOLBAR_HEIGHT: f64 = 84.0;
const SWEEP_INTERVAL: Duration = Duration::from_secs(30);
const NEW_TAB_URL: &str = "about:newtab";

pub struct Tab {
    pub id: String,
    pub url: String,
    pub title: String,
    pub pinned: bool,
    pub webview_label: Option<String>,
    pub last_active: Instant,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TabInfo {
    pub id: String,
    pub url: String,
    pub title: String,
    pub pinned: bool,
    pub suspended: bool,
    pub active: bool,
}

pub struct TabManager {
    pub tabs: Mutex<Vec<Tab>>,
    pub active_id: Mutex<Option<String>>,
    pub toolbar_height: Mutex<f64>,
    pub proxy_port: u16,
    pub adblock_enabled: Arc<AtomicBool>,
}

impl TabManager {
    pub fn new(proxy_port: u16, adblock_enabled: Arc<AtomicBool>) -> Self {
        Self {
            tabs: Mutex::new(Vec::new()),
            active_id: Mutex::new(None),
            toolbar_height: Mutex::new(DEFAULT_TOOLBAR_HEIGHT),
            proxy_port,
            adblock_enabled,
        }
    }
}

fn to_info(tab: &Tab, active_id: &Option<String>) -> TabInfo {
    TabInfo {
        id: tab.id.clone(),
        url: tab.url.clone(),
        title: tab.title.clone(),
        pinned: tab.pinned,
        suspended: tab.webview_label.is_none(),
        active: active_id.as_deref() == Some(tab.id.as_str()),
    }
}

fn emit_tabs_changed(app: &AppHandle) {
    use tauri::Emitter;
    let _ = app.emit("tabs-changed", ());
}

fn emit_downloads_changed(app: &AppHandle) {
    use tauri::Emitter;
    let _ = app.emit("downloads-changed", ());
}

/// Turns raw address-bar input into a navigable URL: pass through special
/// `about:` pages, accept things that already look like URLs, and treat
/// everything else as a search query.
fn resolve_input(raw: &str, search_engine_url: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == NEW_TAB_URL {
        return NEW_TAB_URL.to_string();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed.to_string();
    }
    let looks_like_domain =
        !trimmed.contains(' ') && trimmed.contains('.') && !trimmed.starts_with('.');
    if looks_like_domain {
        format!("https://{trimmed}")
    } else {
        search_engine_url.replace("%s", &percent_encode_query(trimmed))
    }
}

fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn to_webview_url(resolved: &str) -> WebviewUrl {
    if resolved == NEW_TAB_URL {
        WebviewUrl::App("newtab.html".into())
    } else {
        match resolved.parse() {
            Ok(url) => WebviewUrl::External(url),
            Err(_) => WebviewUrl::App("newtab.html".into()),
        }
    }
}

fn content_geometry(window: &Window, toolbar_height_logical: f64) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let inner = window
        .inner_size()
        .unwrap_or(PhysicalSize::new(1280, 820));
    let toolbar_px = (toolbar_height_logical * scale).round() as u32;
    let content_height = inner.height.saturating_sub(toolbar_px);
    (
        PhysicalPosition::new(0, toolbar_px as i32),
        PhysicalSize::new(inner.width.max(1), content_height.max(1)),
    )
}

fn reposition_active(app: &AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    let tabs = app.state::<TabManager>();
    let toolbar_height = *tabs.toolbar_height.lock().unwrap();
    let (pos, size) = content_geometry(&window, toolbar_height);
    let active_label = {
        let active_id = tabs.active_id.lock().unwrap().clone();
        let items = tabs.tabs.lock().unwrap();
        active_id.and_then(|id| {
            items
                .iter()
                .find(|t| t.id == id)
                .and_then(|t| t.webview_label.clone())
        })
    };
    if let Some(label) = active_label {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.set_size(size);
            let _ = wv.set_position(pos);
        }
    }
}

/// Registers the window resize listener that keeps the active tab's webview
/// filling the content area below the chrome toolbar.
pub fn watch_window_resize(app: &AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    let app_handle = app.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Resized(_) = event {
            reposition_active(&app_handle);
        }
    });
}

fn build_tab_webview(
    app: &AppHandle,
    window: &Window,
    label: &str,
    webview_url: WebviewUrl,
    proxy_port: u16,
) -> tauri::Result<Webview> {
    let toolbar_height = *app.state::<TabManager>().toolbar_height.lock().unwrap();
    let (pos, size) = content_geometry(window, toolbar_height);

    let proxy_url = format!("http://127.0.0.1:{proxy_port}")
        .parse()
        .expect("proxy url is always valid");

    let app_nav = app.clone();
    let label_nav = label.to_string();
    let app_title = app.clone();
    let label_title = label.to_string();
    let app_load = app.clone();
    let label_load = label.to_string();
    let app_dl = app.clone();

    let builder = WebviewBuilder::new(label, webview_url)
        .proxy_url(proxy_url)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Suspend)
        .on_navigation(move |url| {
            on_tab_navigation(&app_nav, &label_nav, url.as_str());
            true
        })
        .on_document_title_changed(move |_wv, title| {
            on_tab_title_changed(&app_title, &label_title, &title);
        })
        .on_page_load(move |_wv, payload| {
            if payload.event() == PageLoadEvent::Finished {
                on_tab_load_finished(&app_load, &label_load, payload.url().as_str());
            }
        })
        .on_download(move |_wv, event| on_tab_download(&app_dl, event));

    window.add_child(builder, pos, size)
}

fn find_tab_id_by_label<'a>(tabs: &'a TabManager, label: &str) -> Option<String> {
    tabs.tabs
        .lock()
        .unwrap()
        .iter()
        .find(|t| t.webview_label.as_deref() == Some(label))
        .map(|t| t.id.clone())
}

/// Whether `url` points at our own bundled assets (the `tauri://` / `*.tauri.localhost`
/// origin used to serve `newtab.html`) rather than a real, external page.
fn is_internal_app_url(url: &str) -> bool {
    url.starts_with("tauri://") || url.contains("tauri.localhost")
}

fn on_tab_navigation(app: &AppHandle, label: &str, url: &str) {
    let tabs = app.state::<TabManager>();
    let display_url = if is_internal_app_url(url) {
        NEW_TAB_URL.to_string()
    } else {
        url.to_string()
    };
    if let Some(id) = find_tab_id_by_label(&tabs, label) {
        let mut items = tabs.tabs.lock().unwrap();
        if let Some(tab) = items.iter_mut().find(|t| t.id == id) {
            tab.url = display_url;
            tab.last_active = Instant::now();
        }
    }
    emit_tabs_changed(app);
}

fn on_tab_title_changed(app: &AppHandle, label: &str, title: &str) {
    let tabs = app.state::<TabManager>();
    if let Some(id) = find_tab_id_by_label(&tabs, label) {
        let mut items = tabs.tabs.lock().unwrap();
        if let Some(tab) = items.iter_mut().find(|t| t.id == id) {
            tab.title = title.to_string();
        }
    }
    emit_tabs_changed(app);
}

fn on_tab_load_finished(app: &AppHandle, label: &str, url: &str) {
    let tabs = app.state::<TabManager>();
    let title = {
        let items = tabs.tabs.lock().unwrap();
        items
            .iter()
            .find(|t| t.webview_label.as_deref() == Some(label))
            .map(|t| t.title.clone())
            .unwrap_or_default()
    };
    if !url.starts_with("tauri://") && !url.starts_with("https://tauri.localhost") {
        app.state::<HistoryState>()
            .record(url.to_string(), if title.is_empty() { url.to_string() } else { title });
    }
    emit_tabs_changed(app);
}

fn on_tab_download(app: &AppHandle, event: DownloadEvent<'_>) -> bool {
    match event {
        DownloadEvent::Requested { url, destination } => {
            let downloads_state = app.state::<DownloadsState>();
            let filename = downloads::suggest_filename(url.as_str());
            if let Some(dir) = app
                .path()
                .download_dir()
                .ok()
                .or_else(|| app.path().home_dir().ok())
            {
                let mut path = dir.join(&filename);
                let mut counter = 1;
                while path.exists() {
                    let stem = std::path::Path::new(&filename)
                        .file_stem()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_else(|| filename.clone());
                    let ext = std::path::Path::new(&filename)
                        .extension()
                        .map(|e| format!(".{}", e.to_string_lossy()))
                        .unwrap_or_default();
                    path = dir.join(format!("{stem} ({counter}){ext}"));
                    counter += 1;
                }
                *destination = path.clone();
                downloads_state.record_requested(
                    downloads::new_download_id(),
                    url.to_string(),
                    filename,
                    Some(path.to_string_lossy().to_string()),
                );
            } else {
                downloads_state.record_requested(
                    downloads::new_download_id(),
                    url.to_string(),
                    filename,
                    Some(destination.to_string_lossy().to_string()),
                );
            }
            emit_downloads_changed(app);
            true
        }
        DownloadEvent::Finished { url, path, success } => {
            app.state::<DownloadsState>().record_finished(
                url.as_str(),
                path.map(|p| p.to_string_lossy().to_string()),
                success,
            );
            emit_downloads_changed(app);
            true
        }
        _ => true,
    }
}

fn hide_tab_webview(app: &AppHandle, tab: &Tab) {
    if let Some(label) = &tab.webview_label {
        if let Some(wv) = app.get_webview(label) {
            let _ = wv.hide();
        }
    }
}

#[tauri::command]
pub fn create_tab(
    app: AppHandle,
    tabs: tauri::State<TabManager>,
    url: Option<String>,
) -> Result<TabInfo, String> {
    let settings = app.state::<SettingsState>().snapshot();
    let requested = url.unwrap_or_else(|| settings.homepage.clone());
    let resolved = resolve_input(&requested, &settings.search_engine_url);

    let window = app.get_window("main").ok_or("main window not found")?;
    let id = uuid::Uuid::new_v4().to_string();
    let label = format!("tab-{id}");

    build_tab_webview(&app, &window, &label, to_webview_url(&resolved), tabs.proxy_port)
        .map_err(|e| e.to_string())?;

    {
        let items = tabs.tabs.lock().unwrap();
        let active_id = tabs.active_id.lock().unwrap().clone();
        if let Some(active_tab) = active_id.and_then(|id| items.iter().find(|t| t.id == id)) {
            hide_tab_webview(&app, active_tab);
        }
    }

    let info = {
        let mut items = tabs.tabs.lock().unwrap();
        items.push(Tab {
            id: id.clone(),
            url: resolved,
            title: "New Tab".into(),
            pinned: false,
            webview_label: Some(label.clone()),
            last_active: Instant::now(),
        });
        *tabs.active_id.lock().unwrap() = Some(id.clone());
        to_info(items.last().unwrap(), &Some(id.clone()))
    };

    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.set_focus();
    }

    emit_tabs_changed(&app);
    Ok(info)
}

#[tauri::command]
pub fn close_tab(app: AppHandle, tabs: tauri::State<TabManager>, id: String) {
    let was_active = tabs.active_id.lock().unwrap().as_deref() == Some(id.as_str());

    let removed_index = {
        let mut items = tabs.tabs.lock().unwrap();
        let index = items.iter().position(|t| t.id == id);
        if let Some(idx) = index {
            let tab = items.remove(idx);
            if let Some(label) = &tab.webview_label {
                if let Some(wv) = app.get_webview(label) {
                    let _ = wv.close();
                }
            }
        }
        index
    };

    if was_active {
        let next_id = {
            let items = tabs.tabs.lock().unwrap();
            if items.is_empty() {
                None
            } else {
                let idx = removed_index.unwrap_or(0).min(items.len() - 1);
                Some(items[idx].id.clone())
            }
        };
        match next_id {
            Some(next) => {
                let _ = activate_tab(&app, &tabs, &next);
            }
            None => {
                *tabs.active_id.lock().unwrap() = None;
                let _ = create_tab(app.clone(), tabs, None);
                return;
            }
        }
    }

    emit_tabs_changed(&app);
}

fn activate_tab(app: &AppHandle, tabs: &TabManager, id: &str) -> Result<TabInfo, String> {
    let window = app.get_window("main").ok_or("main window not found")?;

    let previous_active = tabs.active_id.lock().unwrap().clone();
    if previous_active.as_deref() != Some(id) {
        if let Some(prev_id) = previous_active {
            let items = tabs.tabs.lock().unwrap();
            if let Some(prev_tab) = items.iter().find(|t| t.id == prev_id) {
                hide_tab_webview(app, prev_tab);
            }
        }
    }

    let needs_resume = {
        let items = tabs.tabs.lock().unwrap();
        items
            .iter()
            .find(|t| t.id == id)
            .map(|t| t.webview_label.is_none())
            .ok_or("tab not found")?
    };

    if needs_resume {
        let (url, label) = {
            let items = tabs.tabs.lock().unwrap();
            let tab = items.iter().find(|t| t.id == id).unwrap();
            (tab.url.clone(), format!("tab-{id}"))
        };
        build_tab_webview(app, &window, &label, to_webview_url(&url), tabs.proxy_port)
            .map_err(|e| e.to_string())?;
        let mut items = tabs.tabs.lock().unwrap();
        if let Some(tab) = items.iter_mut().find(|t| t.id == id) {
            tab.webview_label = Some(label);
        }
    } else if let Some(label) = {
        let items = tabs.tabs.lock().unwrap();
        items
            .iter()
            .find(|t| t.id == id)
            .and_then(|t| t.webview_label.clone())
    } {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.show();
            let _ = wv.set_focus();
        }
    }

    *tabs.active_id.lock().unwrap() = Some(id.to_string());
    {
        let mut items = tabs.tabs.lock().unwrap();
        if let Some(tab) = items.iter_mut().find(|t| t.id == id) {
            tab.last_active = Instant::now();
        }
    }

    reposition_active(app);

    let items = tabs.tabs.lock().unwrap();
    let active = tabs.active_id.lock().unwrap().clone();
    items
        .iter()
        .find(|t| t.id == id)
        .map(|t| to_info(t, &active))
        .ok_or_else(|| "tab not found".to_string())
}

#[tauri::command]
pub fn switch_tab(
    app: AppHandle,
    tabs: tauri::State<TabManager>,
    id: String,
) -> Result<TabInfo, String> {
    let info = activate_tab(&app, &tabs, &id)?;
    emit_tabs_changed(&app);
    Ok(info)
}

#[tauri::command]
pub fn navigate_tab(app: AppHandle, tabs: tauri::State<TabManager>, id: String, input: String) -> Result<(), String> {
    let settings = app.state::<SettingsState>().snapshot();
    let resolved = resolve_input(&input, &settings.search_engine_url);

    let label = {
        let items = tabs.tabs.lock().unwrap();
        items
            .iter()
            .find(|t| t.id == id)
            .and_then(|t| t.webview_label.clone())
    };

    match label {
        Some(label) => {
            if resolved == NEW_TAB_URL {
                // Webview::navigate() takes a raw Url, but there's no public API to ask
                // Tauri for the exact origin it resolves WebviewUrl::App to (it differs
                // by platform/config). Close and rebuild instead, so Tauri resolves the
                // app-asset origin itself, the same way a fresh tab does.
                if let Some(wv) = app.get_webview(&label) {
                    let _ = wv.close();
                }
                let window = app.get_window("main").ok_or("main window not found")?;
                build_tab_webview(&app, &window, &label, to_webview_url(&resolved), tabs.proxy_port)
                    .map_err(|e| e.to_string())?;
            } else if let Some(wv) = app.get_webview(&label) {
                wv.navigate(resolved.parse().map_err(|_| "invalid url".to_string())?)
                    .map_err(|e| e.to_string())?;
            }
            let mut items = tabs.tabs.lock().unwrap();
            if let Some(tab) = items.iter_mut().find(|t| t.id == id) {
                tab.url = resolved;
            }
            Ok(())
        }
        None => {
            // Tab is suspended; resume it directly at the requested URL.
            let mut items = tabs.tabs.lock().unwrap();
            if let Some(tab) = items.iter_mut().find(|t| t.id == id) {
                tab.url = resolved;
            }
            drop(items);
            activate_tab(&app, &tabs, &id)?;
            Ok(())
        }
    }
}

fn with_active_webview<F: FnOnce(&Webview)>(app: &AppHandle, tabs: &TabManager, id: &str, f: F) {
    let label = {
        let items = tabs.tabs.lock().unwrap();
        items
            .iter()
            .find(|t| t.id == id)
            .and_then(|t| t.webview_label.clone())
    };
    if let Some(label) = label {
        if let Some(wv) = app.get_webview(&label) {
            f(&wv);
        }
    }
}

#[tauri::command]
pub fn go_back(app: AppHandle, tabs: tauri::State<TabManager>, id: String) {
    with_active_webview(&app, &tabs, &id, |wv| {
        let _ = wv.eval("history.back()");
    });
}

#[tauri::command]
pub fn go_forward(app: AppHandle, tabs: tauri::State<TabManager>, id: String) {
    with_active_webview(&app, &tabs, &id, |wv| {
        let _ = wv.eval("history.forward()");
    });
}

#[tauri::command]
pub fn reload_tab(app: AppHandle, tabs: tauri::State<TabManager>, id: String) {
    with_active_webview(&app, &tabs, &id, |wv| {
        let _ = wv.reload();
    });
}

#[tauri::command]
pub fn stop_tab(app: AppHandle, tabs: tauri::State<TabManager>, id: String) {
    with_active_webview(&app, &tabs, &id, |wv| {
        let _ = wv.eval("window.stop()");
    });
}

#[tauri::command]
pub fn duplicate_tab(app: AppHandle, tabs: tauri::State<TabManager>, id: String) -> Result<TabInfo, String> {
    let url = {
        let items = tabs.tabs.lock().unwrap();
        items
            .iter()
            .find(|t| t.id == id)
            .map(|t| t.url.clone())
            .ok_or("tab not found")?
    };
    create_tab(app, tabs, Some(url))
}

#[tauri::command]
pub fn toggle_pin_tab(tabs: tauri::State<TabManager>, id: String) {
    let mut items = tabs.tabs.lock().unwrap();
    if let Some(tab) = items.iter_mut().find(|t| t.id == id) {
        tab.pinned = !tab.pinned;
    }
}

#[tauri::command]
pub fn get_tabs(tabs: tauri::State<TabManager>) -> Vec<TabInfo> {
    let items = tabs.tabs.lock().unwrap();
    let active = tabs.active_id.lock().unwrap().clone();
    items.iter().map(|t| to_info(t, &active)).collect()
}

#[tauri::command]
pub fn set_toolbar_height(app: AppHandle, tabs: tauri::State<TabManager>, height: f64) {
    *tabs.toolbar_height.lock().unwrap() = height;
    reposition_active(&app);
}

/// Chrome-rendered overlay panels (bookmarks/history/downloads/settings) live in the
/// same "main" webview as the toolbar, but the active tab's native child webview
/// physically covers that same screen region and always draws on top of it. So to
/// show a panel we hide the active tab's webview first; closing the panel restores it.
#[tauri::command]
pub fn set_content_visible(app: AppHandle, tabs: tauri::State<TabManager>, visible: bool) {
    let label = {
        let active_id = tabs.active_id.lock().unwrap().clone();
        let items = tabs.tabs.lock().unwrap();
        active_id
            .and_then(|id| items.iter().find(|t| t.id == id))
            .and_then(|t| t.webview_label.clone())
    };
    if let Some(label) = label {
        if let Some(wv) = app.get_webview(&label) {
            if visible {
                let _ = wv.show();
                let _ = wv.set_focus();
            } else {
                let _ = wv.hide();
            }
        }
    }
}

/// Periodically suspends background tabs (destroys their webview, freeing its
/// process memory) once they've been inactive past the configured timeout.
/// The active tab and pinned tabs are never suspended.
/// Evaluates to `true` if any <video>/<audio> element on the page is actively
/// playing. Run via `eval_with_callback` (Rust asking the page a yes/no question),
/// not the page calling back into Rust -- doesn't need or use IPC capability.
const MEDIA_PLAYING_CHECK_JS: &str = r#"(function(){
  try {
    var els = document.querySelectorAll('video,audio');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el.paused && !el.ended && el.currentTime > 0) return true;
    }
    return false;
  } catch (e) {
    return false;
  }
})()"#;

/// Periodically suspends background tabs (destroys their webview, freeing its
/// process memory) once they've been inactive past the configured timeout.
/// The active tab and pinned tabs are never suspended, and a background tab
/// actively playing audio/video is treated as active and skipped too, so
/// background music/video doesn't get killed mid-playback.
pub fn spawn_suspend_sweep(app: AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(SWEEP_INTERVAL);

        let suspend_minutes = app.state::<SettingsState>().snapshot().tab_suspend_minutes;
        if suspend_minutes == 0 {
            continue;
        }
        let threshold = Duration::from_secs(u64::from(suspend_minutes) * 60);

        let tabs = app.state::<TabManager>();
        let active_id = tabs.active_id.lock().unwrap().clone();

        let candidates: Vec<(String, String)> = {
            let items = tabs.tabs.lock().unwrap();
            items
                .iter()
                .filter(|t| {
                    t.webview_label.is_some()
                        && !t.pinned
                        && active_id.as_deref() != Some(t.id.as_str())
                        && t.last_active.elapsed() >= threshold
                })
                .filter_map(|t| t.webview_label.clone().map(|label| (t.id.clone(), label)))
                .collect()
        };

        for (id, label) in candidates {
            let Some(wv) = app.get_webview(&label) else {
                continue;
            };
            let app_cb = app.clone();
            let id_cb = id.clone();
            let label_cb = label.clone();
            let _ = wv.eval_with_callback(MEDIA_PLAYING_CHECK_JS, move |result| {
                let tabs = app_cb.state::<TabManager>();

                if result.trim() == "true" {
                    // Playing media counts as activity; reset the idle clock and
                    // leave the tab alone this cycle.
                    let mut items = tabs.tabs.lock().unwrap();
                    if let Some(tab) = items.iter_mut().find(|t| t.id == id_cb) {
                        tab.last_active = Instant::now();
                    }
                    return;
                }

                // Re-check it's still a valid, non-active suspension candidate --
                // the user may have switched to it while the eval was in flight.
                let still_eligible = {
                    let active_id = tabs.active_id.lock().unwrap().clone();
                    let items = tabs.tabs.lock().unwrap();
                    items
                        .iter()
                        .find(|t| t.id == id_cb)
                        .map(|t| {
                            active_id.as_deref() != Some(t.id.as_str())
                                && t.webview_label.as_deref() == Some(label_cb.as_str())
                        })
                        .unwrap_or(false)
                };
                if !still_eligible {
                    return;
                }

                {
                    let mut items = tabs.tabs.lock().unwrap();
                    if let Some(tab) = items.iter_mut().find(|t| t.id == id_cb) {
                        tab.webview_label = None;
                    }
                }
                if let Some(wv) = app_cb.get_webview(&label_cb) {
                    let _ = wv.close();
                }
                emit_tabs_changed(&app_cb);
            });
        }
    });
}
