import os
import sys

def main():
    print("=== DV (Downloader Video) Nakal ===")
    print("1. Extract & Crawl (link / username / raw_curl.txt)")
    print("2. Download Video (dari metadata.json / links.txt)")
    print("3. Jalankan Semua (Crawl lalu Download)")
    
    choice = input("\nPilih (1/2/3): ")
    
    if choice == '1':
        import run_curls
        target = input("Link / username creator (kosongkan untuk raw_curl.txt): ").strip() or None
        run_curls.process_api_calls('raw_curl.txt', target=target)
    elif choice == '2':
        import downloader
        downloader.download_videos()
    elif choice == '3':
        import run_curls
        import downloader
        target = input("Link / username creator (kosongkan untuk raw_curl.txt): ").strip() or None
        print("\n--- Tahap 1: Crawling ---")
        run_curls.process_api_calls('raw_curl.txt', target=target)
        print("\n--- Tahap 2: Downloading ---")
        downloader.download_videos()
    else:
        print("Pilihan tidak valid.")

if __name__ == "__main__":
    main()
