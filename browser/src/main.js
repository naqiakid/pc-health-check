(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  const tabStrip = document.getElementById("tab-strip");
  const emptyState = document.getElementById("empty-state");
  const addressBar = document.getElementById("address-bar");
  const addressForm = document.getElementById("address-form");
  const backBtn = document.getElementById("back-btn");
  const forwardBtn = document.getElementById("forward-btn");
  const reloadBtn = document.getElementById("reload-btn");
  const starBtn = document.getElementById("star-btn");
  const menuBtn = document.getElementById("menu-btn");
  const menu = document.getElementById("menu");
  const header = document.getElementById("header");

  let tabs = [];
  let currentBookmarkId = null;
  let addressFocused = false;
  let settingsCache = null;

  function activeTab() {
    return tabs.find((t) => t.active) || null;
  }

  function faviconUrl(pageUrl) {
    try {
      const u = new URL(pageUrl);
      if (u.protocol === "http:" || u.protocol === "https:") {
        return `${u.protocol}//${u.host}/favicon.ico`;
      }
    } catch (_) {
      /* not a real URL (about:newtab etc) */
    }
    return null;
  }

  function displayTitle(tab) {
    if (tab.url === "about:newtab") return "New Tab";
    return tab.title && tab.title !== "" ? tab.title : tab.url;
  }

  function renderTabs() {
    tabStrip.innerHTML = "";
    for (const tab of tabs) {
      const el = document.createElement("div");
      el.className = "tab" + (tab.active ? " active" : "") + (tab.suspended ? " suspended" : "");
      el.dataset.id = tab.id;

      const favicon = document.createElement("img");
      favicon.className = "favicon";
      const fav = faviconUrl(tab.url);
      if (fav) {
        favicon.src = fav;
        favicon.onerror = () => {
          favicon.removeAttribute("src");
        };
      }

      const title = document.createElement("span");
      title.className = "title";
      title.textContent = displayTitle(tab);

      el.appendChild(favicon);
      if (tab.pinned) {
        const pin = document.createElement("span");
        pin.className = "pin-badge";
        pin.textContent = "\u{1F4CC}";
        el.appendChild(pin);
      }
      el.appendChild(title);

      const close = document.createElement("button");
      close.className = "close";
      close.textContent = "✕";
      close.title = "Close tab";
      close.addEventListener("click", (e) => {
        e.stopPropagation();
        invoke("close_tab", { id: tab.id });
      });
      el.appendChild(close);

      el.addEventListener("click", () => {
        if (!tab.active) invoke("switch_tab", { id: tab.id });
      });
      el.addEventListener("dblclick", () => {
        invoke("toggle_pin_tab", { id: tab.id });
      });

      tabStrip.appendChild(el);
    }

    emptyState.style.display = tabs.length === 0 ? "flex" : "none";
    syncToolbar();
  }

  function syncToolbar() {
    const tab = activeTab();
    if (!tab) {
      addressBar.value = "";
      backBtn.disabled = true;
      forwardBtn.disabled = true;
      starBtn.classList.remove("active");
      starBtn.textContent = "☆";
      return;
    }
    if (!addressFocused) {
      addressBar.value = tab.url === "about:newtab" ? "" : tab.url;
    }
    backBtn.disabled = false;
    forwardBtn.disabled = false;
    refreshStar(tab.url);
  }

  async function refreshStar(url) {
    if (!url || url === "about:newtab") {
      currentBookmarkId = null;
      starBtn.classList.remove("active");
      starBtn.textContent = "☆";
      return;
    }
    try {
      const id = await invoke("is_bookmarked", { url });
      currentBookmarkId = id;
      starBtn.classList.toggle("active", !!id);
      starBtn.textContent = id ? "★" : "☆";
    } catch (_) {
      /* ignore */
    }
  }

  async function refreshTabs() {
    tabs = await invoke("get_tabs");
    renderTabs();
  }

  // ---------- toolbar actions ----------

  addressForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const tab = activeTab();
    if (!tab) return;
    invoke("navigate_tab", { id: tab.id, input: addressBar.value });
    addressBar.blur();
  });
  addressBar.addEventListener("focus", () => {
    addressFocused = true;
    addressBar.select();
  });
  addressBar.addEventListener("blur", () => {
    addressFocused = false;
    syncToolbar();
  });

  backBtn.addEventListener("click", () => {
    const tab = activeTab();
    if (tab) invoke("go_back", { id: tab.id });
  });
  forwardBtn.addEventListener("click", () => {
    const tab = activeTab();
    if (tab) invoke("go_forward", { id: tab.id });
  });
  reloadBtn.addEventListener("click", () => {
    const tab = activeTab();
    if (tab) invoke("reload_tab", { id: tab.id });
  });

  starBtn.addEventListener("click", async () => {
    const tab = activeTab();
    if (!tab || tab.url === "about:newtab") return;
    if (currentBookmarkId) {
      await invoke("remove_bookmark", { id: currentBookmarkId });
    } else {
      await invoke("add_bookmark", { title: displayTitle(tab), url: tab.url });
    }
    refreshStar(tab.url);
    if (panels["panel-bookmarks"].classList.contains("visible")) loadBookmarks();
  });

  document.getElementById("new-tab-btn")?.addEventListener("click", () => invoke("create_tab", {}));

  // menu
  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.classList.toggle("visible");
  });
  document.addEventListener("click", () => menu.classList.remove("visible"));
  document.getElementById("menu-new-tab").addEventListener("click", () => invoke("create_tab", {}));
  document.getElementById("menu-bookmarks").addEventListener("click", () => openPanel("panel-bookmarks"));
  document.getElementById("menu-history").addEventListener("click", () => openPanel("panel-history"));
  document.getElementById("menu-downloads").addEventListener("click", () => openPanel("panel-downloads"));
  document.getElementById("menu-settings").addEventListener("click", () => openPanel("panel-settings"));

  // ---------- overlay panels ----------
  // The active tab's native webview physically covers the content area and always
  // draws above this chrome webview, so panels have to hide it first to be visible.

  const panels = {
    "panel-bookmarks": document.getElementById("panel-bookmarks"),
    "panel-history": document.getElementById("panel-history"),
    "panel-downloads": document.getElementById("panel-downloads"),
    "panel-settings": document.getElementById("panel-settings"),
  };
  let openPanelId = null;

  async function openPanel(id) {
    if (openPanelId === id) return;
    if (openPanelId) panels[openPanelId].classList.remove("visible");
    openPanelId = id;
    panels[id].classList.add("visible");
    await invoke("set_content_visible", { visible: false });
    if (id === "panel-bookmarks") loadBookmarks();
    if (id === "panel-history") loadHistory();
    if (id === "panel-downloads") loadDownloads();
    if (id === "panel-settings") loadSettings();
  }

  async function closePanel() {
    if (!openPanelId) return;
    panels[openPanelId].classList.remove("visible");
    openPanelId = null;
    if (tabs.length > 0) await invoke("set_content_visible", { visible: true });
  }

  document.querySelectorAll(".panel-close").forEach((btn) => {
    btn.addEventListener("click", closePanel);
  });

  // ---------- bookmarks ----------

  async function loadBookmarks() {
    const items = await invoke("get_bookmarks");
    const list = document.getElementById("bookmarks-list");
    list.innerHTML = "";
    if (items.length === 0) {
      list.innerHTML = '<div class="empty-hint">No bookmarks yet. Click the star in the address bar to save a page.</div>';
      return;
    }
    for (const b of items.slice().reverse()) {
      const row = document.createElement("div");
      row.className = "list-row";
      const fav = faviconUrl(b.url);
      row.innerHTML = `
        <img class="favicon" ${fav ? `src="${fav}"` : ""} onerror="this.removeAttribute('src')" />
        <div class="main">
          <div class="row-title">${escapeHtml(b.title || b.url)}</div>
          <div class="row-url">${escapeHtml(b.url)}</div>
        </div>
        <div class="row-actions">
          <button class="text-btn danger" data-remove="${b.id}">Remove</button>
        </div>`;
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-remove]")) return;
        navigateActiveOrNewTab(b.url);
      });
      row.querySelector("[data-remove]").addEventListener("click", async (e) => {
        e.stopPropagation();
        await invoke("remove_bookmark", { id: b.id });
        loadBookmarks();
      });
      list.appendChild(row);
    }
  }

  // ---------- history ----------

  async function loadHistory() {
    const items = await invoke("get_history");
    const list = document.getElementById("history-list");
    list.innerHTML = "";
    if (items.length === 0) {
      list.innerHTML = '<div class="empty-hint">No browsing history yet.</div>';
      return;
    }
    for (const h of items) {
      const row = document.createElement("div");
      row.className = "list-row";
      const fav = faviconUrl(h.url);
      row.innerHTML = `
        <img class="favicon" ${fav ? `src="${fav}"` : ""} onerror="this.removeAttribute('src')" />
        <div class="main">
          <div class="row-title">${escapeHtml(h.title || h.url)}</div>
          <div class="row-url">${escapeHtml(h.url)}</div>
        </div>
        <div class="row-meta">${formatTime(h.visitedAt)}</div>
        <div class="row-actions">
          <button class="text-btn danger" data-remove="${h.id}">Remove</button>
        </div>`;
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-remove]")) return;
        navigateActiveOrNewTab(h.url);
      });
      row.querySelector("[data-remove]").addEventListener("click", async (e) => {
        e.stopPropagation();
        await invoke("delete_history_entry", { id: h.id });
        loadHistory();
      });
      list.appendChild(row);
    }
  }

  document.getElementById("clear-history-btn").addEventListener("click", async () => {
    await invoke("clear_history");
    loadHistory();
  });

  // ---------- downloads ----------

  async function loadDownloads() {
    const items = await invoke("get_downloads");
    const list = document.getElementById("downloads-list");
    list.innerHTML = "";
    if (items.length === 0) {
      list.innerHTML = '<div class="empty-hint">No downloads yet.</div>';
      return;
    }
    for (const d of items) {
      const row = document.createElement("div");
      row.className = "list-row";
      row.innerHTML = `
        <div class="main">
          <div class="row-title">${escapeHtml(d.filename)}</div>
          <div class="row-url">${escapeHtml(d.url)}</div>
        </div>
        <div class="row-meta">${escapeHtml(d.status)}</div>
        <div class="row-actions">
          <button class="text-btn" data-reveal="${d.id}">Show</button>
        </div>`;
      row.querySelector("[data-reveal]").addEventListener("click", (e) => {
        e.stopPropagation();
        invoke("reveal_download", { id: d.id }).catch(() => {});
      });
      list.appendChild(row);
    }
  }

  document.getElementById("clear-downloads-btn").addEventListener("click", async () => {
    await invoke("clear_downloads");
    loadDownloads();
  });

  // ---------- settings ----------

  async function loadSettings() {
    settingsCache = await invoke("get_settings");
    const body = document.getElementById("settings-body");
    const s = settingsCache;
    body.innerHTML = `
      <div class="settings-section">
        <div class="settings-row">
          <div>
            <label class="title">Theme</label>
            <div class="desc">Match system, or force light/dark</div>
          </div>
          <select id="set-theme">
            <option value="system" ${s.theme === "system" ? "selected" : ""}>System</option>
            <option value="light" ${s.theme === "light" ? "selected" : ""}>Light</option>
            <option value="dark" ${s.theme === "dark" ? "selected" : ""}>Dark</option>
          </select>
        </div>
        <div class="settings-row">
          <div>
            <label class="title">Homepage</label>
            <div class="desc">Opened for new tabs. Use "about:newtab" for the blank page</div>
          </div>
          <input type="text" id="set-homepage" value="${escapeHtml(s.homepage)}" />
        </div>
        <div class="settings-row">
          <div>
            <label class="title">Search engine URL</label>
            <div class="desc">%s is replaced with your search query</div>
          </div>
          <input type="text" id="set-search" value="${escapeHtml(s.searchEngineUrl)}" />
        </div>
      </div>
      <div class="settings-section">
        <div class="settings-row">
          <div>
            <label class="title">Suspend inactive tabs</label>
            <div class="desc">Frees a background tab's memory after this many minutes of inactivity. This is the main way this browser keeps RAM usage low &mdash; the tab's page is fully unloaded and reloaded only when you switch back to it. Pinned tabs are never suspended.</div>
          </div>
          <select id="set-suspend">
            <option value="0" ${s.tabSuspendMinutes === 0 ? "selected" : ""}>Never</option>
            <option value="5" ${s.tabSuspendMinutes === 5 ? "selected" : ""}>5 minutes</option>
            <option value="10" ${s.tabSuspendMinutes === 10 ? "selected" : ""}>10 minutes</option>
            <option value="20" ${s.tabSuspendMinutes === 20 ? "selected" : ""}>20 minutes</option>
            <option value="60" ${s.tabSuspendMinutes === 60 ? "selected" : ""}>1 hour</option>
          </select>
        </div>
      </div>
      <div class="settings-section">
        <div class="settings-row">
          <div>
            <label class="title">Block known ad &amp; tracker domains</label>
            <div class="desc">Routes tab traffic through a local filtering proxy that refuses connections to a curated list of ad/analytics/tracker domains, before any bytes are downloaded. Not a full filter-list engine.</div>
          </div>
          <label class="switch">
            <input type="checkbox" id="set-adblock" ${s.adblockEnabled ? "checked" : ""} />
            <span class="track"></span>
          </label>
        </div>
      </div>
    `;

    document.getElementById("set-theme").addEventListener("change", saveSettingsFromForm);
    document.getElementById("set-homepage").addEventListener("change", saveSettingsFromForm);
    document.getElementById("set-search").addEventListener("change", saveSettingsFromForm);
    document.getElementById("set-suspend").addEventListener("change", saveSettingsFromForm);
    document.getElementById("set-adblock").addEventListener("change", saveSettingsFromForm);
  }

  async function saveSettingsFromForm() {
    const next = {
      theme: document.getElementById("set-theme").value,
      homepage: document.getElementById("set-homepage").value || "about:newtab",
      searchEngineUrl: document.getElementById("set-search").value,
      tabSuspendMinutes: parseInt(document.getElementById("set-suspend").value, 10),
      adblockEnabled: document.getElementById("set-adblock").checked,
    };
    settingsCache = await invoke("update_settings", { settings: next });
    applyTheme();
  }

  function applyTheme() {
    const theme = settingsCache ? settingsCache.theme : "system";
    if (theme === "system") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", theme);
    }
  }

  // ---------- helpers ----------

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str ?? "";
    return div.innerHTML;
  }

  function formatTime(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    } catch (_) {
      return "";
    }
  }

  async function navigateActiveOrNewTab(url) {
    await closePanel();
    const tab = activeTab();
    if (tab) {
      invoke("navigate_tab", { id: tab.id, input: url });
    } else {
      invoke("create_tab", { url });
    }
  }

  // ---------- toolbar height reporting ----------

  function reportToolbarHeight() {
    const height = header.getBoundingClientRect().height;
    invoke("set_toolbar_height", { height });
  }

  new ResizeObserver(reportToolbarHeight).observe(header);

  // ---------- events from backend ----------

  listen("tabs-changed", refreshTabs);
  listen("downloads-changed", () => {
    if (openPanelId === "panel-downloads") loadDownloads();
  });

  // ---------- boot ----------

  (async () => {
    settingsCache = await invoke("get_settings");
    applyTheme();
    reportToolbarHeight();
    await refreshTabs();
    if (tabs.length === 0) {
      await invoke("create_tab", {});
    }
  })();

  if (window.matchMedia) {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      // CSS handles the actual repaint via the media query; nothing to do here
      // unless the user has explicitly overridden the theme.
    });
  }
})();
