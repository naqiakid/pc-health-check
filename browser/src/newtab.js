// This page runs inside an ordinary (untrusted-origin) tab webview, so it has no
// Tauri IPC access by design -- it can't read the user's configured search engine
// from Settings. It always searches via DuckDuckGo; the address bar in the chrome
// toolbar respects the configured search engine for everything else.
(() => {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = input.value.trim();
    if (!raw) return;

    const looksLikeUrl =
      raw.startsWith("http://") ||
      raw.startsWith("https://") ||
      (!raw.includes(" ") && raw.includes(".") && !raw.startsWith("."));

    if (raw.startsWith("http://") || raw.startsWith("https://")) {
      window.location.href = raw;
    } else if (looksLikeUrl) {
      window.location.href = `https://${raw}`;
    } else {
      window.location.href = `https://duckduckgo.com/?q=${encodeURIComponent(raw)}`;
    }
  });
})();
