using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using KasKelompok.Models;
using KasKelompok.Services;

namespace KasKelompok.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    public class KasController : ControllerBase
    {
        // Load -> ubah -> Save harus berurutan supaya 2 request bersamaan tidak saling menimpa
        private static readonly object _kunci = new();

        private readonly BaseStorageService<KasDatabase> _storage;
        private readonly KasCalculatorService _calc;
        private readonly IWhatsAppService _wa;
        private readonly IExporter<Pengeluaran> _csv;
        private readonly LaporanTeksService _laporan;

        public KasController(
            BaseStorageService<KasDatabase> storage,
            KasCalculatorService calc,
            IWhatsAppService wa,
            IExporter<Pengeluaran> csv,
            LaporanTeksService laporan)
        {
            _storage = storage;
            _calc = calc;
            _wa = wa;
            _csv = csv;
            _laporan = laporan;
        }

        // Cek Role Bendahara lewat header X-Bendahara-Pin (default: 1234)
        private bool IsBendahara(KasDatabase db)
        {
            string? pin = Request.Headers["X-Bendahara-Pin"].FirstOrDefault();
            return !string.IsNullOrWhiteSpace(pin) && pin == db.PinBendahara;
        }

        private ObjectResult Ditolak(string pesan = "Akses ditolak. Fitur ini hanya untuk Bendahara.")
            => StatusCode(403, pesan);

        private static List<Pengeluaran> FilterKategori(KasDatabase db, string? kategori)
            => string.IsNullOrWhiteSpace(kategori) || kategori == "Semua"
                ? db.PengeluaranList
                : db.PengeluaranList.Where(p => p.Kategori.Equals(kategori, StringComparison.OrdinalIgnoreCase)).ToList();

        private TagihanView KeView(Pengeluaran p) => new(
            p.IdTagihan, p.NamaPengeluaran, p.Kategori, p.Tanggal.ToString("yyyy-MM-dd"),
            p.Subtotal, p.PajakPersen, p.TotalBiaya, p.ModePatungan, p.PaidById, p.Catatan,
            p.StatusBayar, _calc.HitungProgressLengkap(p));

        private static string NomorTagihanBaru(KasDatabase db)
        {
            int max = db.PengeluaranList
                .Select(p => int.TryParse(new string(p.IdTagihan.Where(char.IsDigit).ToArray()), out var n) ? n : 0)
                .DefaultIfEmpty(0).Max();
            return $"TGH-{max + 1:000}";
        }

        private static string NomorSiswaBaru(KasDatabase db)
        {
            int max = db.SiswaList
                .Select(s => int.TryParse(new string(s.Id.Where(char.IsDigit).ToArray()), out var n) ? n : 0)
                .DefaultIfEmpty(0).Max();
            return $"S{max + 1:00}";
        }

        private static void CatatLog(KasDatabase db, string action, string detail)
        {
            db.AuditLogs.Insert(0, new AuditLogEntry { Action = action, Detail = detail });
        }

        // =====================================================================
        // READ-ONLY: bisa diakses Anggota maupun Bendahara
        // =====================================================================

        // Endpoint lama (dipertahankan)
        [HttpGet("ringkasan")]
        public IActionResult GetRingkasan([FromQuery] string? kategori)
        {
            var db = _storage.Load();
            var filtered = FilterKategori(db, kategori);
            var ringkasan = _calc.HitungRingkasanKas(db);

            return Ok(new
            {
                db.NamaKelompok,
                ringkasan.SisaSaldoKas,
                Tagihan = filtered,
                PenyederhanaanUtang = _calc.SederhanakanUtang(db.PengeluaranList, db.SiswaList),
                db.AuditLogs
            });
        }

        // Semua data yang dibutuhkan halaman, sudah dihitung di C#
        [HttpGet("dashboard")]
        public IActionResult GetDashboard()
        {
            var db = _storage.Load();
            return Ok(new KasDashboardView(
                db.NamaKelompok,
                db.SaldoAwalKas,
                KategoriPengeluaran.Semua,
                db.SiswaList,
                db.PengeluaranList.Select(KeView).ToList(),
                _calc.HitungRingkasanKas(db),
                _calc.HitungTotalPerKategori(db.PengeluaranList),
                _calc.AnalisisUtang(db.PengeluaranList, db.SiswaList),
                _calc.HitungRingkasanAnggota(db),
                db.AuditLogs));
        }

        // Pratinjau porsi di modal "Buat Tagihan" (dihitung ulang setiap input berubah)
        [HttpPost("preview")]
        public IActionResult Preview([FromBody] PreviewRequest req)
        {
            try
            {
                var peserta = req.Peserta.Select(p => (p.SiswaId, p.Bobot)).ToList();
                var (total, shares) = _calc.HitungPorsiPatungan(req.Subtotal, req.PajakPersen, peserta, req.ModePatungan);
                return Ok(new { totalBiaya = total, statusBayar = shares });
            }
            catch (Exception ex)
            {
                return BadRequest(ex.Message);
            }
        }

        [HttpPost("verifikasi-pin")]
        public IActionResult VerifikasiPin([FromBody] VerifyPinRequest req)
        {
            var db = _storage.Load();
            var bendahara = db.SiswaList.OfType<Bendahara>().FirstOrDefault();
            bool valid = bendahara != null
                ? bendahara.ValidasiPin(req.Pin?.Trim() ?? "")
                : req.Pin?.Trim() == db.PinBendahara;

            return valid ? Ok(new { role = "bendahara" }) : StatusCode(401, "PIN salah. Periksa kembali PIN Bendahara Anda.");
        }

        // Generator Teks WA per tagihan
        [HttpGet("tagihan/{idTagihan}/wa")]
        public IActionResult GetTeksWa(string idTagihan)
        {
            var db = _storage.Load();
            var tagihan = db.PengeluaranList.FirstOrDefault(x => x.IdTagihan == idTagihan);
            if (tagihan == null) return NotFound();

            return Content(_wa.GenerateBroadcastWa(tagihan, db.SiswaList), "text/plain", Encoding.UTF8);
        }

        // Generator Teks WA rekap seluruh kas
        [HttpGet("wa/rekap")]
        public IActionResult GetRekapWa()
        {
            var db = _storage.Load();
            var ringkasan = _calc.HitungRingkasanKas(db);
            var transfers = _calc.SederhanakanUtang(db.PengeluaranList, db.SiswaList);
            return Content(_wa.GenerateRekapWa(db, ringkasan, transfers), "text/plain", Encoding.UTF8);
        }

        // Laporan teks bersih (pratinjau + unduh .txt)
        [HttpGet("laporan/teks")]
        public IActionResult GetLaporanTeks([FromQuery] string? kategori, [FromQuery] bool unduh = false)
        {
            var db = _storage.Load();
            string teks = _laporan.GenerateLaporan(db, FilterKategori(db, kategori));
            return unduh
                ? File(Encoding.UTF8.GetBytes(teks), "text/plain; charset=utf-8", "laporan_sisa_saldo_kas.txt")
                : Content(teks, "text/plain", Encoding.UTF8);
        }

        // Ekspor CSV Laporan Kas
        [HttpGet("laporan/csv")]
        public IActionResult ExportCsv([FromQuery] string? kategori)
        {
            var db = _storage.Load();
            string csv = _csv.GenerateCsv(FilterKategori(db, kategori), db.SiswaList);
            var bytes = Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(csv)).ToArray();
            return File(bytes, "text/csv", "patungan_kelas_laporan.csv");
        }

        // =====================================================================
        // ADMIN ONLY (Bendahara): wajib kirim header X-Bendahara-Pin
        // =====================================================================

        // Buat tagihan patungan baru
        [HttpPost("tagihan")]
        public IActionResult BuatTagihan([FromBody] CreateTagihanRequest req)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db))
                    return Ditolak("Akses ditolak. Hanya Bendahara yang dapat membuat tagihan.");

                try
                {
                    var (totalBiaya, shares) = HitungDanValidasi(db, req);

                    var tagihanBaru = new Pengeluaran
                    {
                        IdTagihan = NomorTagihanBaru(db),
                        NamaPengeluaran = req.NamaPengeluaran,
                        Kategori = req.Kategori,
                        Tanggal = req.Tanggal?.Date ?? DateTime.Today,
                        Subtotal = req.Subtotal,
                        PajakPersen = req.PajakPersen,
                        TotalBiaya = totalBiaya,
                        ModePatungan = req.ModePatungan,
                        PaidById = string.IsNullOrWhiteSpace(req.PaidById) ? "kas" : req.PaidById,
                        Catatan = req.Catatan?.Trim(),
                        StatusBayar = shares
                    };

                    db.PengeluaranList.Insert(0, tagihanBaru);
                    CatatLog(db, "Tambah Tagihan",
                        $"Membuat tagihan {tagihanBaru.NamaPengeluaran} ({tagihanBaru.IdTagihan}) sebesar {FormatKas.Rupiah(totalBiaya)} untuk {shares.Count} anggota.");
                    _storage.Save(db);

                    return Ok(KeView(tagihanBaru));
                }
                catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
                {
                    return BadRequest(ex.Message);
                }
            }
        }

        // Edit tagihan (status lunas anggota yang tetap ikut, tidak hilang)
        [HttpPut("tagihan/{idTagihan}")]
        public IActionResult EditTagihan(string idTagihan, [FromBody] CreateTagihanRequest req)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db)) return Ditolak();

                var tagihan = db.PengeluaranList.FirstOrDefault(x => x.IdTagihan == idTagihan);
                if (tagihan == null) return NotFound("Tagihan tidak ditemukan.");

                try
                {
                    var (totalBiaya, shares) = HitungDanValidasi(db, req);
                    foreach (var s in shares)
                    {
                        var lama = tagihan.StatusBayar.FirstOrDefault(x => x.SiswaId == s.SiswaId);
                        if (lama == null) continue;
                        s.IsLunas = lama.IsLunas;
                        s.PaidAt = lama.PaidAt;
                    }

                    tagihan.NamaPengeluaran = req.NamaPengeluaran;
                    tagihan.Kategori = req.Kategori;
                    tagihan.Tanggal = req.Tanggal?.Date ?? tagihan.Tanggal;
                    tagihan.Subtotal = req.Subtotal;
                    tagihan.PajakPersen = req.PajakPersen;
                    tagihan.TotalBiaya = totalBiaya;
                    tagihan.ModePatungan = req.ModePatungan;
                    tagihan.PaidById = string.IsNullOrWhiteSpace(req.PaidById) ? "kas" : req.PaidById;
                    tagihan.Catatan = req.Catatan?.Trim();
                    tagihan.StatusBayar = shares;

                    CatatLog(db, "Edit Tagihan",
                        $"Memperbarui tagihan {tagihan.NamaPengeluaran} ({idTagihan}) menjadi {FormatKas.Rupiah(totalBiaya)}.");
                    _storage.Save(db);

                    return Ok(KeView(tagihan));
                }
                catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
                {
                    return BadRequest(ex.Message);
                }
            }
        }

        [HttpDelete("tagihan/{idTagihan}")]
        public IActionResult HapusTagihan(string idTagihan)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db)) return Ditolak();

                var tagihan = db.PengeluaranList.FirstOrDefault(x => x.IdTagihan == idTagihan);
                if (tagihan == null) return NotFound("Tagihan tidak ditemukan.");

                db.PengeluaranList.Remove(tagihan);
                CatatLog(db, "Hapus Tagihan", $"Menghapus tagihan {tagihan.NamaPengeluaran} ({idTagihan}).");
                _storage.Save(db);
                return Ok();
            }
        }

        // Centang / Batal Lunas (Mark as Paid)
        [HttpPost("tagihan/{idTagihan}/lunas/{siswaId}")]
        public IActionResult ToggleLunas(string idTagihan, string siswaId)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db))
                    return Ditolak("Akses ditolak. Hanya Bendahara yang berhak mencentang lunas.");

                var tagihan = db.PengeluaranList.FirstOrDefault(x => x.IdTagihan == idTagihan);
                var status = tagihan?.StatusBayar.FirstOrDefault(s => s.SiswaId == siswaId);
                if (tagihan == null || status == null) return NotFound();

                status.IsLunas = !status.IsLunas;
                status.PaidAt = status.IsLunas ? DateTime.Now : null;

                string nama = db.SiswaList.FirstOrDefault(s => s.Id == siswaId)?.Nama ?? siswaId;
                CatatLog(db,
                    status.IsLunas ? "Centang Lunas" : "Batalkan Lunas",
                    $"{(status.IsLunas ? "Menandai LUNAS" : "Membatalkan status lunas")} {nama} pada {tagihan.NamaPengeluaran} ({FormatKas.Rupiah(status.Porsi)}).");
                _storage.Save(db);

                return Ok(KeView(tagihan));
            }
        }

        [HttpPost("siswa")]
        public IActionResult TambahSiswa([FromBody] TambahSiswaRequest req)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db)) return Ditolak();

                if (string.IsNullOrWhiteSpace(req.Nama) || string.IsNullOrWhiteSpace(req.Npm))
                    return BadRequest("Nama dan NPM/NIM wajib diisi.");
                if (db.SiswaList.Any(s => s.Npm == req.Npm.Trim()))
                    return BadRequest("NPM/NIM sudah terdaftar.");

                var siswa = new Siswa(NomorSiswaBaru(db), req.Nama, req.Npm, req.NomorHp?.Trim() ?? "")
                {
                    Peran = string.IsNullOrWhiteSpace(req.Peran) ? "Anggota" : req.Peran.Trim()
                };
                db.SiswaList.Add(siswa);
                CatatLog(db, "Tambah Anggota", $"Menambahkan {siswa.Nama} ({siswa.Npm}).");
                _storage.Save(db);

                return Ok(siswa);
            }
        }

        [HttpDelete("siswa/{id}")]
        public IActionResult HapusSiswa(string id)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db)) return Ditolak();

                var siswa = db.SiswaList.FirstOrDefault(s => s.Id == id);
                if (siswa == null) return NotFound("Anggota tidak ditemukan.");
                if (db.SiswaList.Count <= 1) return BadRequest("Minimal harus ada 1 anggota.");

                // Data keuangan tidak boleh hilang: anggota yang masih tercatat di tagihan tidak bisa dihapus
                var terkait = db.PengeluaranList
                    .Where(p => p.PaidById == id || p.StatusBayar.Any(s => s.SiswaId == id))
                    .Select(p => p.IdTagihan)
                    .ToList();
                if (terkait.Count > 0)
                    return BadRequest($"{siswa.Nama} masih tercatat di tagihan {string.Join(", ", terkait)}. Keluarkan dulu dari tagihan tersebut.");

                db.SiswaList.Remove(siswa);
                CatatLog(db, "Hapus Anggota", $"Menghapus {siswa.Nama} dari daftar anggota kelompok.");
                _storage.Save(db);
                return Ok();
            }
        }

        [HttpPut("pengaturan")]
        public IActionResult UbahPengaturan([FromBody] PengaturanRequest req)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db)) return Ditolak();

                if (req.SaldoAwalKas < 0) return BadRequest("Saldo awal kas tidak boleh negatif.");
                string pin = string.IsNullOrWhiteSpace(req.PinBendahara) ? "1234" : req.PinBendahara.Trim();
                if (pin.Length < 4) return BadRequest("PIN minimal 4 digit.");

                db.NamaKelompok = string.IsNullOrWhiteSpace(req.NamaKelompok) ? "Kas Kelompok" : req.NamaKelompok.Trim();
                db.SaldoAwalKas = req.SaldoAwalKas;
                db.PinBendahara = pin;
                foreach (var b in db.SiswaList.OfType<Bendahara>()) b.PinAkses = pin;

                CatatLog(db, "Ubah Pengaturan Kas",
                    $"Memperbarui kelompok \"{db.NamaKelompok}\" dan saldo awal {FormatKas.Rupiah(db.SaldoAwalKas)}.");
                _storage.Save(db);
                return Ok();
            }
        }

        // Backup seluruh data ke patungan_kelas.json (PIN hanya ikut kalau yang mengunduh Bendahara)
        [HttpGet("backup")]
        public IActionResult Backup()
        {
            var db = _storage.Load();
            if (!IsBendahara(db)) db.PinBendahara = string.Empty;

            var opsi = new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true };
            opsi.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
            return File(JsonSerializer.SerializeToUtf8Bytes(db, opsi), "application/json", "patungan_kelas.json");
        }

        // Restore dari file backup JSON (format sama dengan versi AI Studio)
        [HttpPost("restore")]
        public IActionResult Restore([FromBody] KasDatabase? data)
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db)) return Ditolak();

                if (data?.SiswaList == null || data.PengeluaranList == null || data.SiswaList.Count == 0)
                    return BadRequest("Format file JSON tidak valid untuk KasKelompok.");

                var idSiswa = data.SiswaList.Select(s => s.Id).ToHashSet();
                bool rusak = data.PengeluaranList.Any(p =>
                    (p.PaidById != "kas" && !idSiswa.Contains(p.PaidById)) ||
                    p.StatusBayar.Any(s => !idSiswa.Contains(s.SiswaId)));
                if (rusak) return BadRequest("Data JSON tidak konsisten: ada tagihan yang merujuk anggota yang tidak ada.");

                if (string.IsNullOrWhiteSpace(data.PinBendahara) || data.PinBendahara.Length < 4)
                    data.PinBendahara = db.PinBendahara;
                data.AuditLogs ??= new();
                data.AuditLogs.Insert(0, new AuditLogEntry
                {
                    Action = "Restore Data",
                    Detail = "Data patungan_kelas.json berhasil dipulihkan."
                });

                _storage.Save(data);
                return Ok();
            }
        }

        // Kembalikan ke data contoh
        [HttpPost("reset")]
        public IActionResult ResetDataContoh()
        {
            lock (_kunci)
            {
                var db = _storage.Load();
                if (!IsBendahara(db)) return Ditolak();

                _storage.Save(KasSeeder.BuatDataContoh(_calc, db.PinBendahara));
                return Ok();
            }
        }

        // Validasi bersama untuk buat & edit tagihan
        private (decimal TotalBiaya, List<StatusBayar> Shares) HitungDanValidasi(KasDatabase db, CreateTagihanRequest req)
        {
            if (string.IsNullOrWhiteSpace(req.NamaPengeluaran))
                throw new ArgumentException("Nama pengeluaran wajib diisi.");
            if (!KategoriPengeluaran.Semua.Contains(req.Kategori))
                throw new ArgumentException("Kategori pengeluaran tidak dikenal.");
            if (req.Peserta == null || req.Peserta.Count == 0)
                throw new ArgumentException("Pilih minimal 1 anggota untuk menghindari pembagian nol.");

            var idSiswa = db.SiswaList.Select(s => s.Id).ToHashSet();
            if (req.Peserta.Any(p => !idSiswa.Contains(p.SiswaId)))
                throw new ArgumentException("Ada anggota yang tidak ditemukan.");
            if (!string.IsNullOrWhiteSpace(req.PaidById) && req.PaidById != "kas" && !idSiswa.Contains(req.PaidById))
                throw new ArgumentException("Penalang (sumber dana) tidak ditemukan.");

            var peserta = req.Peserta
                .GroupBy(p => p.SiswaId).Select(g => g.First())
                .Select(p => (p.SiswaId, p.Bobot)).ToList();
            return _calc.HitungPorsiPatungan(req.Subtotal, req.PajakPersen, peserta, req.ModePatungan);
        }
    }
}
