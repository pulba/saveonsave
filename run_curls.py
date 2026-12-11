import re
import os
import sys
import requests
import json
import time
from downloader import load_archive, record_downloaded

def _extract_creator_slug(text):
    """Extract creator username from a shortnakal URL or bare username."""
    if not text:
        return None
    match = re.search(r"https?://shortnakal\.com/(?:api/creators|creator)/([^/?#\"'\s]+)", text)
    if match:
        return match.group(1)
    cleaned = text.strip().lstrip('@').strip('/')
    if cleaned and '://' not in cleaned and '/' not in cleaned and not re.search(r'\s', cleaned):
        return cleaned
    return None

def process_api_calls(file_path='raw_curl.txt', target=None, write_files=True):
    content = ""
    if file_path and os.path.exists(file_path):
        with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
            content = f.read()
    elif not target:
        print(f"File {file_path} tidak ditemukan.")
        return []

    if target and target.strip():
        creator_slug = _extract_creator_slug(target)
        if not creator_slug:
            print(f"Format link/username tidak valid: {target}")
            return []
    else:
        # Fallback: deteksi /api/creators/<slug> atau /creator/<slug> di raw_curl.txt
        creator_slug = _extract_creator_slug(content) or "induyyy"

    base_api_url = f"http://shortnakal.com/api/creators/{creator_slug}?type=videos&limit=24"

    # Ambil Cookie dan User-Agent (mendukung format bash curl maupun PowerShell Invoke-WebRequest)
    ua_match = re.search(r"-H ['\"]User-Agent:\s*([^'\"]+)['\"]", content) or re.search(
        r'\$session\.UserAgent\s*=\s*"([^"]+)"', content
    )

    headers = {
        'User-Agent': ua_match.group(1) if ua_match else "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        'Referer': f'http://shortnakal.com/creator/{creator_slug}',
        'Accept': 'application/json'
    }

    cookies = {}
    cookie_match = re.search(r"-b '([^']+)'", content)
    if cookie_match:
        for item in cookie_match.group(1).split(';'):
            if '=' in item:
                k, v = item.strip().split('=', 1)
                cookies[k] = v
    else:
        for k, v, domain in re.findall(
            r'System\.Net\.Cookie\("([^"]+)",\s*"([^"]*)",\s*"[^"]*",\s*"([^"]+)"\)', content
        ):
            if 'shortnakal.com' in domain:
                cookies[k] = v

    archive = load_archive()
    archived_ids = set(archive.get(creator_slug, []))
    safe_creator = re.sub(r'[\\/*?:"<>|]', '', creator_slug).strip()

    all_videos = [] # List of dict {id, creator, title, link}
    all_links_seen = set()
    seen_titles = set()
    total_premium_skipped = 0
    current_cursor = None
    page = 1

    print(f"Mulai crawling otomatis ({creator_slug})...")

    while True:
        url = base_api_url
        if current_cursor:
            url += f"&cursor={current_cursor}"

        try:
            print(f"Fetching Page {page}: {url[:60]}...")
            response = requests.get(url, headers=headers, cookies=cookies, timeout=15)

            if response.status_code != 200:
                print(f"Gagal (Status {response.status_code})")
                break

            res_json = response.json()
            # Struktur API: {"type": "videos", "items": [...], "nextCursor": "...", "hasMore": ...}
            if isinstance(res_json, list):
                items = res_json
            else:
                items = res_json.get('items') or res_json.get('data') or []

            new_count = 0
            archived_hits = 0
            premium_skipped = 0
            for item in items:
                link = item.get('hlsUrl') if isinstance(item, dict) else None
                if not link:
                    item_str = json.dumps(item)
                    m3u8_matches = re.findall(r'https?://[^\s"\'\\]+nakal\.asia/stream/[^\s"\'\\]+\.m3u8\?[^\s"\'\\]+', item_str)
                    link = m3u8_matches[0] if m3u8_matches else None

                if not link:
                    if isinstance(item, dict) and item.get('isPremium'):
                        premium_skipped += 1
                    continue

                link = link.replace('\\u0026', '&').replace('\\', '').replace('&amp;', '&')
                link = link.split('"')[0].split("'")[0]

                if link not in all_links_seen:
                    all_links_seen.add(link)
                    post_id = str(item.get('postId') or item.get('id')) if isinstance(item, dict) and (item.get('postId') or item.get('id')) else None
                    raw_title = (item.get('title') or item.get('slug') or post_id or f"video_{len(all_videos)+1:03d}") if isinstance(item, dict) else f"video_{len(all_videos)+1:03d}"
                    title = re.sub(r'[\\/*?:"<>|]', '', raw_title).strip() or f"video_{len(all_videos)+1:03d}"
                    if title in seen_titles:
                        suffix = post_id or str(len(all_videos) + 1)
                        title = f"{title}_{suffix}"
                    seen_titles.add(title)

                    existing_file = os.path.join('downloads', safe_creator, f"{title}.mp4") if safe_creator else os.path.join('downloads', f"{title}.mp4")
                    if (post_id and post_id in archived_ids) or os.path.exists(existing_file):
                        if post_id and post_id not in archived_ids:
                            record_downloaded(archive, creator_slug, post_id)
                            archived_ids.add(post_id)
                        archived_hits += 1
                        continue

                    all_videos.append({'id': post_id, 'creator': creator_slug, 'title': title, 'link': link})
                    new_count += 1

            total_premium_skipped += premium_skipped
            print(f"Berhasil: +{new_count} baru, {archived_hits} sudah ada, {premium_skipped} premium terkunci (Total baru: {len(all_videos)})")

            if isinstance(res_json, dict):
                current_cursor = res_json.get('nextCursor') or res_json.get('next_cursor') or res_json.get('cursor')
                has_more = res_json.get('hasMore', True)
            else:
                current_cursor = None
                has_more = False

            # Tolerate up to 2 pinned old posts at top; stop once we reach archived history
            if archived_hits >= 3:
                print("Menemukan postingan lama di archive, crawl dihentikan lebih awal.")
                break

            if not items or not current_cursor or not has_more or (new_count == 0 and premium_skipped == 0 and archived_hits == 0):
                break

            page += 1
            time.sleep(1)

        except Exception as e:
            print(f"Error: {e}")
            break

    if write_files:
        # Simpan links.txt & metadata.json (termasuk list kosong agar tidak memakai sisa creator lain)
        with open('links.txt', 'w', encoding='utf-8') as f:
            f.write('\n'.join([v['link'] for v in all_videos]))

        with open('metadata.json', 'w', encoding='utf-8') as f:
            json.dump(all_videos, f, indent=4, ensure_ascii=False)

    if all_videos:
        print(f"\nSELESAI! {len(all_videos)} video baru siap diunduh.")
        if total_premium_skipped:
            print(f"({total_premium_skipped} video premium terkunci dilewati karena butuh sesi member.)")
        if write_files:
            print("Jalankan: python downloader.py")
    elif total_premium_skipped:
        print(f"\nTidak ada video publik baru ({total_premium_skipped} video premium terkunci / butuh sesi member).")
    else:
        print("\nTidak ada postingan baru (semua sudah pernah diunduh).")

    return all_videos

if __name__ == "__main__":
    # Install requests jika belum ada
    try:
        import requests
    except ImportError:
        print("Sedang menginstall library 'requests'...")
        os.system('pip install requests')
        import requests
        
    target = sys.argv[1] if len(sys.argv) > 1 else None
    process_api_calls('raw_curl.txt', target=target)
