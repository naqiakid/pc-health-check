const si = require('systeminformation');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);

const FRIENDLY_NAMES = {
  chrome: 'Google Chrome',
  'google chrome': 'Google Chrome',
  msedge: 'Microsoft Edge',
  firefox: 'Mozilla Firefox',
  opera: 'Opera Browser',
  explorer: 'Windows File Explorer',
  finder: 'Finder',
  msmpeng: 'Windows Security (antivirus)',
  searchindexer: 'Windows Search',
  searchapp: 'Windows Search',
  dwm: 'Windows Desktop (visual effects)',
  svchost: 'A Windows background service',
  'memory compression': 'Windows Memory Management',
  discord: 'Discord',
  spotify: 'Spotify',
  teams: 'Microsoft Teams',
  onedrive: 'OneDrive',
  code: 'Visual Studio Code',
  node: 'A Node.js program',
  python: 'A Python program',
  python3: 'A Python program',
  powershell: 'PowerShell',
  steam: 'Steam',
  windowserver: 'macOS Window Server',
  systemd: 'A Linux system service',
};

function friendlyName(rawName) {
  if (!rawName) return 'An unknown program';
  const key = rawName.toLowerCase().replace(/\.exe$/, '');
  return FRIENDLY_NAMES[key] || rawName;
}

function formatGB(bytes) {
  return Math.round((bytes / 1024 / 1024 / 1024) * 100) / 100;
}

function formatMB(bytes) {
  return Math.round((bytes / 1024 / 1024) * 10) / 10;
}

function getTempPaths() {
  const platform = os.platform();
  if (platform === 'win32') {
    return [os.tmpdir(), 'C:\\Windows\\Temp'];
  } else if (platform === 'darwin') {
    return [os.tmpdir()];
  } else {
    return [os.tmpdir(), path.join(os.homedir(), '.cache')];
  }
}

function getFolderSizeBytes(dirPath) {
  let total = 0;
  let items;
  try {
    items = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const item of items) {
    const fullPath = path.join(dirPath, item.name);
    try {
      if (item.isDirectory() && !item.isSymbolicLink()) {
        total += getFolderSizeBytes(fullPath);
      } else if (item.isFile()) {
        total += fs.statSync(fullPath).size;
      }
    } catch {
      // skip files we can't read
    }
  }
  return total;
}

async function getStartupItems() {
  const platform = os.platform();
  try {
    if (platform === 'win32') {
      const { stdout } = await execAsync(
        'powershell -NoProfile -Command "Get-CimInstance Win32_StartupCommand | Select-Object Name,Location | ConvertTo-Json -Compress"',
        { windowsHide: true }
      );
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      return arr.map((i) => i.Name).filter(Boolean);
    } else if (platform === 'darwin') {
      const { stdout } = await execAsync(
        `osascript -e 'tell application "System Events" to get the name of every login item'`
      );
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      return trimmed.split(',').map((s) => s.trim()).filter(Boolean);
    } else {
      const autostartDir = path.join(os.homedir(), '.config', 'autostart');
      if (!fs.existsSync(autostartDir)) return [];
      const files = fs.readdirSync(autostartDir).filter((f) => f.endsWith('.desktop'));
      const names = [];
      for (const f of files) {
        try {
          const content = fs.readFileSync(path.join(autostartDir, f), 'utf8');
          if (/^Hidden=true/m.test(content) || /^NoDisplay=true/m.test(content)) continue;
          const match = content.match(/^Name=(.+)$/m);
          names.push(match ? match[1].trim() : f.replace('.desktop', ''));
        } catch {
          // skip unreadable file
        }
      }
      return names;
    }
  } catch {
    return [];
  }
}

async function getRamSection() {
  const mem = await si.mem();
  const totalGB = formatGB(mem.total);
  const usedBytes = mem.total - mem.available;
  const usedPct = Math.round((usedBytes / mem.total) * 1000) / 10;

  const { list } = await si.processes();
  const topRam = [...list]
    .filter((p) => p.memRss)
    .sort((a, b) => b.memRss - a.memRss)
    .slice(0, 8)
    .map((p) => ({ name: p.name, pid: p.pid, ramMB: formatMB(p.memRss * 1024) }));

  let tech = '--- MEMORY (RAM) ---\n';
  tech += `Total: ${totalGB} GB   Used: ${usedPct}%   Available: ${formatGB(mem.available)} GB\n`;
  tech += 'Top memory-consuming processes:\n';
  for (const p of topRam) {
    tech += `  ${p.name.padEnd(28)} PID ${String(p.pid).padEnd(8)} ${p.ramMB} MB\n`;
  }
  tech += '\n';

  const findings = [];
  if (usedPct >= 85 && topRam.length) {
    const top1 = topRam[0];
    const friendly = friendlyName(top1.name);
    findings.push({
      title: 'Your memory (RAM) is almost full',
      detail: `Your PC is using ${usedPct}% of its ${totalGB} GB of memory. When memory runs low, programs can freeze, lag, or respond slowly. Right now, '${friendly}' is using the most memory (${top1.ramMB} MB).`,
      fixKind: 'closeProcess',
      fixLabel: `Close ${friendly}`,
      fixData: { pid: top1.pid, friendlyName: friendly },
      manualHint: "You can also close it yourself by clicking the X on its window, or restart your computer to clear memory.",
    });
  }

  return { text: tech, findings };
}

