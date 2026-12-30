# Cek File

Aplikasi web untuk memeriksa file kiriman sebelum dibuka, dan mengecilkan ukuran foto, video, dan dokumen. Dibuat untuk orang awam yang sering menerima "undangan pernikahan", "resi paket", atau "surat tilang" lewat WhatsApp atau email.

**Coba di sini: <https://hanzelbro.github.io/cek-file/>**

## Halaman Periksa

Jenis file dikenali dari isinya, bukan dari namanya.

| Jenis | Yang diperiksa |
|---|---|
| APK | Daftar izin dan susunan file |
| EXE, MSI | Nama yang menyamar. Untuk EXE, juga tanda tangan digital dan permintaan hak administrator |
| PDF | Skrip, perintah membuka program, dan file yang ditempelkan |
| Word, Excel, PowerPoint, OpenDocument | Makro, file yang ditempelkan, dan templat dari internet |
| ZIP | Isinya, satu tingkat. Berlaku juga untuk XAPK dan APKS |
| Skrip, pintasan, file disk, halaman web, JAR | Dikenali sebagai file yang bisa menjalankan perintah atau menipu |
| Lainnya, termasuk foto, video, RAR, dan 7z | Hanya kecocokan isi dengan nama |

### Hasil untuk APK

Cek File membaca daftar izin di dalam file, lalu menjelaskan bahayanya dengan bahasa sehari-hari.

| Hasil | Artinya |
|---|---|
| **Jangan pasang** | Ada tanda bahaya berat, misalnya bisa membaca SMS atau mengendalikan layar, atau ada dua tanda waspada |
| **Hati-hati** | Ada satu tanda waspada |
| **Tidak ada tanda bahaya yang dikenali** | Bukan jaminan aman |

### Hasil untuk EXE

EXE tidak punya daftar izin, jadi pemeriksaannya lebih terbatas. Hasilnya hanya dua, dan sengaja tidak ada hasil yang menenangkan.

| Hasil | Artinya |
|---|---|
| **Jangan jalankan** | Nama filenya menyamar sebagai dokumen, misalnya `invoice.pdf.exe` atau `Undangan.exe` |
| **Belum bisa dipastikan** | Semua EXE lainnya, disertai langkah pemeriksaan lanjutan di laptop |

Tanda tangan digital dan permintaan hak administrator ditampilkan sebagai informasi saja. Keaslian tanda tangannya tidak diperiksa.

### Hasil untuk file lain

| Hasil | Artinya |
|---|---|
| **Jangan buka** | Ada tanda bahaya, misalnya makro yang jalan otomatis, PDF yang membuka program, atau program yang menyamar |
| **Hati-hati** | Ada yang perlu dipastikan, misalnya makro, skrip, kata sandi, atau isi yang tidak cocok dengan namanya |
| **Tidak ada tanda bahaya yang dikenali** | PDF, dokumen Office, dan ZIP yang bersih dari tanda di atas. Bukan jaminan aman |
| **Belum bisa dipastikan** | Isinya tidak diperiksa mendalam |

## Halaman Kompres

| File | Hasil |
|---|---|
| Foto (JPG, PNG, WebP, AVIF, dan HEIC di browser yang mendukungnya) | JPG, atau WebP kalau latarnya transparan |
| Video (MP4, MOV, MKV, WebM) | MP4, atau WebM di browser tanpa encoder H.264 |
| Audio (MP3, WAV, M4A, OGG, FLAC) | M4A, atau OGG kalau laju datanya terlalu rendah untuk AAC |
| PDF, Office (`.docx`, `.pptx`, `.xlsx`), OpenDocument | Format yang sama, dengan gambar yang dikecilkan |
| Lainnya, termasuk Office lama (`.doc`, `.xls`, `.ppt`) | ZIP berisi file yang sama persis |

- Pengguna memilih ukuran paling besar (200 KB, 500 KB, 1 MB, atau angka sendiri dalam KB atau MB) atau tingkat mutu. 1 KB dihitung 1.000 byte, supaya hasilnya lolos di situs yang memakai hitungan mana pun.
- Kalau mutu terendah belum muat, dimensi foto dan video atau resolusi gambar di dokumen hanya diperkecil setelah pengguna setuju.
- Lokasi dan data kamera tidak ikut tersimpan di foto dan video hasil. File yang sudah di bawah batas ukuran tidak diubah, jadi datanya masih ada.
- Di PDF dan dokumen Office, hanya gambar yang disentuh. Nama pembuat dokumennya tetap ada. Gambar CMYK, hitam putih 1 bit, dan PNG transparan dibiarkan.
- Dokumen yang ditandatangani secara digital, termasuk PDF ber-e-meterai, tidak diubah supaya tetap sah. Dokumen terkunci juga tidak.
- Video dan audio memakai encoder bawaan browser (WebCodecs), jadi dukungan jenis filenya bergantung pada browser.
- Kalau hasilnya tidak lebih kecil, pengguna diberi tahu dan disarankan memakai file aslinya.
- GIF, gambar bergerak, dan AVI belum didukung. Batas PDF 200 MB, dan batas ZIP 4 GB.

