# Lembar — Scan & TTD tanpa batas (v0.2.0)

Pengganti Adobe Scan + Acrobat (ttd) + iLovePDF untuk kerja harian. 100% offline: dokumen, tanda tangan, dan cap tidak pernah keluar dari HP.

## Fitur v0.1
- **Scan tanpa batas**: kamera / galeri, deteksi tepi kertas otomatis, luruskan perspektif, 4 filter (Dokumen, Asli, Abu-abu, Hitam-putih), atur sudut manual, putar, urutkan, hapus. Semua halaman dipasang di kertas **A4 atau Letter yang sama ukurannya**. Tanpa watermark.
- **TTD / Paraf / Cap**: masing-masing **maks. 3 sampel**. Dibuat dengan menggambar di layar atau foto dari kertas (latar otomatis transparan, pilihan tinta asli/hitam/biru). Tempel ke PDF mana saja: geser, ubah ukuran, paraf bisa disalin ke semua halaman.
- **Alat**: Gabung (PDF + foto), Pisah (ambil halaman / pecah per halaman ZIP), Kompres (3 level), Word → PDF (.docx), Excel → PDF (.xlsx/.xls/.csv), PDF → Word (teks + OCR Bahasa Indonesia untuk PDF hasil scan).

## Baru di v0.2
- **Scan otomatis**: kamera di dalam aplikasi, garis tepi kertas tampil langsung, jepret sendiri saat kertas terdeteksi & HP diam (bisa dimatikan → Manual), tombol lampu kilat.
- **Ukuran kertas**: Otomatis (tebak A4/F4/Letter/Legal dari bentuk kertas), A4, F4, Letter, Legal, A5, Custom (mm).
- **Edit PDF**: teks, tanggal, ubah tulisan (tutup + ketik ulang), kotak tutup, stabilo, coretan, gambar/logo.
- **Atur & putar**, **Nomor halaman**, **Tanda air**, **PDF → JPG**.
- **Buka kunci** (batasan, atau sandi yang diketahui) & **Proteksi** (AES-256) memakai qpdf (WebAssembly).
- Menerima file dari menu **Bagikan** Android.

## Batasan yang perlu diketahui
- Word/Excel → PDF dirender di HP memakai huruf yang tersedia di Android. Tata letak bisa sedikit bergeser dari aslinya, dan teks hasilnya berupa gambar (tidak bisa diblok).
- PDF → Word mengambil teks & paragraf, bukan tata letak persis (tabel/kolom jadi teks biasa).
- Kompres mengubah halaman menjadi gambar (teks tidak bisa disalin).
- File .doc (Word lama) belum didukung — simpan ulang sebagai .docx.

## Struktur
```
index.html, styles.css, manifest.webmanifest, sw.js (cache offline)
js/app.js      navigasi + daftar dokumen
js/scan.js     alur scan & editor halaman
js/imaging.js  deteksi tepi, homografi, filter, ekstraksi ttd/cap
js/pdfbuild.js gambar → PDF ukuran seragam
js/sign.js     slot ttd/paraf/cap + penempel ke PDF
js/tools.js    gabung, pisah, kompres, konversi
js/db.js       IndexedDB
lib/           qpdf (wasm), pdf-lib, pdf.js, docx-preview, docx, SheetJS, html2canvas, tesseract (+ data ind/eng)
```

## Menjalankan
Perlu disajikan lewat HTTPS (atau `localhost`), tidak bisa dibuka langsung sebagai file:
```
python3 -m http.server 8080   # lalu buka http://localhost:8080
```

## Jadi APK / Play Store (alur sama dengan Teman Suci)
1. Hosting folder ini di domain HTTPS (mis. GitHub Pages atau domain sendiri).
2. Bungkus sebagai Trusted Web Activity dengan Bubblewrap / PWABuilder → hasil `.aab`.
3. Taruh `/.well-known/assetlinks.json` di domain tersebut (SHA-256 kunci tanda tangan).
4. Unggah ke Play Console akun Nugroho Apps.
Setelah sekali dibuka, seluruh aset (termasuk OCR ±15 MB) tersimpan dan aplikasi jalan tanpa internet.
