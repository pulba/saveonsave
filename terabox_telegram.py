"""Download files from a Terabox share link and send them to Telegram.

Env: TERABOX_URL (required), TERABOX_DIR, TERABOX_FS_IDS (comma separated,
empty = all files in TERABOX_DIR), TERABOX_NDUS (logged-in cookie, required
for download), TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_THREAD_ID.
Set TERABOX_LIST_ONLY=1 to only print the file list (no download/send).
"""
import json
import os
import re
import sys
import tempfile
import time
from urllib.parse import parse_qs, unquote, urlparse

import requests

from downloader import load_archive, record_downloaded, save_archive
from sync_telegram import MAX_TELEGRAM_BYTES, TOPICS_PATH, _resolve_thread_id, _send_telegram_video

ALLOWED_HOSTS = {
    'terabox.com', '1024tera.com', '1024terabox.com', 'terabox.app',
    'teraboxapp.com', 'freeterabox.com', 'mirrobox.com', 'nephobox.com',
    '4funbox.com', '4funbox.co', 'momerybox.com', 'tibibox.com',
    'teraboxshare.com', 'teraboxlink.com', 'terasharefile.com',
}
UA = ('Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 '
      'Chrome/120.0 Mobile Safari/537.36')
MAX_FILES = 50


def parse_share_url(text):
    url = urlparse((text or '').strip())
    host = url.hostname or ''
    if host.removeprefix('www.') not in ALLOWED_HOSTS:
        return None
    qs = parse_qs(url.query)
    surl = (qs.get('surl') or [''])[0]
    if not surl:
        m = re.search(r'/s/1?([A-Za-z0-9_-]+)', url.path)
        surl = m.group(1) if m else ''
    if not re.fullmatch(r'[A-Za-z0-9_-]+', surl or ''):
        return None
    return {'host': host, 'surl': surl, 'path': (qs.get('path') or [''])[0]}


class TeraboxShare:
    def __init__(self, share, ndus=''):
        self.host = share['host']
        self.surl = share['surl']
        self.session = requests.Session()
        self.session.headers.update({
            'User-Agent': UA,
            'Referer': f"https://{self.host}/wap/share/filelist?surl={self.surl}",
        })
        if ndus:
            self.session.cookies.set('ndus', ndus)
        page = self.session.get(
            f'https://{self.host}/wap/share/filelist', params={'surl': self.surl}, timeout=30)
        m = re.search(r'%28%22(.*?)%22%29', page.text) or re.search(r'"jsToken"\s*:\s*"([^"]+)"', page.text)
        if not m:
            raise RuntimeError('jsToken tidak ditemukan, link mungkin kedaluwarsa.')
        self.base = {'app_id': 250528, 'web': 1, 'channel': 'dubox',
                     'clienttype': 0, 'jsToken': unquote(m.group(1))}
        # Quirk: shorturlinfo wants "1"+surl, share/list wants bare surl.
        self.info = self._get('/api/shorturlinfo', shorturl=f'1{self.surl}', root=1)
        if self.info.get('errno') != 0:
            raise RuntimeError(f"Terabox menolak link ini (errno {self.info.get('errno')}).")

    def _get(self, path, **params):
        res = self.session.get(f'https://{self.host}{path}',
                               params={**self.base, **params}, timeout=30)
        return res.json()

    def list_dir(self, dir_path):
        data = self._get('/share/list', shorturl=self.surl, root=0,
                         dir=dir_path, page=1, num=200)
        if data.get('errno') != 0:
            raise RuntimeError(f"Gagal membuka folder {dir_path} (errno {data.get('errno')}).")
        return data.get('list') or []

    def collect_files(self, dir_path, fs_ids):
        """Files in dir_path (recursive when fs_ids empty), filtered by fs_ids."""
        if not dir_path:
            items = self.info.get('list') or []
            if len(items) == 1 and str(items[0].get('isdir')) == '1':
                dir_path = items[0]['path']
                items = self.list_dir(dir_path)
        else:
            items = self.list_dir(dir_path)
        files, stack = [], list(items)
        while stack and len(files) < MAX_FILES:
            item = stack.pop(0)
            if str(item.get('isdir')) == '1':
                if not fs_ids:  # recurse only for "send all"
                    stack.extend(self.list_dir(item['path']))
            elif not fs_ids or str(item.get('fs_id')) in fs_ids:
                files.append(item)
        return dir_path, files

    def download_link(self, fs_id):
        res = self.session.post(
            f'https://{self.host}/share/download',
            params={**self.base, 'sign': self.info.get('sign'),
                    'timestamp': self.info.get('timestamp'),
                    'shareid': self.info.get('shareid'),
                    'primaryid': self.info.get('shareid'),
                    'uk': self.info.get('uk'), 'product': 'share'},
            data={'fid_list': json.dumps([int(fs_id)])}, timeout=30)
        data = res.json()
        if data.get('errno') != 0 or not data.get('dlink'):
            raise RuntimeError(
                f"Terabox menolak download (errno {data.get('errno')}). "
                'Pastikan secret TERABOX_NDUS terisi cookie ndus yang masih berlaku.')
        return data['dlink']

    def download_file(self, fs_id, dest):
        with self.session.get(self.download_link(fs_id), stream=True, timeout=600) as res:
            res.raise_for_status()
            with open(dest, 'wb') as f:
                for chunk in res.iter_content(1024 * 1024):
                    f.write(chunk)


