const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  runScan: () => ipcRenderer.invoke('scan'),
  runFix: (finding) => ipcRenderer.invoke('fix', finding),
  saveReport: () => ipcRenderer.invoke('save-report'),
  getTechnicalReport: () => ipcRenderer.invoke('get-technical-report'),
});