## Privasi

File dibaca di browser dan tidak diunggah. Aturan `connect-src 'none'` di `index.html` membuat browser melarang halaman ini mengirim data lewat skrip. File yang masuk lewat menu Bagikan di Android disimpan sebentar di cache perangkat, lalu dihapus saat mulai diperiksa.

## Batasan

- Cek File membaca izin dan susunan file, bukan isi programnya. Malware tanpa izin mencolok bisa lolos.
- Aplikasi asli juga bisa meminta izin besar, jadi hasil "Jangan pasang" tidak selalu berarti malware. Untuk aplikasi asli, pasang dari Play Store.
- Tautan di dalam PDF dan dokumen tidak diperiksa. Celah keamanan di dalam foto, video, atau dokumen juga tidak dicari.
- ZIP diperiksa sampai 1.000 file dan 150 MB isi terbuka. Selebihnya dilaporkan belum diperiksa. Arsip di dalam ZIP tidak dibuka.
- PDF dan dokumen Office lama di atas 200 MB tidak diperiksa isinya.

## Menjalankan di komputer sendiri

Halaman ini perlu server web lokal. Membuka `index.html` langsung dari folder tidak akan berjalan.

```sh
npx serve .
```

Untuk mencoba, pakai `contoh/Undangan Pernikahan Digital.apk`. File itu tiruan: isinya hanya daftar izin, tanpa program, dan tidak bisa dipasang.

Tidak ada proses build, dan tidak ada yang perlu dipasang. Untuk memublikasikannya, unggah isi folder ini ke hosting statis dengan HTTPS, misalnya GitHub Pages.

## Tes

Perlu Node.js 22 atau lebih baru.

```sh
npm test
```

File untuk tes dibuat oleh skrip `tests/buat-*.js`, dan tidak berisi program. Jangan memasukkan malware asli ke repo ini.

## Berkontribusi

Aturan bahaya ada di `rules.js`. Jika menambah atau mengubah aturan, sertakan contohnya di folder `tests`. Tulis penjelasan yang bisa dipahami orang yang tidak mengerti istilah teknis.

| File | Isi |
|---|---|
| `inspect.js` | Mengenali jenis file dan memilih pemeriksaannya |
| `zip.js`, `cfb.js` | Membuka dan membuat ZIP, dan membuka format lama Microsoft |
| `apk.js` | Membaca manifest biner Android, termasuk yang sengaja dirusak |
| `office.js`, `pdf.js` | Mencari makro, skrip, dan file yang ditempelkan |
| `exe.js` | Membaca susunan program Windows: tanda tangan digital dan permintaan hak administrator |
| `rules.js` | Tanda bahaya dan penilaian |
| `foto.js`, `jpeg.js` | Mengecilkan foto dan gambar di dalam dokumen |
| `kompres-pdf.js`, `kompres-office.js`, `kompres-media.js` | Mengecilkan PDF, dokumen Office, dan video atau audio |
| `app.js`, `index.html` | Halaman Periksa |
| `kompres.js`, `kompres.html` | Halaman Kompres |
| `common.js`, `style.css` | Dipakai kedua halaman |
| `sw.js`, `manifest.webmanifest` | Mode offline dan menu Bagikan di Android |

Ikon di `icons/` masih sementara.

## Lisensi

[MIT](LICENSE), kecuali pustaka pihak ketiga di folder `pustaka/`. Filenya tidak diubah dari paket npm resminya, hanya diganti namanya.

| Pustaka | Versi | Lisensi | Sumber |
|---|---|---|---|
| pdf-lib | 1.17.1 | [MIT](pustaka/pdf-lib.LICENSE.md) | <https://github.com/Hopding/pdf-lib> |
| Mediabunny | 1.66.8 | [MPL-2.0](pustaka/mediabunny.LICENSE) | <https://github.com/Vanilagy/mediabunny> |
