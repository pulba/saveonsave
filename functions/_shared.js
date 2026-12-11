export const DEFAULT_REPO = 'pulba/saveonsave';
export const DEFAULT_BRANCH = 'main';
export const WORKFLOW_FILE = 'sync-telegram.yml';

export function getRepoConfig(env) {
  return {
    repo: (env.GITHUB_REPO || DEFAULT_REPO).trim(),
    branch: (env.GITHUB_BRANCH || DEFAULT_BRANCH).trim(),
    token: (env.GITHUB_PAT || env.GITHUB_TOKEN || '').trim(),
  };
}

export function extractCreatorSlug(input) {
  if (!input) return null;
  const text = String(input).trim();
  const match = text.match(/https?:\/\/shortnakal\.com\/(?:api\/creators|creator)\/([^/?#"'\s]+)/i);
  if (match) return match[1];
  const cleaned = text.replace(/^@+/, '').replace(/^\/+|\/+$/g, '');
  if (cleaned && !cleaned.includes('://') && !cleaned.includes('/') && !/\s/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function githubRequest(env, path, { method = 'GET', body = null, raw = false, tokenOverride = '' } = {}) {
  const { repo, token } = getRepoConfig(env);
  const activeToken = (tokenOverride || token).trim();

  const headers = {
    'User-Agent': 'saveonsave-pages',
    Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
  };
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  if (res.status === 204) return null;

  const text = await res.text();
  if (!res.ok) {
    let msg = `GitHub API ${res.status}`;
    try {
      const parsed = JSON.parse(text);
      if (parsed.message) msg = `${msg}: ${parsed.message}`;
    } catch {
      // ignore non-JSON body
    }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }

  return raw ? text : JSON.parse(text);
}