def _send_document(token, chat_id, file_path, name, caption, thread_id=None):
    data = {'chat_id': chat_id, 'caption': caption[:1024]}
    if thread_id is not None:
        data['message_thread_id'] = str(thread_id)
    with open(file_path, 'rb') as f:
        resp = requests.post(f'https://api.telegram.org/bot{token}/sendDocument',
                             data=data, files={'document': (name, f)}, timeout=300)
    payload = resp.json() if resp.headers.get('content-type', '').startswith('application/json') else {}
    if resp.ok and payload.get('ok'):
        return True, None
    return False, payload.get('description') or f'HTTP {resp.status_code}'


def main():
    share = parse_share_url(os.environ.get('TERABOX_URL', ''))
    if not share:
        print('Error: TERABOX_URL tidak valid.')
        return 1
    dir_path = os.environ.get('TERABOX_DIR', '').strip() or share['path']
    fs_ids = {s.strip() for s in os.environ.get('TERABOX_FS_IDS', '').split(',') if s.strip()}

    tb = TeraboxShare(share, os.environ.get('TERABOX_NDUS', '').strip())
    dir_path, files = tb.collect_files(dir_path, fs_ids)
    print(f'Folder: {dir_path or "/"} — {len(files)} file dipilih.')
    for f in files:
        print(f"  {f.get('server_filename')} ({int(f.get('size') or 0) / 1048576:.1f} MB)")
    if os.environ.get('TERABOX_LIST_ONLY') == '1':
        return 0
    if not files:
        print('Tidak ada file untuk dikirim.')
        return 1

    token = os.environ.get('TELEGRAM_BOT_TOKEN', '').strip()
    chat_id = os.environ.get('TELEGRAM_CHAT_ID', '').strip()
    if not token or not chat_id:
        print('Error: TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID wajib diisi di secrets.')
        return 1
    if not os.environ.get('TERABOX_NDUS', '').strip():
        print('Error: secret TERABOX_NDUS belum diisi, Terabox menolak download anonim.')
        return 1

    topic_name = (dir_path or 'Terabox').rstrip('/').split('/')[-1] or 'Terabox'
    topics = load_archive(TOPICS_PATH)
    thread_id = _resolve_thread_id(
        token, chat_id, topic_name, topics,
        fallback_thread_id=os.environ.get('TELEGRAM_THREAD_ID', '').strip() or None)
    archive = load_archive()
    archive_key = f"terabox:{share['surl']}"
    sent = failed = 0

    for item in files:
        name = item.get('server_filename') or 'file'
        fs_id = str(item.get('fs_id'))
        size = int(item.get('size') or 0)
        if fs_id in archive.get(archive_key, []):
            print(f'Skip (sudah terkirim): {name}')
            continue
        if size > MAX_TELEGRAM_BYTES:
            print(f'Skip ({name}): {size / 1048576:.1f} MB melebihi batas 50 MB bot Telegram.')
            failed += 1
            continue
        print(f'Proses: {name}')
        with tempfile.TemporaryDirectory() as tmp:
            dest = os.path.join(tmp, name)
            try:
                tb.download_file(fs_id, dest)
            except Exception as e:  # noqa: BLE001 - report and continue with next file
                print(f'Gagal download {name}: {e}')
                failed += 1
                continue
            if os.path.getsize(dest) > MAX_TELEGRAM_BYTES:
                print(f'Skip ({name}): hasil download melebihi 50 MB.')
                failed += 1
                continue
            title = os.path.splitext(name)[0]
            if name.lower().endswith(('.mp4', '.mov')):
                ok, err = _send_telegram_video(token, chat_id, dest, title, topic_name, thread_id=thread_id)
            else:
                ok, err = _send_document(token, chat_id, dest, name, f'{name}\n#{topic_name}', thread_id)
        if ok:
            print(f'Terkirim ke Telegram: {name}')
            record_downloaded(archive, archive_key, fs_id)
            sent += 1
            time.sleep(1)
        else:
            print(f'Gagal kirim {name}: {err}')
            failed += 1

    print(f'\nRingkasan Terabox: {sent} terkirim, {failed} gagal/dilewati.')
    return 0 if failed == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
