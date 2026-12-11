import { WORKFLOW_FILE, getRepoConfig, githubRequest, jsonResponse } from '../_shared.js';

export async function onRequestGet({ env, request }) {
  const { repo, branch, token } = getRepoConfig(env);
  const tokenOverride = request.headers.get('X-GitHub-Token') || '';

  const result = {
    repo,
    branch,
    hasServerToken: Boolean(token),
    requiresPin: Boolean((env.ADMIN_PIN || '').trim()),
    runs: [],
    runsError: null,
    archive: {},
    archiveError: null,
    creators: [],
  };

  try {
    const runsData = await githubRequest(env, `/actions/workflows/${WORKFLOW_FILE}/runs?per_page=8`, {
      tokenOverride,
    });
    result.runs = runsData?.workflow_runs || [];
  } catch (err) {
    result.runsError = err.message;
  }

  try {
    const archiveRaw = await githubRequest(env, `/contents/archive.json?ref=${encodeURIComponent(branch)}`, {
      raw: true,
      tokenOverride,
    });
    const parsed = JSON.parse(archiveRaw);
    result.archive = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    result.archiveError = err.status === 404 ? 'archive.json belum ada.' : err.message;
  }

  try {
    const creatorsRaw = await githubRequest(env, `/contents/creators.txt?ref=${encodeURIComponent(branch)}`, {
      raw: true,
      tokenOverride,
    });
    result.creators = creatorsRaw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
  } catch {
    // creators.txt is optional
  }

  return jsonResponse(result);
}
