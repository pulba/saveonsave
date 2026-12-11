import re
import os
import json
import urllib.parse

def deep_extract(file_path):
    if not os.path.exists(file_path):
        print(f"File {file_path} tidak ditemukan.")
        return

    with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
        content = f.read()

    # Cari semua yang polanya seperti link stream nakal.asia
    # Kita cari m3u8 yang mungkin di-encode atau terselip
    pattern = r'https?://[^\s"\'\\]+nakal\.asia/stream/[^\s"\'\\]+\.m3u8\?[^\s"\'\\]+'
    links = re.findall(pattern, content)
    
    # Jika tidak ketemu, cari yang tanpa .m3u8 tapi punya signature
    if not links:
        pattern = r'https?://[^\s"\'\\]+nakal\.asia/stream/[^\s"\'\\]+\?[^\s"\'\\]+s=[a-f0-9]+'
        links = re.findall(pattern, content)

    clean_links = []
    for l in links:
        # Decode URL jika ter-encode
        l = urllib.parse.unquote(l)
        # Bersihkan karakter escape common di JSON/JS
        l = l.replace('\\u0026', '&').replace('\\', '').replace('&amp;', '&')
        # Potong jika ada karakter sampah di ujung
        l = re.split(r'["\'\s]', l)[0]
        
        # Simpan jika ada parameter (biasanya s= atau b=)
        if '?' in l and l not in clean_links:
            clean_links.append(l)

    if clean_links:
        with open('links.txt', 'w') as f:
            f.write('\n'.join(clean_links))
        print(f"BERHASIL! Menemukan {len(clean_links)} link video asli.")
        print("Silakan jalankan: python downloader.py")
    else:
        print("Masih belum ketemu. Sepertinya link-nya di-generate dinamis.")
        print("Coba cara terakhir: Copy salah satu link 'induyyy?type=videos...'")
        print("Lalu klik tab 'Response' di sebelah kanan tab Network. Apakah ada link m3u8 di sana?")

if __name__ == "__main__":
    deep_extract('raw_curl.txt')
