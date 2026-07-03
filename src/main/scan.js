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
      severity: 'warning',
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
      severity: 'warning',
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
        severity: 'warning',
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
      severity: 'warning',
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
      severity: 'warning',
      fixKind: 'openStartupManager',
      fixLabel: 'Manage startup programs',
      fixData: {},
      manualHint: "Disable anything you don't recognize or don't need every time you turn on your PC.",
    });
  }

  return { text: tech, findings };
}

function parseDotNetDate(value) {
  const match = /\/Date\((\d+)\)\//.exec(value || '');
  return match ? new Date(Number(match[1])) : null;
}

async function getCrashSection() {
  const platform = os.platform();
  let tech = '--- CRASH / UNEXPECTED SHUTDOWN HISTORY (last 30 days) ---\n';
  const findings = [];

  if (platform === 'win32') {
    try {
      const { stdout } = await execAsync(
        `powershell -NoProfile -Command "$e = Get-WinEvent -FilterHashtable @{LogName='System'; Id=41,1001; StartTime=(Get-Date).AddDays(-30)} -ErrorAction SilentlyContinue; if ($e) { $e | Select-Object TimeCreated,Id | ConvertTo-Json -Compress } else { '[]' }"`,
        { windowsHide: true, maxBuffer: 1024 * 1024 }
      );
      const parsed = JSON.parse(stdout.trim() || '[]');
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const events = arr
        .map((e) => ({ id: e.Id, date: parseDotNetDate(e.TimeCreated) }))
        .filter((e) => e.date)
        .sort((a, b) => b.date - a.date);

      tech += `${events.length} unexpected shutdown/crash event(s) found.\n`;
      for (const e of events.slice(0, 10)) {
        tech += `  ${e.date.toLocaleString()}   Event ID ${e.id}\n`;
      }
      tech += '\n';

      if (events.length >= 2) {
        const mostRecent = events[0].date;
        const severity = events.length >= 5 ? 'critical' : 'warning';
        findings.push({
          title:
            events.length >= 5
              ? 'Your PC has crashed or restarted unexpectedly many times'
              : 'Your PC has shut down or restarted unexpectedly',
          detail: `Windows recorded ${events.length} unexpected shutdowns or crashes in the last 30 days. The most recent was on ${mostRecent.toLocaleDateString()} at ${mostRecent.toLocaleTimeString()}. Common causes include faulty RAM, overheating, a failing power supply, or outdated drivers.`,
          severity,
          fixKind: 'openCrashHistory',
          fixLabel: 'View crash history details',
          fixData: {},
          manualHint:
            "To rule out bad memory, search for 'Windows Memory Diagnostic' in the Start menu and run it (it restarts your PC to test). If this keeps happening, it's worth having the hardware checked.",
        });
      }
    } catch {
      tech += 'Could not read crash history.\n\n';
    }
  } else if (platform === 'darwin') {
    try {
      const dir = path.join(os.homedir(), 'Library', 'Logs', 'DiagnosticReports');
      if (fs.existsSync(dir)) {
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
        const files = fs.readdirSync(dir).filter((f) => /\.(crash|ips|panic)$/.test(f));
        const recent = files.filter((f) => {
          try {
            return fs.statSync(path.join(dir, f)).mtimeMs >= cutoff;
          } catch {
            return false;
          }
        });
        tech += `${recent.length} crash report(s) found.\n\n`;
        if (recent.length >= 3) {
          findings.push({
            title: 'Your Mac has crashed or had app failures recently',
            detail: `macOS recorded ${recent.length} crash reports in the last 30 days. This can point to a specific app misbehaving, or in rarer cases faulty memory or overheating.`,
            severity: recent.length >= 8 ? 'critical' : 'warning',
            fixKind: 'openCrashHistory',
            fixLabel: 'View crash reports',
            fixData: {},
            manualHint: 'Look at which app appears most often in the reports - that app is usually the culprit.',
          });
        }
      } else {
        tech += 'No diagnostic reports folder found.\n\n';
      }
    } catch {
      tech += 'Could not read crash history.\n\n';
    }
  } else {
    try {
      const { stdout } = await execAsync(
        'journalctl -k -p err --since "-30 days" --no-pager -q 2>/dev/null | tail -200'
      );
      const lines = stdout.split('\n').filter(Boolean);
      tech += `${lines.length} kernel error log line(s) found.\n\n`;
      if (lines.length >= 20) {
        findings.push({
          title: 'Your system logged kernel errors recently',
          detail: `The system journal recorded ${lines.length} kernel-level error messages in the last 30 days, which can be a sign of driver or hardware issues.`,
          severity: 'warning',
          fixKind: 'none',
          fixData: {},
          manualHint: "Run 'journalctl -k -p err' in a terminal to see the details.",
        });
      }
    } catch {
      tech += 'Could not read crash history (journalctl not available).\n\n';
    }
  }

  return { text: tech, findings };
}

