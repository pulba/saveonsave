const STORAGE_KEY = 'dv_sync_config_v1';
const WORKFLOW_FILE = 'sync-telegram.yml';

const els = {
  repoInput: document.getElementById('repoInput'),
  branchInput: document.getElementById('branchInput'),
  tokenInput: document.getElementById('tokenInput'),
  configForm: document.getElementById('configForm'),
  clearTokenBtn: document.getElementById('clearTokenBtn'),
  dispatchForm: document.getElementById('dispatchForm'),
  creatorsInput: document.getElementById('creatorsInput'),
  dispatchBtn: document.getElementById('dispatchBtn'),
  dispatchStatus: document.getElementById('dispatchStatus'),
  quickChips: document.getElementById('quickChips'),
  runsContainer: document.getElementById('runsContainer'),
  archiveContainer: document.getElementById('archiveContainer'),
  archiveTotalBadge: document.getElementById('archiveTotalBadge'),
  repoBadge: document.getElementById('repoBadge'),
  pollingBadge: document.getElementById('pollingBadge'),
  refreshBtn: document.getElementById('refreshBtn'),
};

let pollTimer = null;

function loadConfig() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveConfig(cfg) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

function getConfigFromUI() {
  return {
    repo: els.repoInput.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, ''),
    branch: els.branchInput.value.trim() || 'main',
    token: els.tokenInput.value.trim(),
  };
}

function setStatus(text, type = '') {
  els.dispatchStatus.textContent = text;
  els.dispatchStatus.className = 'status' + (type ? ` status-${type}` : '');
}

async function githubFetch(path, { method = 'GET', body = null, raw = false } = {}) {
  const { repo, token } = getConfigFromUI();
  if (!repo || !repo.includes('/')) {
    throw new Error('Format repository harus owner/repo.');
  }

  const headers = {
    Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  if (res.status === 204) {
    return null;
  }

  const text = await res.text();
  if (!res.ok) {
    let msg = `GitHub API ${res.status}`;
    try {
      const parsed = JSON.parse(text);
      if (parsed.message) msg = `${msg}: ${parsed.message}`;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(msg);
  }

  return raw ? text : JSON.parse(text);
}

function renderEmpty(container, msg) {
  container.replaceChildren();
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = msg;
  container.appendChild(p);
}

function statusBadgeClass(run) {
  if (run.status !== 'completed') return 'badge badge-warn';
  return run.conclusion === 'success' ? 'badge badge-ok' : 'badge badge-err';
}

function statusLabel(run) {
  if (run.status !== 'completed') return run.status;
  return run.conclusion || 'completed';
}

function renderRuns(runs) {
  if (!runs || runs.length === 0) {
    renderEmpty(els.runsContainer, 'Belum ada workflow run.');
    return;
  }

  els.runsContainer.replaceChildren();
  for (const run of runs) {
    const item = document.createElement('div');
    item.className = 'list-item';

    const left = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = `#${run.run_number} — ${run.event}`;
    const meta = document.createElement('div');
    meta.className = 'item-meta';
    meta.textContent = new Date(run.created_at).toLocaleString('id-ID');
    left.append(title, meta);

    const right = document.createElement('div');
    right.className = 'actions';
    const badge = document.createElement('span');
    badge.className = statusBadgeClass(run);
    badge.textContent = statusLabel(run);

    const link = document.createElement('a');
    link.href = run.html_url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Log';

    right.append(badge, link);
    item.append(left, right);
    els.runsContainer.appendChild(item);
  }
}

function renderQuickChips(creators) {
  els.quickChips.replaceChildren();
  for (const name of creators) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = name;
    btn.addEventListener('click', () => {
      const current = els.creatorsInput.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!current.includes(name)) {
        current.push(name);
      }
      els.creatorsInput.value = current.join(', ');
    });
    els.quickChips.appendChild(btn);
  }
}