async function getCpuSection() {
  await si.currentLoad();
  await si.processes();
  await new Promise((r) => setTimeout(r, 1000));
  const load = await si.currentLoad();
  const { list } = await si.processes();

  const overallLoad = Math.round(load.currentLoad * 10) / 10;
  const topCpu = [...list]
    .filter((p) => p.cpu && p.cpu > 0.05)
    .sort((a, b) => b.cpu - a.cpu)
    .slice(0, 8)
    .map((p) => ({ name: p.name, pid: p.pid, pct: Math.round(p.cpu * 10) / 10 }));

  let tech = '--- PROCESSOR (CPU) ---\n';
  tech += `Overall CPU load: ${overallLoad}%   Logical cores: ${load.cpus ? load.cpus.length : 'unknown'}\n`;
  tech += 'Top CPU-consuming processes:\n';
  for (const p of topCpu) {
    tech += `  ${p.name.padEnd(28)} PID ${String(p.pid).padEnd(8)} ${p.pct}%\n`;
  }
  tech += '\n';

  const findings = [];
  if (overallLoad >= 80 && topCpu.length) {
    const top1 = topCpu[0];
    const friendly = friendlyName(top1.name);
    findings.push({
      title: 'Your processor is working very hard',
      detail: `Your CPU is at ${overallLoad}% usage. This can make your whole computer feel sluggish or unresponsive. '${friendly}' is using the most processing power right now (${top1.pct}%).`,
      fixKind: 'closeProcess',
      fixLabel: `Close ${friendly}`,
      fixData: { pid: top1.pid, friendlyName: friendly },
      manualHint: 'You can also close it yourself, or wait a moment - some programs only spike briefly.',
    });
  }

  return { text: tech, findings };
}

async function getDiskSection() {
  const fsSize = await si.fsSize();
  const tempPaths = getTempPaths();
  const tempBytes = tempPaths.reduce((sum, p) => sum + getFolderSizeBytes(p), 0);
  const tempGB = formatGB(tempBytes);

  let tech = '--- DISK SPACE ---\n';
  const findings = [];
  let lowDiskFound = false;

  const realDrives = fsSize.filter((d) => d.size > 1024 * 1024 * 1024);
  for (const d of realDrives) {
    const usedPct = d.use != null ? Math.round(d.use * 10) / 10 : Math.round(((d.size - d.available) / d.size) * 1000) / 10;
    const freeGB = formatGB(d.size - d.used);
    const totalGB = formatGB(d.size);
    tech += `  ${d.mount}   ${freeGB} GB free of ${totalGB} GB   (${usedPct}% used)\n`;

    if (usedPct >= 90) {
      lowDiskFound = true;
      findings.push({
        title: `Drive ${d.mount} is almost full`,
        detail: `Drive ${d.mount} only has ${freeGB} GB free out of ${totalGB} GB (${usedPct}% used). A nearly-full drive can slow your computer down and cause errors when saving files.`,
        fixKind: 'cleanTemp',
        fixLabel: `Free up space now (~${tempGB} GB)`,
        fixData: { paths: tempPaths, sizeGB: tempGB },
        manualHint: 'You can also uninstall apps you no longer use, or move large files like videos to an external drive or cloud storage.',
      });
    }
  }
  tech += '\n--- TEMPORARY / CACHE FILES ---\n';
  for (const p of tempPaths) {
    tech += `  ${p.padEnd(55)} ${formatMB(getFolderSizeBytes(p))} MB\n`;
  }
  tech += '\n';

  if (!lowDiskFound && tempBytes >= 1024 * 1024 * 1024) {
    findings.push({
      title: 'You have wasted space from temporary files',
      detail: `About ${tempGB} GB is being used by temporary and leftover cache files that your apps don't need anymore.`,
      fixKind: 'cleanTemp',
      fixLabel: `Free up space now (~${tempGB} GB)`,
      fixData: { paths: tempPaths, sizeGB: tempGB },
      manualHint: "This is safe to clean and similar to running your operating system's built-in disk cleanup tool.",
    });
  }

  return { text: tech, findings };
}

async function getStartupSection() {
  const items = await getStartupItems();

  let tech = '--- STARTUP PROGRAMS ---\n';
  tech += `${items.length} program(s) launch automatically when you log in:\n`;
  for (const name of items) {
    tech += `  ${name}\n`;
  }
  tech += '\n';

  const findings = [];
  if (items.length >= 10) {
    const sampleNames = items.slice(0, 5).map(friendlyName).join(', ');
    findings.push({
      title: `${items.length} programs launch automatically when you turn on your PC`,
      detail: `Every extra startup program adds to the time your computer takes to boot up, and many keep using resources in the background even when you're not using them. Examples: ${sampleNames}.`,
      fixKind: 'openStartupManager',
      fixLabel: 'Manage startup programs',
      fixData: {},
      manualHint: "Disable anything you don't recognize or don't need every time you turn on your PC.",
    });
  }

  return { text: tech, findings };
}

async function getFullReport() {
  const [ram, cpu, disk, startup] = await Promise.all([
    getRamSection(),
    getCpuSection(),
    getDiskSection(),
    getStartupSection(),
  ]);

  const findings = [...ram.findings, ...cpu.findings, ...disk.findings, ...startup.findings];
  const technicalText = ram.text + cpu.text + disk.text + startup.text;

  return { findings, technicalText };
}

module.exports = { getFullReport, friendlyName, getTempPaths };
