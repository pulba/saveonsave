const DEFAULT_REPO = 'pulba/saveonsave';
const DEFAULT_BRANCH = 'main';
const WORKFLOW_FILE = 'sync-telegram.yml';
const STORAGE_KEY = 'dv_sync_config_v2';

const els = {
  repoBadge: document.getElementById('repoBadge'),
  refreshBtn: document.getElementById('refreshBtn'),
  settingsToggleBtn: document.getElementById('settingsToggleBtn'),
  settingsCard: document.getElementById('settingsCard'),
  serverTokenBadge: document.getElementById('serverTokenBadge'),
  configForm: document.getElementById('configForm'),
  pinInput: document.getElementById('pinInput'),
  tokenInput: document.getElementById('tokenInput'),
  repoInput: document.getElementById('repoInput'),
  clearTokenBtn: document.getElementById('clearTokenBtn'),
  dispatchForm: document.getElementById('dispatchForm'),
  creatorsInput: document.getElementById('creatorsInput'),
  quickChips: document.getElementById('quickChips'),
  checkBtn: document.getElementById('checkBtn'),
  dispatchBtn: document.getElementById('dispatchBtn'),
  dispatchStatus: document.getElementById('dispatchStatus'),
  checkResult: document.getElementById('checkResult'),
  runsContainer: document.getElementById('runsContainer'),
  pollingBadge: document.getElementById('pollingBadge'),
  archiveContainer: document.getElementById('archiveContainer'),
  archiveTotalBadge: document.getElementById('archiveTotalBadge'),
};

let pollTimer = null;
let serverCapabilities = { hasServerToken: false, requiresPin: false };

function isHttpOrigin() {
  return window.location.protocol === 'http:' || window.location.protocol === 'https:';
}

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

function getConfig() {
  const repo = (els.repoInput.value.trim() || DEFAULT_REPO)
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\/+$/, '');
  return {
    repo,
    branch: DEFAULT_BRANCH,
    token: els.tokenInput.value.trim(),
    pin: els.pinInput.value.trim(),
  };
}

function setStatus(text, type = '') {
  els.dispatchStatus.textContent = text;
  els.dispatchStatus.className = 'status' + (type ? ` status-${type}` : '');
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

function addCreatorToInput(name) {
  const current = els.creatorsInput.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!current.includes(name)) {
    current.push(name);
  }
  els.creatorsInput.value = current.join(', ');
}

function renderQuickChips(creators) {
  els.quickChips.replaceChildren();
  for (const name of creators) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = name;
    btn.addEventListener('click', () => addCreatorToInput(name));
    els.quickChips.appendChild(btn);
  }
}

