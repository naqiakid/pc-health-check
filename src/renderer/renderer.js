const scanBtn = document.getElementById('scanBtn');
const techBtn = document.getElementById('techBtn');
const saveBtn = document.getElementById('saveBtn');
const statusLabel = document.getElementById('statusLabel');
const results = document.getElementById('results');
const techModal = document.getElementById('techModal');
const techText = document.getElementById('techText');
const techCloseBtn = document.getElementById('techCloseBtn');

function renderFinding(finding) {
  const card = document.createElement('div');
  const severity = finding.severity || 'warning';
  card.className = 'card ' + severity;

  const title = document.createElement('div');
  title.className = 'card-title ' + severity;
  title.textContent = finding.title;
  card.appendChild(title);

  const detail = document.createElement('div');
  detail.className = 'card-detail';
  detail.textContent = finding.detail;
  card.appendChild(detail);

  if (finding.fixKind && finding.fixKind !== 'none') {
    const btn = document.createElement('button');
    btn.className = 'fix-button';
    btn.textContent = finding.fixLabel;
    btn.addEventListener('click', () => window.api.runFix(finding));
    card.appendChild(btn);
  }

  if (finding.manualHint) {
    const hint = document.createElement('div');
    hint.className = 'card-hint';
    hint.textContent = 'Tip: ' + finding.manualHint;
    card.appendChild(hint);
  }

  return card;
}

scanBtn.addEventListener('click', async () => {
  scanBtn.disabled = true;
  saveBtn.disabled = true;
  techBtn.disabled = true;
  statusLabel.textContent = 'Scanning... this takes a few seconds.';
  results.innerHTML = '';

  try {
    const result = await window.api.runScan();

    if (!result.findings.length) {
      results.appendChild(
        renderFinding({
          title: 'Your PC looks healthy!',
          detail: "We didn't find any obvious problems with your memory, processor, disk space, startup programs, drivers, disk health, or crash history.",
          severity: 'good',
          fixKind: 'none',
        })
      );
    } else {
      for (const finding of result.findings) {
        results.appendChild(renderFinding(finding));
      }
    }

    statusLabel.textContent = 'Scan complete at ' + new Date().toLocaleTimeString();
    saveBtn.disabled = false;
    techBtn.disabled = false;
  } catch (err) {
    results.innerHTML = '';
    const errDiv = document.createElement('div');
    errDiv.className = 'card';
    errDiv.textContent = 'Error during scan: ' + err.message;
    results.appendChild(errDiv);
    statusLabel.textContent = 'Scan failed.';
  }

  scanBtn.disabled = false;
});

saveBtn.addEventListener('click', () => window.api.saveReport());

techBtn.addEventListener('click', async () => {
  const report = await window.api.getTechnicalReport();
  techText.textContent = report || '';
  techModal.classList.remove('hidden');
});

techCloseBtn.addEventListener('click', () => techModal.classList.add('hidden'));