function renderArchive(archive) {
  const entries = Object.entries(archive || {});
  const total = entries.reduce((acc, [, ids]) => acc + (Array.isArray(ids) ? ids.length : 0), 0);
  els.archiveTotalBadge.textContent = `${total} video`;

  if (entries.length === 0) {
    renderEmpty(els.archiveContainer, 'Belum ada data di archive.json.');
    return;
  }

  entries.sort((a, b) => b[1].length - a[1].length);
  els.archiveContainer.replaceChildren();

  for (const [creator, ids] of entries) {
    const item = document.createElement('div');
    item.className = 'list-item';

    const name = document.createElement('span');
    name.textContent = creator;

    const count = document.createElement('span');
    count.className = 'badge badge-muted';
    count.textContent = `${ids.length} video`;

    item.append(name, count);
    els.archiveContainer.appendChild(item);
  }
}

function updatePolling(runs) {
  const hasActive = (runs || []).some((r) => r.status !== 'completed');
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (hasActive) {
    els.pollingBadge.textContent = 'Auto-refresh 10s';
    els.pollingBadge.className = 'badge badge-warn';
    pollTimer = setTimeout(refreshDashboard, 10000);
  } else {
    els.pollingBadge.textContent = 'Idle';
    els.pollingBadge.className = 'badge badge-muted';
  }
}

async function refreshDashboard() {
  const { repo, branch } = getConfigFromUI();
  if (!repo || !repo.includes('/')) {
    els.repoBadge.textContent = 'Repo belum diatur';
    return;
  }
  els.repoBadge.textContent = `${repo}@${branch}`;

  const chipSet = new Set();

  try {
    const runsData = await githubFetch(`/actions/workflows/${WORKFLOW_FILE}/runs?per_page=8`);
    const runs = runsData.workflow_runs || [];
    renderRuns(runs);
    updatePolling(runs);
  } catch (err) {
    renderEmpty(els.runsContainer, err.message);
    updatePolling([]);
  }

  try {
    const archiveRaw = await githubFetch(`/contents/archive.json?ref=${encodeURIComponent(branch)}`, { raw: true });
    const archive = JSON.parse(archiveRaw);
    renderArchive(archive);
    Object.keys(archive).forEach((c) => chipSet.add(c));
  } catch (err) {
    els.archiveTotalBadge.textContent = '0 video';
    renderEmpty(els.archiveContainer, err.message.includes('404') ? 'archive.json belum dibuat (muncul setelah sync pertama).' : err.message);
  }

  try {
    const creatorsRaw = await githubFetch(`/contents/creators.txt?ref=${encodeURIComponent(branch)}`, { raw: true });
    creatorsRaw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .forEach((c) => chipSet.add(c));
  } catch {
    // creators.txt is optional
  }

  renderQuickChips([...chipSet]);
}

els.configForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const cfg = getConfigFromUI();
  saveConfig(cfg);
  setStatus('Pengaturan disimpan.', 'ok');
  refreshDashboard();
});

els.clearTokenBtn.addEventListener('click', () => {
  els.tokenInput.value = '';
  const cfg = getConfigFromUI();
  cfg.token = '';
  saveConfig(cfg);
  setStatus('Token dihapus dari browser.', 'ok');
});

els.dispatchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const cfg = getConfigFromUI();
  if (!cfg.token) {
    setStatus('Masukkan GitHub PAT dulu untuk memicu workflow.', 'err');
    return;
  }

  saveConfig(cfg);
  els.dispatchBtn.disabled = true;
  setStatus('Mengirim trigger ke GitHub Actions...');

  try {
    await githubFetch(`/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
      method: 'POST',
      body: {
        ref: cfg.branch,
        inputs: { creators: els.creatorsInput.value.trim() },
      },
    });
    setStatus('Workflow dimulai! Menunggu status run terbaru...', 'ok');
    setTimeout(refreshDashboard, 2500);
  } catch (err) {
    setStatus(err.message, 'err');
  } finally {
    els.dispatchBtn.disabled = false;
  }
});

els.refreshBtn.addEventListener('click', refreshDashboard);

(function init() {
  const saved = loadConfig();
  if (saved.repo) els.repoInput.value = saved.repo;
  if (saved.branch) els.branchInput.value = saved.branch;
  if (saved.token) els.tokenInput.value = saved.token;
  if (saved.repo) refreshDashboard();
})();
