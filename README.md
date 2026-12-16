# DV (Downloader Video)

Tool CLI Python untuk crawl daftar video creator dari `shortnakal.com` dan mengunduh stream HLS (`.m3u8`) menjadi `.mp4` menggunakan `ffmpeg`.

## Prasyarat

- Python 3
- Library `requests`:
  ```powershell
  pip install requests
  ```
- `ffmpeg` terpasang dan tersedia di `PATH`

## Cara Pakai

Jalankan menu utama:

```powershell
python main.py
```

Pilihan menu:
1. **Extract & Crawl** — Ambil daftar video baru dari link creator (contoh: `http://shortnakal.com/creator/zetzahra`), username langsung (contoh: `zetzahra`), atau kosongkan untuk membaca `raw_curl.txt` (mendukung format cURL maupun PowerShell `Invoke-WebRequest`). Otomatis melewati item yang sudah tercatat di `archive.json` atau sudah ada di `downloads/` dan berhenti lebih awal saat mencapai postingan lama. Hasil disimpan ke `metadata.json` dan `links.txt`.
2. **Download Video** — Mengunduh video dari `metadata.json` (atau fallback ke `links.txt`) ke folder `downloads/<creator>/` (skip otomatis jika sudah ada di `archive.json` atau di disk, dan mencatat ID yang selesai ke `archive.json`).
3. **Jalankan Semua** — Crawl lalu langsung download.

### Menjalankan Skrip Secara Langsung

- Crawl creator tertentu:
  ```powershell
  python run_curls.py zetzahra
  ```
- Download dari `metadata.json` / `links.txt`:
  ```powershell
  python downloader.py
  ```

## Struktur File

- `main.py` — Menu CLI interaktif.
- `run_curls.py` — Crawler API paginasi (`cursor`) dan parser `raw_curl.txt` / URL / username creator.
- `downloader.py` — Downloader `.m3u8` ke `.mp4` via `ffmpeg` (mendukung segmen non-standar seperti `.png`) dan pencatat `archive.json`.
- `sync_telegram.py` — Crawl video baru, remux ke folder temporer, kirim langsung ke Bot Telegram per Topic creator (auto hapus file temp), lalu simpan ID ke `archive.json` dan `topics.json`.
- `topics.json` — Mapping `creator` → `message_thread_id` Topic Telegram (otomatis dibuat jika ada creator baru).
- `creators.txt` — Daftar creator default untuk `sync_telegram.py` / GitHub Actions.
- `web/` — Halaman frontend statis untuk Cloudflare Pages (`Cek Video Baru`, trigger GitHub Actions, status workflow runs, dan `archive.json`).
- `functions/` — Cloudflare Pages Functions (`/api/check`, `/api/dispatch`, `/api/status`) agar `GITHUB_PAT` tersimpan aman di server Cloudflare dan bisa cek video baru langsung tanpa perlu input repo/token di browser.
- `.github/workflows/sync-telegram.yml` — Workflow GitHub Actions untuk sync otomatis ke Telegram dan commit `archive.json` serta `topics.json`.
- `extractor.py` — Ekstraktor regex URL stream dari `raw_curl.txt` ke `links.txt`.
- `har_extractor.py` — Ekstraktor regex URL stream dari file `data.har` ke `links.txt`.

## Sinkronisasi Otomatis ke Telegram (GitHub Actions)

1. Push repo ini ke GitHub (**jangan** commit `raw_curl.txt` atau `downloads/` — sudah diblokir di `.gitignore`).
2. Tambahkan **Repository Secrets** di GitHub (`Settings` → `Secrets and variables` → `Actions`):
   - `TELEGRAM_BOT_TOKEN` — Token bot dari `@BotFather`.
   - `TELEGRAM_CHAT_ID` — ID chat/group/channel tujuan (pastikan bot sudah jadi member/admin).
   - `TELEGRAM_THREAD_ID` *(opsional)* — ID topic jika mengirim ke Telegram Group Forum.
3. Isi username/link creator di `creators.txt` (atau masukkan saat trigger manual).
4. Buka tab **Actions** → **Sync Videos to Telegram** → **Run workflow**. Video akan diunduh ke temp runner, dikirim ke Telegram dengan nama `<title>.mp4` + tag `#<creator>`, lalu `archive.json` otomatis di-commit ulang agar video lama tidak terkirim lagi.

*(Catatan: Telegram Bot API standar membatasi ukuran maksimal **50 MB** per video.)*

## Frontend Control Panel (Cloudflare Pages)

Halaman web tersedia di `web/` bersama backend ringan di `functions/`:
- **Preview lokal**: jalankan `python -m http.server 8080 -d web` lalu buka `http://localhost:8080`.
- **Deploy ke Cloudflare Pages**:
  1. Hubungkan repo GitHub ke **Cloudflare Pages**.
  2. Biarkan **Build command** kosong, dan isi **Build output directory** dengan `web` (Cloudflare otomatis memuat `/functions` di root).
  3. Tambahkan **Environment variables** (Secret) di Cloudflare Pages (*Settings → Variables and Secrets*):
     - `GITHUB_PAT` — GitHub Personal Access Token dengan izin *Actions: Read & write* + *Contents: Read* pada repo `pulba/saveonsave`.
     - `ADMIN_PIN` *(opsional)* — PIN pengaman jika ingin membatasi siapa yang bisa klik **Kirim ke Telegram** dari URL publik.
  4. Buka `https://saveonsave.pages.dev/`, langsung ketik username/URL creator → klik **Cek Video Baru** atau **Kirim ke Telegram**.

## Terabox Tanpa Install

Panel web punya kartu **Terabox Tanpa Install**: tempel link share Terabox
(`1024tera.com`, `terabox.com`, dll), klik **Lihat File**, folder bisa
ditelusuri dan file punya tombol **Download** (`functions/api/terabox.js`).

- Lihat daftar file: jalan tanpa login/akun.
- Download langsung: Terabox menolak request anonim (`errno 2`), jadi perlu
  cookie `ndus` dari akun Terabox yang sudah login di browser, disimpan
  sebagai secret `TERABOX_NDUS` di Cloudflare Pages (Settings → Variables
  and Secrets). Jangan commit nilai cookie ini ke repo.
- Jika `ADMIN_PIN` diaktifkan, endpoint ini ikut terkunci PIN yang sama.
- Tombol **Ke Telegram** per file / **Kirim Semua** menjalankan workflow
  `terabox-telegram.yml` (`terabox_telegram.py`): download di GitHub Actions
  lalu kirim ke topic Telegram bernama foldernya, arsip anti-dobel di
  `archive.json` (kunci `terabox:<surl>`), file >50 MB dilewati (batas bot).
  Untuk mode ini cookie yang sama juga disimpan sebagai Actions secret
  `TERABOX_NDUS` di GitHub (Settings → Secrets and variables → Actions),
  selain secret Cloudflare untuk download langsung ke HP.
