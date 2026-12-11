import json
import re
import os

def extract_from_har(file_path):
    if not os.path.exists(file_path):
        print(f"File {file_path} tidak ditemukan.")
        return

    print("Sedang membaca file HAR (ini mungkin agak lama jika filenya besar)...")
    with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
        try:
            har_data = json.load(f)
        except Exception as e:
            print(f"Gagal membaca JSON: {e}")
            return

    links = []
    # Cari di setiap entry (request & response)
    for entry in har_data.get('log', {}).get('entries', []):
        # Cari di response body
        content = entry.get('response', {}).get('content', {}).get('text', '')
        if content:
            # Regex untuk link m3u8
            found = re.findall(r'https?://kinan\.nakal\.asia/stream/[^\s"\'\\]+\.m3u8\?[^\s"\'\\]+', content)
            links.extend(found)

    # Bersihkan dan unikkan link
    clean_links = []
    for l in links:
        l = l.replace('\\u0026', '&').replace('\\', '').replace('&amp;', '&')
        l = l.split('"')[0].split("'")[0].split(" ")[0]
        if '?' in l and l not in clean_links:
            clean_links.append(l)

    if clean_links:
        with open('links.txt', 'w') as f:
            f.write('\n'.join(clean_links))
        print(f"MANTAP! Berhasil menemukan {len(clean_links)} link video asli di links.txt")
    else:
        print("Masih belum ketemu di file HAR. Pastikan saat save HAR tadi, video-video sudah ter-load di layar.")

if __name__ == "__main__":
    extract_from_har('data.har')
