# Simulasi SKD (offline, Android)

Aplikasi web yang bisa dipasang (PWA). Setelah dibuka sekali dengan internet, semuanya jalan tanpa internet.

## Isi folder
| File | Fungsi |
|---|---|
| `index.html`, `style.css`, `app.js` | Aplikasi |
| `soal.json` | Bank soal bawaan (31 soal contoh orisinal, belum terverifikasi) |
| `sw.js` | Service worker (membuat aplikasi jalan offline) |
| `manifest.webmanifest`, `icon*.png/svg` | Agar bisa dipasang ke layar utama |

## Memasang di Android
PWA hanya bisa dipasang dari alamat **HTTPS** (atau `localhost`). Alamat `http://192.168.x.x` dari komputer ke ponsel tidak memenuhi syarat.

1. Unggah seluruh isi folder `skd-sim` ke hosting statis berbasis HTTPS yang Anda pilih sendiri (misalnya GitHub Pages atau Netlify, keduanya gratis).
2. Buka alamatnya di **Chrome Android** dengan internet. Tunggu halaman selesai dimuat.
3. Menu Chrome (tiga titik) > **Pasang aplikasi** atau **Tambahkan ke layar utama**.
4. Buka sekali dari ikonnya dengan internet menyala, lalu coba mode pesawat. Aplikasi harus tetap terbuka.

Catatan: data riwayat disimpan di ponsel. Pakai **Atur > Ekspor cadangan** secara berkala.

## Menambah soal
- `soal-tambahan-01.json`: 91 soal orisinal tambahan (TWK 28, TIU 48, TKP 15; soal deret dan aritmetika dihitung lewat skrip). Impor lewat Atur > Impor soal. Semuanya belum terverifikasi.
- `soal-tambahan-02-tkp.json`: 24 soal TKP tambahan. Bersama file 01 dan soal bawaan, jumlah TKP menjadi 48, cukup untuk simulasi penuh 45 soal. Urutan opsi TKP diacak setiap ujian.
- `soal-tambahan-03-twk-tiu.json`: 38 soal (TWK 24, TIU 14). Opsi TWK dan TIU juga diacak, kecuali bila opsinya angka atau uang.
- `soal-tambahan-04-tkp.json`: 94 soal TKP (11 subtema: pelayanan publik, jejaring kerja, sosial budaya, TIK, profesionalisme, semangat berprestasi, kreativitas, orientasi pada orang lain, pengendalian diri, integritas, anti-radikalisme).
- `soal-tambahan-05-twk-tiu.json`: 59 soal (TWK 28, TIU 31).
- Bank gabungan semua sumber: TWK 90, TIU 105, TKP 142 (337 soal). Itu cukup untuk tiga simulasi penuh berturut-turut tanpa soal yang sama (3 x 30 TWK, 3 x 35 TIU, 3 x 45 TKP).
- Aplikasi mendahulukan soal yang belum pernah keluar. Penghitungnya bertambah saat sesi diselesaikan, disimpan di perangkat, dan direset bila riwayat dihapus.
- **Lewat aplikasi:** Atur > Impor soal (.json). Tanpa hosting ulang.
- **Bank utama:** edit `soal.json`, unggah ulang, buka aplikasi saat online.
- Id sama = soal diganti. Format ada di Atur > "Format file soal".
- Isi `"terverifikasi": true` hanya untuk soal yang kunci dan pembahasannya sudah Anda cek. Di Atur ada opsi memakai hanya soal terverifikasi.

## Mengubah kode aplikasi
Setelah mengubah `index.html`, `style.css`, atau `app.js`, naikkan nomor `VERSI` di `sw.js` (sekarang `skd-v2`, ganti ke `skd-v3`, dan seterusnya) agar ponsel mengambil versi baru. Versi baru baru aktif pada pembukaan aplikasi berikutnya, jadi buka aplikasi dua kali dengan internet setelah pembaruan.

## Uji lokal di komputer
```powershell
py -m http.server 8765 --bind 127.0.0.1 --directory skd-sim
```
Lalu buka http://localhost:8765 (localhost dianggap aman, jadi service worker aktif).

## Ambang lulus
Angka bawaan (TWK 65, TIU 80, TKP 166) hanyalah contoh dari SKD 2024. Ganti di Atur sesuai pengumuman resmi tahun Anda mendaftar.