async function getDeviceSection() {
  const platform = os.platform();
  let tech = '--- DEVICE / DRIVER PROBLEMS ---\n';
  const findings = [];

  if (platform === 'win32') {
    try {
      const { stdout } = await execAsync(
        `powershell -NoProfile -Command "$d = Get-CimInstance Win32_PnPEntity | Where-Object { $_.ConfigManagerErrorCode -ne 0 }; if ($d) { $d | Select-Object Name,ConfigManagerErrorCode | ConvertTo-Json -Compress } else { '[]' }"`,
        { windowsHide: true, maxBuffer: 1024 * 1024 }
      );
      const parsed = JSON.parse(stdout.trim() || '[]');
      const problemDevices = (Array.isArray(parsed) ? parsed : [parsed]).filter((d) => d && d.Name);

      tech += `${problemDevices.length} device(s) with driver problems.\n`;
      for (const d of problemDevices) {
        tech += `  ${d.Name}   (error code ${d.ConfigManagerErrorCode})\n`;
      }
      tech += '\n';

      if (problemDevices.length > 0) {
        const names = problemDevices.slice(0, 5).map((d) => d.Name).join(', ');
        findings.push({
          title: `${problemDevices.length} device${problemDevices.length === 1 ? ' has' : 's have'} a driver problem`,
          detail: `Windows has detected a problem with: ${names}. This usually means a driver is missing, outdated, or corrupted - it can cause that device (or your whole PC) to misbehave or crash.`,
          severity: 'warning',
          fixKind: 'openDeviceManager',
          fixLabel: 'Open Device Manager',
          fixData: {},
          manualHint:
            "Right-click the device with the yellow warning icon and choose 'Update driver'. If that doesn't help, try 'Uninstall device' then restart your PC to let Windows reinstall it.",
        });
      }
    } catch {
      tech += 'Could not check device/driver status.\n\n';
    }
  } else if (platform === 'linux') {
    try {
      const { stdout } = await execAsync('lspci -k 2>/dev/null');
      const blocks = stdout.split(/\n(?=\S)/).filter(Boolean);
      const noDriver = blocks.filter((b) => !/Kernel driver in use/.test(b) && /^\S/.test(b));
      tech += `${noDriver.length} PCI device(s) appear to have no driver loaded.\n\n`;
      if (noDriver.length > 0) {
        findings.push({
          title: `${noDriver.length} device${noDriver.length === 1 ? '' : 's'} may be missing a driver`,
          detail: `${noDriver.length} PCI device(s) reported by "lspci -k" don't have a kernel driver currently in use. This can mean missing hardware support.`,
          severity: 'warning',
          fixKind: 'none',
          fixData: {},
          manualHint: 'Run "lspci -k" in a terminal to see which devices are affected and search your distro\'s docs for the right driver package.',
        });
      }
    } catch {
      tech += 'Could not check device/driver status (lspci not available).\n\n';
    }
  } else {
    tech += 'Not available on this operating system.\n\n';
  }

  return { text: tech, findings };
}

