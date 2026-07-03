const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const scan = require('./scan');
const fixes = require('./fixes');

let mainWindow;
let lastTechnicalReport = '';

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 720,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('scan', async () => {
  const result = await scan.getFullReport();
  lastTechnicalReport = `PC HEALTH CHECK REPORT - ${new Date().toString()}\n\n${result.technicalText}`;
  return result;
});

ipcMain.handle('get-technical-report', () => lastTechnicalReport);

ipcMain.handle('save-report', async () => {
  if (!lastTechnicalReport) return { ok: false };
  const defaultName = `PCHealthCheck_Report_${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Report',
    defaultPath: path.join(os.homedir(), 'Desktop', defaultName),
    filters: [{ name: 'Text Files', extensions: ['txt'] }],
  });
  if (canceled || !filePath) return { ok: false };
  fs.writeFileSync(filePath, lastTechnicalReport, 'utf8');
  shell.openPath(filePath);
  return { ok: true, filePath };
});

ipcMain.handle('fix', async (event, finding) => {
  if (finding.fixKind === 'closeProcess') {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Cancel', 'Close Program'],
      defaultId: 0,
      cancelId: 0,
      title: 'Close Program',
      message: `This will close '${finding.fixData.friendlyName}'. Any unsaved work in that program could be lost.`,
      detail: 'Are you sure you want to close it?',
    });
    if (response !== 1) return { ok: false, cancelled: true };
    const result = fixes.closeProcess(finding.fixData.pid);
    await dialog.showMessageBox(mainWindow, {
      type: result.ok ? 'info' : 'error',
      title: 'Close Program',
      message: result.ok
        ? `'${finding.fixData.friendlyName}' has been closed.`
        : `Could not close '${finding.fixData.friendlyName}': ${result.error}`,
    });
    return result;
  }

  if (finding.fixKind === 'cleanTemp') {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['Cancel', 'Clean Up'],
      defaultId: 1,
      cancelId: 0,
      title: 'Clean Up Temporary Files',
      message: `This deletes temporary and leftover files your apps no longer need (about ${finding.fixData.sizeGB} GB). It's safe and similar to a built-in disk cleanup tool.`,
      detail: 'Continue?',
    });
    if (response !== 1) return { ok: false, cancelled: true };
    const result = fixes.cleanTemp(finding.fixData.paths);
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Cleanup Complete',
      message: 'Done! Temporary files have been cleaned up. Run the scan again to see the change.',
    });
    return result;
  }

  if (finding.fixKind === 'openStartupManager') {
    const result = fixes.openStartupManager();
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Manage Startup Programs',
      message:
        os.platform() === 'win32'
          ? "Task Manager is opening. Click the 'Startup apps' tab, then right-click anything you don't need running automatically and choose Disable."
          : os.platform() === 'darwin'
          ? 'System Settings is opening to Login Items. Remove anything you don\'t need running automatically.'
          : 'Look for "Startup Applications" or your desktop environment\'s autostart settings, then disable anything you don\'t need.',
    });
    return result;
  }

  if (finding.fixKind === 'openCrashHistory') {
    const result = fixes.openCrashHistory();
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Crash History',
      message:
        os.platform() === 'win32'
          ? "Reliability Monitor is opening. It shows a timeline of crashes and errors - click any red X for details."
          : os.platform() === 'darwin'
          ? "Console is opening. Look under 'Crash Reports' in the sidebar to see recent crashes."
          : "Run 'journalctl -k -p err' in a terminal to see the details.",
    });
    return result;
  }

  if (finding.fixKind === 'openDeviceManager') {
    const result = fixes.openDeviceManager();
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Device Manager',
      message:
        "Device Manager is opening. Right-click any device with a yellow warning icon and choose 'Update driver'.",
    });
    return result;
  }

  return { ok: false, error: 'Unknown fix kind' };
});
