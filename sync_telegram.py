import os
import re
import subprocess
import sys
import tempfile
import time
import requests

from downloader import download_single_video, load_archive, record_downloaded, save_archive
from run_curls import process_api_calls

MAX_TELEGRAM_BYTES = 50 * 1024 * 1024  # 50 MB Bot API limit
TOPICS_PATH = 'topics.json'


def _resolve_targets(cli_args, creators_file='creators.txt'):
    """Resolve creator usernames or URLs from CLI args, CREATORS env, or creators.txt."""
    if cli_args:
        raw_items = cli_args
    elif os.environ.get('CREATORS', '').strip():
        raw_items = re.split(r'[,\n]+', os.environ['CREATORS'])
    elif os.path.exists(creators_file):
        with open(creators_file, 'r', encoding='utf-8') as f:
            raw_items = [
                line.strip()
                for line in f
                if line.strip() and not line.lstrip().startswith('#')
            ]
    else:
        raw_items = []
    return [item.strip() for item in raw_items if item.strip()]


def _create_forum_topic(token, chat_id, name):
    """Create a Telegram forum topic and return (thread_id, error)."""
    url = f"https://api.telegram.org/bot{token}/createForumTopic"
    resp = requests.post(
        url,
        json={'chat_id': chat_id, 'name': name[:128]},
        timeout=30,
    )
    try:
        payload = resp.json()
    except Exception:
        return None, f"HTTP {resp.status_code}"

    if resp.ok and payload.get('ok'):
        return payload.get('result', {}).get('message_thread_id'), None
    return None, payload.get('description') or f"HTTP {resp.status_code}"


def _resolve_thread_id(token, chat_id, creator, topics, fallback_thread_id=None):
    """Resolve message_thread_id for creator from topics.json or create a new forum topic."""
    if not creator or creator == '_default':
        return fallback_thread_id

    for k, tid in topics.items():
        if k.lower() == creator.lower() and tid is not None:
            return tid

    thread_id, err = _create_forum_topic(token, chat_id, creator)
    if thread_id is not None:
        topics[creator] = thread_id
        save_archive(topics, TOPICS_PATH)
        print(f"[{creator}] Topic baru dibuat di Telegram (thread_id={thread_id})")
        return thread_id

    print(f"[{creator}] Gagal buat topic otomatis ({err}), pakai topic fallback/General.")
    return fallback_thread_id


def _send_telegram_video(token, chat_id, file_path, title, creator, thread_id=None):
    """Upload a video to Telegram Bot API sendVideo, retrying on 429 and transient network errors."""
    url = f"https://api.telegram.org/bot{token}/sendVideo"
    tag = re.sub(r'[^0-9A-Za-z_]', '', creator or '')
    caption = f"{title}\n#{tag}" if tag else title

    data = {
        'chat_id': chat_id,
        'caption': caption[:1024],
        'supports_streaming': 'true',
    }
    if thread_id is not None:
        data['message_thread_id'] = str(thread_id)

    last_err = "Upload gagal setelah beberapa percobaan"
    max_attempts = 4
    for attempt in range(max_attempts):
        try:
            with open(file_path, 'rb') as f:
                resp = requests.post(
                    url,
                    data=data,
                    files={'video': (f"{title}.mp4", f, 'video/mp4')},
                    timeout=300,
                )
        except requests.RequestException as e:
            last_err = str(e)
            if attempt < max_attempts - 1:
                wait = 2 * (attempt + 1)
                print(f"Koneksi terputus ({title}), coba lagi dalam {wait}s...")
                time.sleep(wait)
                continue
            return False, last_err

        if resp.status_code == 429:
            try:
                wait = int(resp.json().get('parameters', {}).get('retry_after', 5))
            except Exception:
                wait = 5
            last_err = f"Rate limit ({wait}s)"
            if attempt < max_attempts - 1:
                print(f"Rate limit Telegram, tunggu {wait}s...")
                time.sleep(wait + 1)
                continue
            return False, last_err

        try:
            payload = resp.json()
        except Exception:
            payload = {'ok': False, 'description': resp.text[:300]}

        if resp.ok and payload.get('ok'):
            return True, None
        return False, payload.get('description') or f"HTTP {resp.status_code}"

    return False, last_err


def sync_to_telegram(targets):
    """Crawl new videos for each target and send them directly to Telegram without keeping local files."""
    token = os.environ.get('TELEGRAM_BOT_TOKEN', '').strip()
    chat_id = os.environ.get('TELEGRAM_CHAT_ID', '').strip()
    default_thread_id = os.environ.get('TELEGRAM_THREAD_ID', '').strip() or None

    if not token or not chat_id:
        print("Error: TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID wajib diisi di environment/secrets.")
        return 1

    if not targets:
        print("Tidak ada target creator. Isi creators.txt, CREATORS env, atau argumen CLI.")
        return 0

    archive = load_archive()
    topics = load_archive(TOPICS_PATH)
    sent_count = 0
    failed_count = 0

    for target in targets:
        videos = process_api_calls('raw_curl.txt', target=target, write_files=False)
        if not videos:
            continue

        creator_slug = videos[0].get('creator') or '_default'
        thread_id = _resolve_thread_id(
            token, chat_id, creator_slug, topics, fallback_thread_id=default_thread_id
        )

        # Kirim dari yang paling lama ke paling baru agar urutan chat rapi
        for i, video in enumerate(reversed(videos), 1):
            creator = video.get('creator') or '_default'
            title = video['title']
            post_id = video.get('id')
            link = video['link']

            if post_id and post_id in archive.get(creator, []):
                print(f"Skip (sudah di archive): {title}")
                continue

            print(f"[{creator}] {i}/{len(videos)} Proses: {title}")
            with tempfile.TemporaryDirectory() as tmp_dir:
                tmp_mp4 = os.path.join(tmp_dir, f"{title}.mp4")
                try:
                    download_single_video(link, tmp_mp4)
                except subprocess.CalledProcessError as e:
                    err = e.stderr.decode(errors='ignore') if e.stderr else str(e)
                    print(f"Gagal ffmpeg ({title}): {err[:300]}")
                    failed_count += 1
                    continue

                size = os.path.getsize(tmp_mp4)
                if size > MAX_TELEGRAM_BYTES:
                    mb = size / (1024 * 1024)
                    print(f"Skip ({title}): ukuran {mb:.1f} MB melebihi batas 50 MB Bot API Telegram.")
                    failed_count += 1
                    continue

                ok, err = _send_telegram_video(token, chat_id, tmp_mp4, title, creator, thread_id=thread_id)
                if ok:
                    print(f"Terkirim ke Telegram: {title} ({size / (1024 * 1024):.1f} MB)")
                    record_downloaded(archive, creator, post_id)
                    sent_count += 1
                    time.sleep(1)
                else:
                    print(f"Gagal kirim ke Telegram ({title}): {err}")
                    failed_count += 1

    print(f"\nRingkasan sync: {sent_count} terkirim, {failed_count} gagal/dilewati.")
    return 0 if failed_count == 0 else 1


if __name__ == "__main__":
    targets = _resolve_targets(sys.argv[1:])
    sys.exit(sync_to_telegram(targets))