function renderArchive(archive) {
  const entries = Object.entries(archive || {}).filter(([k]) => !k.startsWith('terabox:'));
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
    item.className = 'list-item clickable';
    item.title = `Klik untuk isi ${creator}`;
    item.addEventListener('click', () => {
      els.creatorsInput.value = creator;
    });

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

async function directGithubFetch(path, { method = 'GET', body = null, raw = false } = {}) {
  const { repo, token } = getConfig();
  const headers = {
    Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';

  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return raw ? text : JSON.parse(text);
}

async function fetchStatusViaApi() {
  const { token } = getConfig();
  const headers = {};
  if (token) headers['X-GitHub-Token'] = token;

  const res = await fetch('/api/status', { headers });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('NO_FUNCTIONS');
  }
  if (!res.ok) throw new Error(`Status ${res.status}`);
  return res.json();
}

async function refreshDashboard() {
  const { repo, branch } = getConfig();
  els.repoBadge.textContent = `${repo}@${branch}`;

  let data = null;
  if (isHttpOrigin()) {
    try {
      data = await fetchStatusViaApi();
    } catch {
      data = null;
    }
  }

  if (data) {
    serverCapabilities = {
      hasServerToken: Boolean(data.hasServerToken),
      requiresPin: Boolean(data.requiresPin),
    };
    els.serverTokenBadge.textContent = data.hasServerToken ? 'Server Token Aktif' : 'Butuh PAT / Env';
    els.serverTokenBadge.className = data.hasServerToken ? 'badge badge-ok' : 'badge badge-warn';

    if (data.runsError) {
      renderEmpty(els.runsContainer, data.runsError);
      updatePolling([]);
    } else {
      renderRuns(data.runs);
      updatePolling(data.runs);
    }

    if (data.archiveError && Object.keys(data.archive || {}).length === 0) {
      renderEmpty(els.archiveContainer, data.archiveError);
      els.archiveTotalBadge.textContent = '0 video';
    } else {
      renderArchive(data.archive);
    }

    const chipSet = new Set([...(data.creators || []), ...Object.keys(data.archive || {}).filter((k) => !k.startsWith('terabox:'))]);
    renderQuickChips([...chipSet]);
    return;
  }

  // Fallback jika dibuka langsung via file:// atau tanpa Cloudflare Functions
  els.serverTokenBadge.textContent = 'Mode Browser';
  els.serverTokenBadge.className = 'badge badge-muted';

  const chipSet = new Set();
  try {
    const runsData = await directGithubFetch(`/actions/workflows/${WORKFLOW_FILE}/runs?per_page=8`);
    const runs = runsData.workflow_runs || [];
    renderRuns(runs);
    updatePolling(runs);
  } catch (err) {
    renderEmpty(els.runsContainer, err.message);
    updatePolling([]);
  }

  try {
    const raw = await directGithubFetch(`/contents/archive.json?ref=${encodeURIComponent(branch)}`, { raw: true });
    const archive = JSON.parse(raw);
    renderArchive(archive);
    Object.keys(archive).filter((c) => !c.startsWith('terabox:')).forEach((c) => chipSet.add(c));
  } catch (err) {
    renderEmpty(els.archiveContainer, err.message);
  }

  try {
    const rawCreators = await directGithubFetch(`/contents/creators.txt?ref=${encodeURIComponent(branch)}`, { raw: true });
    rawCreators.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).forEach((c) => chipSet.add(c));
  } catch {
    // optional
  }
  renderQuickChips([...chipSet]);
}

function renderCheckResult(data) {
  els.checkResult.hidden = false;
  els.checkResult.replaceChildren();

  const summary = document.createElement('div');
  summary.className = 'check-summary';

  const creatorBadge = document.createElement('span');
  creatorBadge.className = 'badge badge-muted';
  creatorBadge.textContent = data.creator;

  const archivedBadge = document.createElement('span');
  archivedBadge.className = 'badge badge-muted';
  archivedBadge.textContent = `${data.archivedTotal} sudah di arsip`;

  const newBadge = document.createElement('span');
  newBadge.className = data.newCount > 0 ? 'badge badge-ok' : 'badge badge-muted';
  newBadge.textContent = `${data.newCount}${data.truncated ? '+' : ''} video baru`;

  summary.append(creatorBadge, archivedBadge, newBadge);

  if (data.premiumCount > 0) {
    const premBadge = document.createElement('span');
    premBadge.className = 'badge badge-warn';
    premBadge.textContent = `${data.premiumCount} premium terkunci`;
    summary.appendChild(premBadge);
  }

  els.checkResult.appendChild(summary);

  if (data.newVideos && data.newVideos.length > 0) {
    const ul = document.createElement('ul');
    ul.className = 'check-titles';
    for (const v of data.newVideos) {
      const li = document.createElement('li');
      li.textContent = v.title;
      ul.appendChild(li);
    }
    els.checkResult.appendChild(ul);
  } else {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'Semua video publik terbaru sudah pernah dikirim ke Telegram.';
    els.checkResult.appendChild(p);
  }
}

