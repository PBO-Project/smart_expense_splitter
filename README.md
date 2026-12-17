# KasKelompok — Smart Expense Splitter & Kas Manager

Aplikasi web ASP.NET Core MVC (.NET 10) untuk mengelola kas kelompok: patungan bagi rata / skala prioritas,
centang lunas, penyederhanaan utang talangan, generator teks WhatsApp, laporan TXT/CSV, dan backup JSON.
Data disimpan di **MySQL (XAMPP)**.

## Cara menjalankan

1. Buka **XAMPP Control Panel**, lalu klik **Start** pada **MySQL** (Apache tidak perlu).
2. Buka `KasKelompokWeb.slnx` di Visual Studio 2022/2026.
3. Tekan **F5** (atau `dotnet run` di folder `KasKelompokWeb`).
   - Saat build pertama, Visual Studio otomatis mengunduh paket NuGet `MySqlConnector`.
   - Saat pertama jalan, aplikasi otomatis membuat database `kas_kelompok`, 5 tabel, dan data contoh.
4. Masuk Mode Bendahara dengan PIN **1234**.

Kalau MySQL kamu pakai password, ubah di `KasKelompokWeb/appsettings.json`:

```json
"ConnectionStrings": {
  "KasDb": "Server=localhost;Port=3306;Database=kas_kelompok;User ID=root;Password=;"
}
```

Mau pakai penyimpanan file JSON lama (tanpa MySQL)? Ganti `"Storage": "MySql"` menjadi `"Storage": "Json"`.

## Struktur

| Bagian | File | Isi |
|---|---|---|
| Model (PBO) | `Models/KasModels.cs` | `Siswa` → `Bendahara` (inheritance), `TransaksiDasar` → `Pengeluaran`, `StatusBayar`, `DebtTransfer`, `MemberBalance`, `AuditLogEntry` |
| DTO | `Models/KasViewModels.cs` | Data siap tampil untuk UI + format request |
| Logika | `Services/KasCalculatorService.cs` | Hitung porsi patungan, progress, ringkasan kas, total per kategori, penyederhanaan utang (Greedy Min-Cash-Flow) |
| Penyimpanan | `Services/BaseStorageService.cs` | Abstract class; diturunkan ke `JsonStorageService` dan `MySqlStorageService` |
| Database | `Services/MySqlStorageService.cs`, `Database/kas_kelompok.sql` | Simpan/baca MySQL dalam 1 transaksi |
| Laporan | `WhatsAppService.cs`, `CsvExportService.cs`, `LaporanTeksService.cs` | Teks WA per tagihan & rekap, CSV, laporan teks |
| API | `Controllers/KasController.cs` | `/api/kas/...` (aksi bendahara wajib header `X-Bendahara-Pin`) |
| Tampilan | `Views/Shared/_Layout.cshtml`, `_Sidebar.cshtml`, `Views/Home/Index.cshtml`, `wwwroot/js/kas-app.js` | UI (port dari desain Google AI Studio) |
| CSS | `Styles/app.tailwind.css` → `wwwroot/css/app.css` | Tailwind v4 (sudah di-build) |

### Tabel database

- `pengaturan_kas` — nama kelompok, saldo awal kas, PIN bendahara (1 baris)
- `siswa` — anggota (peran `Bendahara` dimuat sebagai objek `Bendahara`)
- `pengeluaran` — tagihan; `paid_by_siswa_id` NULL = dibayar dari kas
- `status_bayar` — porsi & status lunas tiap anggota per tagihan
- `audit_log` — riwayat aktivitas

### Endpoint API

| Method | URL | Akses |
|---|---|---|
| GET | `/api/kas/dashboard` | semua |
| GET | `/api/kas/ringkasan` | semua (endpoint lama) |
| POST | `/api/kas/preview` | semua (hitung porsi di modal) |
| POST | `/api/kas/verifikasi-pin` | semua |
| GET | `/api/kas/tagihan/{id}/wa`, `/api/kas/wa/rekap` | semua |
| GET | `/api/kas/laporan/teks`, `/api/kas/laporan/csv`, `/api/kas/backup` | semua (PIN tidak ikut di backup kalau bukan bendahara) |
| POST / PUT / DELETE | `/api/kas/tagihan`, `/api/kas/tagihan/{id}` | bendahara |
| POST | `/api/kas/tagihan/{id}/lunas/{siswaId}` | bendahara |
| POST / DELETE | `/api/kas/siswa`, `/api/kas/siswa/{id}` | bendahara |
| PUT | `/api/kas/pengaturan` | bendahara |
| POST | `/api/kas/restore`, `/api/kas/reset` | bendahara |

## Mengubah tampilan (opsional)

CSS sudah jadi di `wwwroot/css/app.css`, jadi **tidak perlu Node.js untuk menjalankan aplikasi**.
Kalau menambah/mengubah class Tailwind di `Views/` atau `wwwroot/js/`, build ulang CSS:

```bash
cd KasKelompokWeb
npm install
npm run build:css
```
