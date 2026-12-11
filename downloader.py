import json
import os
import subprocess
import re

ARCHIVE_PATH = 'archive.json'

def load_archive(path=ARCHIVE_PATH):
    """Load downloaded post IDs per creator from archive JSON."""
    if not os.path.exists(path):
        return {}
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}

def save_archive(archive, path=ARCHIVE_PATH):
    """Persist downloaded post IDs per creator to archive JSON."""
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(archive, f, indent=2, ensure_ascii=False)

def record_downloaded(archive, creator, post_id, path=ARCHIVE_PATH):
    """Record a post ID as downloaded in archive and save immediately."""
    if not post_id:
        return
    key = creator or '_default'
    ids = archive.setdefault(key, [])
    if post_id not in ids:
        ids.append(post_id)
        save_archive(archive, path)

def download_single_video(link, output_file):
    """Download an HLS stream to an MP4 file using ffmpeg."""
    user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    referer = "https://shortnakal.com/"

    command = [
        'ffmpeg',
        '-headers', f"User-Agent: {user_agent}\r\nReferer: {referer}\r\n",
        '-protocol_whitelist', 'file,http,https,tcp,tls,crypto',
        '-allowed_extensions', 'ALL',
        '-allowed_segment_extensions', 'ALL',
        '-extension_picky', '0',
        '-i', link.rstrip('\\'),
        '-c', 'copy',
        '-bsf:a', 'aac_adtstoasc',
        output_file,
        '-y'
    ]
    subprocess.run(command, check=True, capture_output=True)

def download_videos():
    metadata_path = 'metadata.json'
    links_path = 'links.txt'
    
    videos = []
    
    if os.path.exists(metadata_path):
        with open(metadata_path, 'r', encoding='utf-8') as f:
            videos = json.load(f)
    elif os.path.exists(links_path):
        with open(links_path, 'r', encoding='utf-8') as f:
            links = [line.strip() for line in f if line.strip()]
            for i, l in enumerate(links, 1):
                videos.append({'title': f"video_{i:03d}", 'link': l})
    
    if not videos:
        print("Tidak ada video untuk didownload.")
        return

    os.makedirs('downloads', exist_ok=True)
    archive = load_archive()

    for i, video in enumerate(videos, 1):
        link = video['link'].rstrip('\\')
        title = video['title']
        post_id = video.get('id')
        creator = re.sub(r'[\\/*?:"<>|]', '', video.get('creator') or '').strip()
        creator_key = creator or '_default'

        if post_id and post_id in archive.get(creator_key, []):
            print(f"Skip (sudah di archive): {title}")
            continue

        out_dir = os.path.join('downloads', creator) if creator else 'downloads'
        os.makedirs(out_dir, exist_ok=True)
        output_file = os.path.join(out_dir, f"{title}.mp4")
        
        if os.path.exists(output_file):
            print(f"Skip (sudah ada): {output_file}")
            record_downloaded(archive, creator_key, post_id)
            continue

        print(f"Downloading {i}/{len(videos)}: {title}")

        try:
            download_single_video(link, output_file)
            print(f"Selesai: {output_file}")
            record_downloaded(archive, creator_key, post_id)
        except subprocess.CalledProcessError as e:
            print(f"Gagal download video {i}: {e}")
            print(f"Error output: {e.stderr.decode() if e.stderr else 'Unknown error'}")

if __name__ == "__main__":
    download_videos()
