# PC Health Check

A friendly desktop app that checks your computer's memory, CPU, disk space, and startup
programs for anything slowing it down — and offers one-click fixes. Works on Windows, macOS,
and Linux.

## For users

Download the installer for your operating system from the
[Releases](../../releases) page and run it:

- **Windows**: `PC Health Check Setup x.x.x.exe`
- **macOS**: `PC Health Check-x.x.x.dmg`
- **Linux**: `PC Health Check-x.x.x.AppImage` or the `.deb` package

Then open the app and click **Run Scan**.

## For developers

```
npm install
npm start          # run in development
npm run dist:win   # build a Windows installer (run on Windows)
npm run dist:mac    # build a macOS installer (run on macOS)
npm run dist:linux  # build a Linux installer (run on Linux)
```

electron-builder can't cross-compile installers for other OSes (e.g. you can't build a signed
`.dmg` from Windows), so `.github/workflows/build.yml` builds all three platforms in CI and
attaches them to a GitHub Release whenever a tag like `v1.0.0` is pushed:

```
git tag v1.0.0
git push origin v1.0.0
```

### Project structure

```
src/
  main/       Electron main process: system scanning (scan.js) and fix actions (fixes.js)
  preload/    contextBridge API exposed to the renderer (no direct Node access in the UI)
  renderer/   The UI (plain HTML/CSS/JS, no framework)
build/
  icon.png    App icon (electron-builder generates platform-specific formats from this)
```

### Notes

- The Windows/macOS builds are unsigned (no code-signing certificate configured), so first
  launch will show a SmartScreen/Gatekeeper warning. Users can click "More info > Run anyway"
  (Windows) or right-click > Open (macOS). Buying a code-signing certificate removes this.
- Startup-item detection and "Manage startup programs" differ per OS: Windows opens Task
  Manager, macOS opens System Settings > Login Items, Linux shows manual instructions since
  there's no single standard GUI across desktop environments.