els.checkBtn.addEventListener('click', async () => {
  const firstTarget = els.creatorsInput.value.split(',')[0].trim();
  if (!firstTarget) {
    setStatus('Ketik username atau URL creator dulu untuk cek video baru.', 'err');
    return;
  }
  if (!isHttpOrigin()) {
    setStatus('Fitur Cek Video Baru berjalan setelah dibuka lewat URL Cloudflare Pages / server.', 'err');
    return;
  }

  els.checkBtn.disabled = true;
  setStatus(`Mengecek postingan ${firstTarget}...`);
  els.checkResult.hidden = true;

  try {
    const { token } = getConfig();
    const headers = {};
    if (token) headers['X-GitHub-Token'] = token;

    const res = await fetch(`/api/check?creator=${encodeURIComponent(firstTarget)}`, { headers });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);

    renderCheckResult(data);
    setStatus(
      data.newCount > 0
        ? `Ditemukan ${data.newCount}${data.truncated ? '+' : ''} video baru untuk ${data.creator}.`
        : `Tidak ada video baru untuk ${data.creator}.`,
      data.newCount > 0 ? 'ok' : '',
    );
  } catch (err) {
    setStatus(err.message, 'err');
  } finally {
    els.checkBtn.disabled = false;
  }
});

els.dispatchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const cfg = getConfig();
  const creators = els.creatorsInput.value.trim();

  els.dispatchBtn.disabled = true;
  setStatus('Mengirim trigger ke GitHub Actions...');

  try {
    if (isHttpOrigin()) {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.pin) headers['X-Admin-Pin'] = cfg.pin;
      if (cfg.token) headers['X-GitHub-Token'] = cfg.token;

      const res = await fetch('/api/dispatch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ creators }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 401 || (!serverCapabilities.hasServerToken && res.status === 400)) {
            els.settingsCard.hidden = false;
          }
          throw new Error(data.error || `Gagal (${res.status})`);
        }
        setStatus('Workflow dimulai! Menunggu status run terbaru...', 'ok');
        setTimeout(refreshDashboard, 2500);
        return;
      }
    }

    if (!cfg.token) {
      els.settingsCard.hidden = false;
      throw new Error('Masukkan GitHub PAT di Pengaturan (atau set GITHUB_PAT di Cloudflare Pages).');
    }
    await directGithubFetch(`/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
      method: 'POST',
      body: { ref: cfg.branch, inputs: { creators } },
    });
    setStatus('Workflow dimulai! Menunggu status run terbaru...', 'ok');
    setTimeout(refreshDashboard, 2500);
  } catch (err) {
    setStatus(err.message, 'err');
  } finally {
    els.dispatchBtn.disabled = false;
  }
});

els.settingsToggleBtn.addEventListener('click', () => {
  els.settingsCard.hidden = !els.settingsCard.hidden;
});

els.configForm.addEventListener('submit', (e) => {
  e.preventDefault();
  saveConfig(getConfig());
  setStatus('Pengaturan disimpan.', 'ok');
  refreshDashboard();
});

els.clearTokenBtn.addEventListener('click', () => {
  els.tokenInput.value = '';
  els.pinInput.value = '';
  const cfg = getConfig();
  cfg.token = '';
  cfg.pin = '';
  saveConfig(cfg);
  setStatus('Token dan PIN dihapus dari browser.', 'ok');
});

els.refreshBtn.addEventListener('click', refreshDashboard);

// --- Terabox tanpa install ---
const tbEls = {
  form: document.getElementById('teraboxForm'),
  input: document.getElementById('teraboxInput'),
  btn: document.getElementById('teraboxBtn'),
  status: document.getElementById('teraboxStatus'),
  result: document.getElementById('teraboxResult'),
};

function tbStatus(text, type = '') {
  tbEls.status.textContent = text;
  tbEls.status.className = 'status' + (type ? ` status-${type}` : '');
}

function fmtSize(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i += 1; }
  return `${bytes.toFixed(i ? 1 : 0)} ${units[i]}`;
}

async function tbApi(path, options = {}) {
  const { pin } = getConfig();
  const headers = { ...(options.headers || {}) };
  if (pin) headers['X-Admin-Pin'] = pin;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

let tbCurrentDir = '';

async function tbSendTelegram(fsIds, btn) {
  btn.disabled = true;
  tbStatus('Mengirim trigger ke GitHub Actions...');
  try {
    const { token } = getConfig();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['X-GitHub-Token'] = token;
    await tbApi('/api/terabox', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'telegram',
        url: tbEls.input.value.trim(),
        dir: tbCurrentDir,
        fsIds,
      }),
    });
    tbStatus('Workflow Terabox dimulai, file dikirim ke Telegram dari GitHub Actions. Cek Riwayat Workflow Runs.', 'ok');
    setTimeout(refreshDashboard, 2500);
  } catch (err) {
    tbStatus(err.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

async function tbDownload(item, btn) {
  btn.disabled = true;
  tbStatus(`Menyiapkan download ${item.name}...`);
  try {
    const data = await tbApi('/api/terabox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: tbEls.input.value.trim(), fsId: item.fsId }),
    });
    window.open(data.dlink, '_blank', 'noopener');
    tbStatus('Download dimulai di tab baru.', 'ok');
  } catch (err) {
    tbStatus(err.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

async function tbList(dir = '') {
  const link = tbEls.input.value.trim();
  if (!link) { tbStatus('Tempel link Terabox dulu.', 'err'); return; }
  tbEls.btn.disabled = true;
  tbStatus('Membuka link Terabox...');
  try {
    const q = new URLSearchParams({ url: link });
    if (dir) q.set('dir', dir);
    const data = await tbApi(`/api/terabox?${q}`);
    tbCurrentDir = data.dir === '/' ? '' : data.dir;
    tbEls.result.hidden = false;
    tbEls.result.replaceChildren();
    if (!data.items.length) renderEmpty(tbEls.result, 'Folder kosong.');
    const fileIds = data.items.filter((i) => !i.isdir).map((i) => i.fsId);
    if (fileIds.length > 1) {
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'btn btn-primary';
      allBtn.textContent = `Kirim Semua (${fileIds.length} file) ke Telegram`;
      allBtn.addEventListener('click', () => tbSendTelegram(fileIds, allBtn));
      tbEls.result.appendChild(allBtn);
    }
    for (const item of data.items) {
      const row = document.createElement('div');
      row.className = 'list-item' + (item.isdir ? ' clickable' : '');
      const left = document.createElement('div');
      const name = document.createElement('div');
      name.textContent = (item.isdir ? '📁 ' : '') + item.name;
      const meta = document.createElement('div');
      meta.className = 'item-meta';
      meta.textContent = item.isdir ? 'Folder, klik untuk buka' : fmtSize(item.size);
      left.append(name, meta);
      row.appendChild(left);
      if (item.isdir) {
        row.addEventListener('click', () => tbList(item.path));
      } else {
        const actions = document.createElement('div');
        actions.className = 'actions';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-secondary';
        btn.textContent = 'Download';
        btn.addEventListener('click', () => tbDownload(item, btn));
        const tgBtn = document.createElement('button');
        tgBtn.type = 'button';
        tgBtn.className = 'btn btn-primary';
        tgBtn.textContent = 'Ke Telegram';
        tgBtn.addEventListener('click', () => tbSendTelegram([item.fsId], tgBtn));
        actions.append(btn, tgBtn);
        row.appendChild(actions);
      }
      tbEls.result.appendChild(row);
    }
    tbStatus(
      data.canDownload
        ? `${data.items.length} item di ${data.dir}`
        : `${data.items.length} item di ${data.dir}. Download butuh secret TERABOX_NDUS dulu.`,
      'ok',
    );
  } catch (err) {
    tbStatus(err.message, 'err');
  } finally {
    tbEls.btn.disabled = false;
  }
}

tbEls.form.addEventListener('submit', (e) => { e.preventDefault(); tbList(); });

(function init() {
  const saved = loadConfig();
  if (saved.repo) els.repoInput.value = saved.repo;
  if (saved.token) els.tokenInput.value = saved.token;
  if (saved.pin) els.pinInput.value = saved.pin;
  refreshDashboard();
})();
