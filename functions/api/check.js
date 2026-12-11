import { extractCreatorSlug, getRepoConfig, githubRequest, jsonResponse } from '../_shared.js';

const MAX_PAGES = 5;

export async function onRequestGet({ env, request }) {
  const url = new URL(request.url);
  const rawCreator = url.searchParams.get('creator') || '';
  const slug = extractCreatorSlug(rawCreator);

  if (!slug) {
    return jsonResponse({ error: 'Masukkan username atau URL creator yang valid.' }, 400);
  }

  const { branch } = getRepoConfig(env);
  const tokenOverride = request.headers.get('X-GitHub-Token') || '';

  let archivedIds = new Set();
  try {
    const archiveRaw = await githubRequest(env, `/contents/archive.json?ref=${encodeURIComponent(branch)}`, {
      raw: true,
      tokenOverride,
    });
    const archive = JSON.parse(archiveRaw);
    const list = archive?.[slug];
    if (Array.isArray(list)) {
      archivedIds = new Set(list.map(String));
    }
  } catch {
    // treat missing archive as empty
  }

  const newVideos = [];
  const seenIds = new Set();
  let premiumCount = 0;
  let archivedHits = 0;
  let cursor = null;
  let hasMore = false;
  let page = 1;

  try {
    while (page <= MAX_PAGES) {
      let apiUrl = `http://shortnakal.com/api/creators/${encodeURIComponent(slug)}?type=videos&limit=24`;
      if (cursor) {
        apiUrl += `&cursor=${encodeURIComponent(cursor)}`;
      }

      const res = await fetch(apiUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
      });

      if (!res.ok) {
        return jsonResponse({ error: `Gagal cek creator (${res.status}). Pastikan username benar.` }, res.status === 404 ? 404 : 502);
      }

      const data = await res.json();
      const items = Array.isArray(data) ? data : (data.items || data.data || []);

      let pageArchivedHits = 0;
      for (const item of items) {
        const postId = item?.postId || item?.id ? String(item.postId || item.id) : null;
        const link = item?.hlsUrl || '';
        if (!link) {
          if (item?.isPremium) premiumCount += 1;
          continue;
        }
        if (postId && archivedIds.has(postId)) {
          archivedHits += 1;
          pageArchivedHits += 1;
          continue;
        }
        const dedupeKey = postId || link;
        if (seenIds.has(dedupeKey)) continue;
        seenIds.add(dedupeKey);
        newVideos.push({
          id: postId,
          title: item?.title || item?.slug || postId || `video_${newVideos.length + 1}`,
        });
      }

      cursor = data?.nextCursor || data?.next_cursor || data?.cursor || null;
      hasMore = Boolean(data?.hasMore && cursor);

      if (pageArchivedHits >= 3 || !items.length || !hasMore) {
        hasMore = false;
        break;
      }
      page += 1;
    }
  } catch (err) {
    return jsonResponse({ error: `Gagal menghubungi API creator: ${err.message}` }, 502);
  }

  return jsonResponse({
    creator: slug,
    archivedTotal: archivedIds.size,
    archivedHits,
    newCount: newVideos.length,
    newVideos: newVideos.slice(0, 30),
    premiumCount,
    truncated: hasMore,
  });
}
