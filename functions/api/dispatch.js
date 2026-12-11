import { WORKFLOW_FILE, getRepoConfig, githubRequest, jsonResponse } from '../_shared.js';

export async function onRequestPost({ env, request }) {
  const adminPin = (env.ADMIN_PIN || '').trim();
  if (adminPin) {
    const providedPin = (request.headers.get('X-Admin-Pin') || '').trim();
    if (providedPin !== adminPin) {
      return jsonResponse({ error: 'PIN akses salah atau belum diisi.' }, 401);
    }
  }

  const { branch, token } = getRepoConfig(env);
  const tokenOverride = (request.headers.get('X-GitHub-Token') || '').trim();
  if (!token && !tokenOverride) {
    return jsonResponse(
      { error: 'GITHUB_PAT belum diset di Cloudflare Pages Environment Variables (atau masukkan PAT di Pengaturan).' },
      400,
    );
  }

  let creators = '';
  try {
    const body = await request.json();
    creators = String(body?.creators || '').trim();
  } catch {
    creators = '';
  }

  try {
    await githubRequest(env, `/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
      method: 'POST',
      tokenOverride,
      body: {
        ref: branch,
        inputs: { creators },
      },
    });
    return jsonResponse({ ok: true });
  } catch (err) {
    return jsonResponse({ error: err.message }, err.status || 502);
  }
}
