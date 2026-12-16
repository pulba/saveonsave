import { getRepoConfig, githubRequest, jsonResponse } from '../_shared.js';

// Terabox share resolver: list files without login, direct download link
// needs a logged-in `ndus` cookie (env TERABOX_NDUS) because Terabox
// returns errno 2 for anonymous /share/download requests.

const ALLOWED_HOSTS = [
  'terabox.com', '1024tera.com', '1024terabox.com', 'terabox.app',
  'teraboxapp.com', 'freeterabox.com', 'mirrobox.com', 'nephobox.com',
  '4funbox.com', '4funbox.co', 'momerybox.com', 'tibibox.com',
  'teraboxshare.com', 'teraboxlink.com', 'terasharefile.com',
];
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';

export function parseShareUrl(input) {
  let url;
  try { url = new URL(String(input || '').trim()); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '');
  if (!ALLOWED_HOSTS.includes(host)) return null;
  let surl = url.searchParams.get('surl') || '';
  if (!surl) {
    const m = url.pathname.match(/\/s\/1?([A-Za-z0-9_-]+)/);
    if (m) surl = m[1];
  }
  if (!/^[A-Za-z0-9_-]+$/.test(surl)) return null;
  return { host: url.hostname, surl, path: url.searchParams.get('path') || '' };
}

function checkPin(env, request) {
  const pin = (env.ADMIN_PIN || '').trim();
  if (!pin) return true;
  return (request.headers.get('X-Admin-Pin') || '').trim() === pin;
}

async function openShare(env, { host, surl }) {
  const cookies = new Map();
  if (env.TERABOX_NDUS) cookies.set('ndus', env.TERABOX_NDUS.trim());

  async function tbFetch(path, params, { method = 'GET', body = null } = {}) {
    const qs = new URLSearchParams(params).toString();
    const headers = { 'User-Agent': UA, Referer: `https://${host}/wap/share/filelist?surl=${surl}` };
    if (cookies.size) headers.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const res = await fetch(`https://${host}${path}?${qs}`, { method, headers, body });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    return res;
  }

  const page = await tbFetch('/wap/share/filelist', { surl });
  const html = await page.text();
  const m = html.match(/%28%22(.*?)%22%29/) || html.match(/"jsToken"\s*:\s*"([^"]+)"/);
  if (!m) throw new Error('jsToken tidak ditemukan, link mungkin kedaluwarsa.');
  const base = { app_id: 250528, web: 1, channel: 'dubox', clienttype: 0, jsToken: decodeURIComponent(m[1]) };

  // Quirk verified 2026-12-16: shorturlinfo wants "1"+surl, share/list wants bare surl.
  const infoRes = await tbFetch('/api/shorturlinfo', { ...base, shorturl: `1${surl}`, root: 1 });
  const info = await infoRes.json();
  if (info.errno !== 0) {
    throw new Error(info.errno === -3 || info.errno === 110
      ? 'Link ini pakai kode/password, tidak bisa dibuka tanpa kodenya.'
      : `Terabox menolak link ini (errno ${info.errno}).`);
  }
  return { tbFetch, base, info, surl };
}

function mapItem(x) {
  return {
    name: x.server_filename || (x.path || '').split('/').pop(),
    path: x.path,
    isdir: String(x.isdir) === '1',
    size: Number(x.size || 0),
    fsId: String(x.fs_id),
  };
}

async function listDir(share, dir) {
  const res = await share.tbFetch('/share/list', {
    ...share.base, shorturl: share.surl, root: 0, dir, page: 1, num: 200,
  });
  const data = await res.json();
  if (data.errno !== 0) throw new Error(`Gagal membuka folder (errno ${data.errno}).`);
  return (data.list || []).map(mapItem);
}

export async function onRequestGet({ env, request }) {
  if (!checkPin(env, request)) return jsonResponse({ error: 'PIN akses salah atau belum diisi.' }, 401);
  const url = new URL(request.url);
  const share = parseShareUrl(url.searchParams.get('url'));
  if (!share) return jsonResponse({ error: 'Link Terabox tidak valid.' }, 400);
  try {
    const session = await openShare(env, share);
    const dir = url.searchParams.get('dir') || share.path;
    const items = dir ? await listDir(session, dir) : (session.info.list || []).map(mapItem);
    return jsonResponse({ dir: dir || '/', items, canDownload: Boolean(env.TERABOX_NDUS) });
  } catch (err) {
    return jsonResponse({ error: err.message }, 502);
  }
}

export async function onRequestPost({ env, request }) {
  if (!checkPin(env, request)) return jsonResponse({ error: 'PIN akses salah atau belum diisi.' }, 401);
  let body = {};
  try { body = await request.json(); } catch { /* handled below */ }
  const share = parseShareUrl(body.url);
  if (!share) return jsonResponse({ error: 'Link Terabox tidak valid.' }, 400);

  if (body.action === 'telegram') {
    const fsIds = (Array.isArray(body.fsIds) ? body.fsIds : [])
      .map(String).filter((id) => /^\d+$/.test(id)).slice(0, 50);
    const { branch, token } = getRepoConfig(env);
    const tokenOverride = (request.headers.get('X-GitHub-Token') || '').trim();
    if (!token && !tokenOverride) {
      return jsonResponse({ error: 'GITHUB_PAT belum diset di Cloudflare Pages.' }, 400);
    }
    try {
      await githubRequest(env, '/actions/workflows/terabox-telegram.yml/dispatches', {
        method: 'POST',
        tokenOverride,
        body: {
          ref: branch,
          inputs: {
            url: String(body.url).trim(),
            dir: String(body.dir || ''),
            fs_ids: fsIds.join(','),
          },
        },
      });
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse({ error: err.message }, err.status || 502);
    }
  }

  const fsId = String(body.fsId || '');
  if (!/^\d+$/.test(fsId)) return jsonResponse({ error: 'File tidak valid.' }, 400);
  try {
    const session = await openShare(env, share);
    const { info } = session;
    const res = await session.tbFetch('/share/download', {
      ...session.base,
      sign: info.sign, timestamp: info.timestamp,
      shareid: info.shareid, primaryid: info.shareid, uk: info.uk, product: 'share',
    }, { method: 'POST', body: new URLSearchParams({ fid_list: JSON.stringify([Number(fsId)]) }).toString() });
    const data = await res.json();
    if (data.errno !== 0 || !data.dlink) {
      return jsonResponse({
        error: env.TERABOX_NDUS
          ? `Terabox menolak download (errno ${data.errno}), cookie ndus mungkin kedaluwarsa.`
          : 'Download langsung butuh cookie ndus akun Terabox (secret TERABOX_NDUS di Cloudflare). Tanpa itu Terabox hanya mengizinkan lihat daftar file.',
      }, 502);
    }
    return jsonResponse({ dlink: data.dlink });
  } catch (err) {
    return jsonResponse({ error: err.message }, 502);
  }
}
