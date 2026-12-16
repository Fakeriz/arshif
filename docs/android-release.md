# Panduan Rilis Android Arshif (`app.arshif`)

Dokumen ini menjelaskan proses build, penandatanganan (*signing*), verifikasi, dan publikasi rilis Android Arshif melalui GitHub Actions ([release-android.yml](../.github/workflows/release-android.yml)) pada repositori publik `Fakeriz/arshif`.

> **Peringatan Keamanan:** Repositori ini bersifat **publik**. Jangan pernah menaruh atau meng-commit berkas `.keystore`, `.jks`, `.p12`, `.pem`, `.env` (kecuali `.env.example`), kata sandi keystore, atau string base64 keystore ke Git, log CI, maupun dokumentasi.

---

## 1. Lokasi Keystore & Backup Rahasia

- **Keystore produksi (di luar repositori):** `/home/ubuntu/.secrets/arshif/arshif-release.keystore` (PKCS12, permission `600`, folder `700`).
- **Metadata lokal (di luar repositori):** `/home/ubuntu/.secrets/arshif/keystore.env` (permission `600`).
- **Backup:** Simpan salinan terenkripsi `/home/ubuntu/.secrets/arshif/` di pengelola kata sandi / brankas offline terpisah. Jika keystore ini hilang, pembaruan aplikasi di perangkat pengguna yang sudah terpasang tidak bisa dilakukan tanpa uninstall terlebih dahulu, dan SHA-1 Google OAuth harus didaftarkan ulang.

---

## 2. GitHub Repository Secrets & Build Variables

### Secrets Wajib (Penandatanganan Rilis)

Atur keempat secret berikut pada **Settings -> Secrets and variables -> Actions -> Repository secrets** di `Fakeriz/arshif`:

| Nama Secret | Keterangan |
| :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | Isi berkas `/home/ubuntu/.secrets/arshif/arshif-release.keystore` yang di-encode base64 (`base64 -w 0`). |
| `ANDROID_KEYSTORE_PASSWORD` | Kata sandi keystore produksi. |
| `ANDROID_KEY_ALIAS` | Alias kunci di dalam keystore (contoh: `arshif-release`). |
| `ANDROID_KEY_PASSWORD` | Kata sandi kunci privat untuk alias tersebut. |

Saat mengisi ulang via CLI (`gh`), selalu kirim lewat `stdin` agar rahasia tidak tercatat di riwayat shell atau argumen proses:

```bash
base64 -w 0 /home/ubuntu/.secrets/arshif/arshif-release.keystore | gh secret set ANDROID_KEYSTORE_BASE64 --repo Fakeriz/arshif
```

Workflow CI selalu mendekode keystore ke `$RUNNER_TEMP/arshif-release.keystore` (`chmod 600`), meneruskan kredensial ke Gradle **hanya lewat environment variable** (`ARSHIF_UPLOAD_*` + `ARSHIF_REQUIRE_RELEASE_SIGNING=true`), dan menghapus keystore tersebut di langkah cleanup `if: always()`.

### Variabel Publik Opsional (Build Client)

Konfigurasi klien bawaan didefinisikan di [src/config/public.ts](../src/config/public.ts). Nilai berikut dapat ditimpa lewat **Actions Variables (`vars.*`)** atau **Secrets (`secrets.*`)** jika diperlukan pada saat prebuild dan bundling:

- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_KEY`
- `EXPO_PUBLIC_RC_ANDROID_KEY`
- `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`
- `EXPO_PUBLIC_WEB_CHECKOUT_ANDROID_REGIONS`
- `EXPO_PUBLIC_APP_ORIGIN`

---

## 3. Langkah Bump Versi & Tagging Rilis

Setiap rilis Android membutuhkan kenaikan versi yang konsisten antara `package.json`, `app.json`, dan tag Git:

1. **Samakan versi semver `X.Y.Z`** pada:
   - `version` di `package.json`
   - `expo.version` di `app.json`
2. **Naikkan `expo.android.versionCode`** di `app.json` (harus bilangan bulat `>= 1` dan selalu lebih besar dari rilis sebelumnya, misalnya `1` -> `2`).
3. **Jalankan preflight lokal** sebelum commit/tag:
   ```bash
   npm run release:android:preflight -- --tag vX.Y.Z
   ```
   Skrip [android-release-preflight.mjs](../scripts/android-release-preflight.mjs) memeriksa kesesuaian versi, `package === "app.arshif"`, `versionCode >= 1`, plugin Expo (`withNoDataExtraction`, `withAndroidReleaseSigning`), aset Android wajib, modul native lokal (`modules/doc-scanner`, `modules/smart-log`), kecocokan tag, serta kebersihan `git ls-files` dari file sensitif.
4. **Commit, push ke `main`, lalu buat dan push tag rilis:**
   ```bash
   git add package.json app.json
   git commit -m "chore(release): bump android to vX.Y.Z (versionCode N)"
   git push origin main
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```
5. **Atau picu manual via `workflow_dispatch`:**
   Buka tab **Actions -> Release Android -> Run workflow** (atau jalankan `gh workflow run release-android.yml`) dengan opsi `tag_name` (kosong = `v<expo.version>`), `draft`, `prerelease`, dan `build_aab`.

Workflow akan membangun APK (`Arshif-vX.Y.Z-android.apk`) dan AAB (`Arshif-vX.Y.Z-android.aab`, jika `build_aab=true`), memverifikasi tanda tangan lewat `apksigner` (menolak sertifikat debug `CN=Android Debug`), `aapt2 dump badging`, dan `jarsigner -verify`, menghasilkan `SHA256SUMS.txt`, `release-manifest.json`, serta `release-notes.md`, lalu menerbitkan atau memperbarui GitHub Release secara idempoten.

---

## 4. Ekstraksi Sidik Jari SHA-1 & SHA-256 untuk Google OAuth

Fitur cadangan Google Drive ([src/features/backup/drive.tsx](../src/features/backup/drive.tsx)) memakai `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` yang terikat pada package `app.arshif` dan sidik jari sertifikat penandatangan di Google Cloud Console.

### Dari keystore lokal (aman tanpa kata sandi di argumen CLI)

Jalankan di subshell dengan membaca kata sandi dari environment (jangan pernah menempelkan nilai kata sandi langsung di perintah):

```bash
(
  set -a
  source /home/ubuntu/.secrets/arshif/keystore.env
  set +a
  keytool -list -v \
    -keystore /home/ubuntu/.secrets/arshif/arshif-release.keystore \
    -alias "$ANDROID_KEY_ALIAS" \
    -storepass:env ANDROID_KEYSTORE_PASSWORD \
    | grep -E 'Owner:|Valid from:|SHA1:|SHA256:'
)
```

### Dari APK rilis hasil build

```bash
"$ANDROID_HOME/build-tools/<versi>/apksigner" verify --verbose --print-certs Arshif-vX.Y.Z-android.apk
```

Daftarkan nilai **SHA-1** ke Google Cloud Console -> **APIs & Services -> Credentials -> OAuth 2.0 Client IDs (Android)** dengan Package name `app.arshif`, lalu simpan Client ID tersebut ke variabel/secret `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`. Sidik jari **SHA-256** juga dicatat otomatis di `release-manifest.json` (`certSha256`) dan catatan rilis GitHub.

---

## 5. Instalasi Sideload di Android

1. Unduh `Arshif-vX.Y.Z-android.apk` dan `SHA256SUMS.txt` dari halaman **GitHub Releases**.
2. *(Disarankan)* Verifikasi checksum dan sertifikat APK:
   ```bash
   sha256sum -c SHA256SUMS.txt --ignore-missing
   ```
   Cocokkan sidik jari SHA-256 sertifikat pada catatan rilis (atau `release-manifest.json`) bila diperlukan.
3. Buka berkas `.apk` di perangkat Android. Saat diminta, aktifkan izin **Pasang aplikasi dari sumber ini** (*Install unknown apps*) untuk peramban atau pengelola berkas yang digunakan.
4. Pembaruan ke versi lebih baru dapat dipasang langsung menimpa aplikasi lama tanpa kehilangan data lokal selama paket tetap ditandatangani dengan keystore rilis yang sama.
5. **Catatan fitur khusus Android:**
   - **Smart Log:** Membutuhkan izin opsional **Akses Notifikasi** (*Notification Access*) di Pengaturan Android jika pengguna mengaktifkan penangkapan notifikasi transaksi bank/e-wallet otomatis.
   - **ML Kit Document Scanner:** Memakai layanan pemindai dokumen Google Play Services ML Kit pada perangkat yang mendukung Google Play Services.
