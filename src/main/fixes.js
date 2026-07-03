const os = require('os');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

function closeProcess(pid) {
  try {
    process.kill(pid);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function cleanTemp(paths) {
  let cleaned = 0;
  let failed = 0;
  for (const dirPath of paths) {
    let items;
    try {
      items = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      const fullPath = path.join(dirPath, item.name);
      try {
        fs.rmSync(fullPath, { recursive: true, force: true });
        cleaned++;
      } catch {
        failed++;
      }
    }
  }
  return { ok: true, cleaned, failed };
}

function openStartupManager() {
  const platform = os.platform();
  try {
    if (platform === 'win32') {
      exec('start taskmgr.exe', { windowsHide: false });
    } else if (platform === 'darwin') {
      exec('open "x-apple.systempreferences:com.apple.LoginItems-Settings.extension"');
    } else {
      exec('gnome-session-properties || xdg-open ~/.config/autostart');
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function openCrashHistory() {
  const platform = os.platform();
  try {
    if (platform === 'win32') {
      exec('start perfmon /rel', { windowsHide: false });
    } else if (platform === 'darwin') {
      exec('open -a Console');
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function openDeviceManager() {
  const platform = os.platform();
  try {
    if (platform === 'win32') {
      exec('start devmgmt.msc', { windowsHide: false });
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { closeProcess, cleanTemp, openStartupManager, openCrashHistory, openDeviceManager };
