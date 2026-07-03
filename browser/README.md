# Lite Browser

A browser built to use noticeably less RAM than Chrome, Edge, or a typical Electron-based
browser — without writing a rendering engine from scratch (that's a multi-year, thousands-
of-engineers undertaking; not something any single project can realistically do).

## Why this uses less RAM

**It doesn't bundle its own copy of Chromium.** Chrome, Edge, Brave, and Electron apps all
ship (and run) a full private copy of the Chromium engine. That's the single biggest fixed
memory cost before you've even opened a tab. This browser instead uses the web engine
already built into your OS — WebView2 on Windows, WebKit on macOS — the same way Safari
does. No second browser engine running in the background.

**Background tabs are fully unloaded, not just hidden.** After a configurable idle period
(default 10 minutes, see Settings), a background tab's entire native webview is destroyed —
its JS heap, DOM, and rendering state are gone, not just visually hidden. Switching back to
it reloads the page from its last URL. Pinned tabs and the active tab are never suspended.
This is the same idea as Edge's "Sleeping Tabs" or the tab-discarding some browsers do, but
on by default and more aggressive.

**A local ad/tracker-blocking proxy.** Each tab's traffic is routed through a small local
filtering proxy (127.0.0.1-only) that refuses connections to a curated list of known ad,
analytics, and tracker domains *before any bytes are downloaded* — so those scripts, iframes,
and beacons never get a chance to sit in a tab's memory or poll in the background. This is a
curated hostname list, not a full filter-list engine like uBlock Origin (see Limitations).

## Building and running

Requires [Rust](https://rustup.rs) and [Node.js](https://nodejs.org).

```
npm install
npm run dev      # run in development
npm run build    # build an installer for your current OS
```

Tauri (like electron-builder in the sibling PC Health Check app) can't cross-compile
installers for other operating systems, so build on the OS you're targeting:

- **Windows**: `npm run build` produces an NSIS installer under `src-tauri/target/release/bundle/nsis/`.
- **macOS**: `npm run build` produces a `.dmg` under `src-tauri/target/release/bundle/dmg/`.

First run on Windows will show a SmartScreen warning and on macOS a Gatekeeper warning,
since these builds aren't code-signed — same situation as the PC Health Check app in this
repo. Click "More info > Run anyway" (Windows) or right-click > Open (macOS).

## Project structure

```
src-tauri/
  src/
    tabs.rs        Tab lifecycle: create/close/switch, suspend/resume, native webview
                    positioning, download/title/navigation callbacks
    proxy.rs        Local ad/tracker-blocking forward proxy
    blocklist.rs    Curated ad/tracker hostname list
    bookmarks.rs, history.rs, downloads.rs, settings.rs
                    JSON-file-backed state + commands for each feature
    store.rs        Small JSON load/save helper shared by the above
    lib.rs          Tauri app setup, state registration, command routing
  capabilities/default.json
                    IPC permissions -- scoped to the chrome UI webview only (see Security)
src/                Chrome UI: tab strip, toolbar, bookmarks/history/downloads/settings
                    panels. Plain HTML/CSS/JS, no framework or build step.
  newtab.html/css/js New-tab page (loaded as ordinary tab content, see Limitations)
```

## Security note

Browser tabs load arbitrary, untrusted websites. Tauri's IPC bridge (the mechanism a
webview uses to call into the Rust backend) is explicitly scoped in
`capabilities/default.json` to the chrome UI webview only (`"webviews": ["main"]`), not the
whole window. Tab content webviews — including the new-tab page — get zero IPC access, so a
malicious or compromised website a tab navigates to cannot call back into the Rust backend
to read bookmarks, history, the filesystem, or anything else.

## Known limitations (v1)

- **Ad-blocking is a curated hostname list**, not a full filter-list engine. It blocks
  connections to well-known ad/analytics/tracker domains at the network layer (the proxy
  refuses the `CONNECT` before any TLS handshake happens), but it doesn't do cosmetic
  filtering, path-scoped blocking (e.g. `site.com/ads/...`), or subscribe to community
  filter lists like EasyList. See `src-tauri/src/blocklist.rs`.
- **The new-tab page always searches DuckDuckGo**, regardless of the search engine
  configured in Settings. It's loaded as an ordinary (untrusted) tab, so by design it has
  no IPC access to read your settings. The address bar in the toolbar does respect your
  configured search engine for everything else.
- **Plain HTTP proxying is best-effort** (single request per connection, no keep-alive).
  The vast majority of the web is HTTPS today, which is handled properly via a real
  CONNECT tunnel.
- Built and compiled in a headless Linux container for development (this repo isn't a
  supported Linux target), so **it has not been run on real Windows or macOS hardware**.
  `cargo check`, `cargo build`, and a headless smoke-test run under Xvfb all pass cleanly
  with no panics, but actual RAM savings, the tab-suspend UX, and any Windows/macOS-specific
  webview quirks (WebView2, WKWebView's `macos-proxy` requirement on macOS 14+) can only be
  confirmed by building and running it on those platforms directly.