async function getDiskHealthSection() {
  const platform = os.platform();
  let tech = '--- DISK HEALTH ---\n';
  const findings = [];

  if (platform === 'win32') {
    try {
      const { stdout } = await execAsync(
        `powershell -NoProfile -Command "Get-PhysicalDisk | Select-Object FriendlyName,HealthStatus,OperationalStatus | ConvertTo-Json -Compress"`,
        { windowsHide: true, maxBuffer: 1024 * 1024 }
      );
      const parsed = JSON.parse(stdout.trim() || '[]');
      const disks = Array.isArray(parsed) ? parsed : [parsed];

      for (const d of disks) {
        tech += `  ${d.FriendlyName}   Health: ${d.HealthStatus}   Status: ${d.OperationalStatus}\n`;
      }
      tech += '\n';

      const failing = disks.filter((d) => d.HealthStatus && d.HealthStatus !== 'Healthy');
      for (const d of failing) {
        findings.push({
          title: `Your disk '${d.FriendlyName}' may be failing`,
          detail: `Windows reports this disk's health as '${d.HealthStatus}'. A failing disk can cause crashes, freezes, and data loss. Back up your important files as soon as possible.`,
          severity: 'critical',
          fixKind: 'none',
          fixData: {},
          manualHint: 'Back up your files now, then consider replacing the drive - a hardware store or PC technician can confirm and swap it.',
        });
      }
    } catch {
      tech += 'Could not check disk health.\n\n';
    }
  } else if (platform === 'darwin') {
    try {
      const { stdout: listOut } = await execAsync('diskutil list -plist internal 2>/dev/null || diskutil list');
      const diskIds = [...listOut.matchAll(/\/dev\/(disk\d+)/g)].map((m) => m[1]);
      const uniqueIds = [...new Set(diskIds)];
      for (const id of uniqueIds.slice(0, 4)) {
        try {
          const { stdout } = await execAsync(`diskutil info /dev/${id}`);
          const match = /SMART Status:\s*(.+)/.exec(stdout);
          const status = match ? match[1].trim() : 'Not Supported';
          tech += `  /dev/${id}   SMART: ${status}\n`;
          if (status && !/Verified|Not Supported/i.test(status)) {
            findings.push({
              title: `Your disk (/dev/${id}) may be failing`,
              detail: `macOS reports its SMART status as '${status}'. A failing disk can cause crashes, freezes, and data loss. Back up your important files as soon as possible.`,
              severity: 'critical',
              fixKind: 'none',
              fixData: {},
              manualHint: 'Back up your files now using Time Machine or another backup tool, then have the drive checked or replaced.',
            });
          }
        } catch {
          // skip this disk
        }
      }
      tech += '\n';
    } catch {
      tech += 'Could not check disk health.\n\n';
    }
  } else {
    try {
      const { stdout } = await execAsync('lsblk -dno NAME 2>/dev/null');
      const disks = stdout.split('\n').map((s) => s.trim()).filter(Boolean);
      let smartAvailable = true;
      for (const d of disks) {
        try {
          const { stdout: smartOut } = await execAsync(`smartctl -H /dev/${d} 2>/dev/null`);
          const failed = /FAILED|Pre-fail/i.test(smartOut) && !/PASSED/i.test(smartOut);
          tech += `  /dev/${d}   ${failed ? 'FAILING' : 'OK (smartctl)'}\n`;
          if (failed) {
            findings.push({
              title: `Your disk (/dev/${d}) may be failing`,
              detail: `smartctl reports this disk is failing its health check. A failing disk can cause crashes, freezes, and data loss. Back up your important files as soon as possible.`,
              severity: 'critical',
              fixKind: 'none',
              fixData: {},
              manualHint: 'Back up your files now, then replace the drive.',
            });
          }
        } catch {
          smartAvailable = false;
        }
      }
      if (!smartAvailable) tech += '  smartctl not available - install smartmontools to check disk health.\n';
      tech += '\n';
    } catch {
      tech += 'Could not check disk health (smartctl not available).\n\n';
    }
  }

  return { text: tech, findings };
}

async function getFullReport() {
  const [ram, cpu, disk, startup, crash, devices, diskHealth] = await Promise.all([
    getRamSection(),
    getCpuSection(),
    getDiskSection(),
    getStartupSection(),
    getCrashSection(),
    getDeviceSection(),
    getDiskHealthSection(),
  ]);

  const sections = [diskHealth, crash, devices, ram, cpu, disk, startup];
  const findings = sections.flatMap((s) => s.findings);
  const technicalText = sections.map((s) => s.text).join('');

  return { findings, technicalText };
}

module.exports = { getFullReport, friendlyName, getTempPaths };
