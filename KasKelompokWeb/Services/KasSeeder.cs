using System;
using System.Collections.Generic;
using System.Linq;
using KasKelompok.Models;

namespace KasKelompok.Services
{
    /// <summary>
    /// Data contoh awal (sama dengan versi Google AI Studio).
    /// Dipakai saat database masih kosong dan saat tombol "Reset Data Contoh" ditekan.
    /// </summary>
    public static class KasSeeder
    {
        public static KasDatabase BuatDataContoh(KasCalculatorService calc, string pinBendahara = "1234")
        {
            var siswa = new List<Siswa>
            {
                new Bendahara("S01", "Raka Pratama", "2310511001", pinBendahara),
                new Siswa("S02", "Nadia Kusuma", "2310511014") { Peran = "Backend C#" },
                new Siswa("S03", "Dimas Wijaya", "2310511022") { Peran = "Frontend & UI" },
                new Siswa("S04", "Salsa Aurelia", "2310511035"),
                new Siswa("S05", "Bagas Saputra", "2310511048"),
                new Siswa("S06", "Tari Maharani", "2310511053"),
            };

            // TGH-001: Hosting, bagi rata 6 orang, 4 orang pertama sudah lunas
            var t1 = BuatTagihan(calc, "TGH-001", "Beli Hosting & Domain Proyek", "Hosting & Tools",
                new DateTime(2026, 11, 18), 300000, 0, SplitMode.Equal, "kas",
                "Paket cloud 1 tahun + domain .my.id",
                siswa.Select((s, i) => (s.Id, 1m, i < 4, i < 4 ? Utc(2026, 11, 18, 10, 15) : (DateTime?)null)).ToList());

            // TGH-002: Print & jilid, skala prioritas
            var t2 = BuatTagihan(calc, "TGH-002", "Print & Jilid Laporan Bab 1-4", "Print & Jilid",
                new DateTime(2026, 11, 20), 180000, 0, SplitMode.Weighted, "kas",
                "Skala prioritas: tim inti 1.5x, kontributor 1x, cadangan 0.5x",
                new()
                {
                    ("S01", 1.5m, true, Utc(2026, 11, 20, 9, 0)),
                    ("S02", 1.5m, true, Utc(2026, 11, 20, 9, 10)),
                    ("S03", 1m, false, null),
                    ("S04", 1m, false, null),
                    ("S05", 0.5m, true, Utc(2026, 11, 21, 14, 0)),
                    ("S06", 0.5m, false, null),
                });

            // TGH-003: Konsumsi, ditalangin Nadia
            var t3 = BuatTagihan(calc, "TGH-003", "Konsumsi Kerja Kelompok Malam", "Konsumsi",
                new DateTime(2026, 11, 22), 120000, 0, SplitMode.Equal, "S02",
                "Ditalangin dulu oleh Nadia Kusuma",
                new()
                {
                    ("S01", 1m, false, null),
                    ("S02", 1m, true, Utc(2026, 11, 22, 15, 30)),
                    ("S03", 1m, false, null),
                    ("S04", 1m, false, null),
                });

            // TGH-004: Sewa proyektor + PPN 11%, ditalangin Dimas
            var t4 = BuatTagihan(calc, "TGH-004", "Sewa Proyektor & Kabel HDMI", "Sewa Alat",
                new DateTime(2026, 11, 24), 80000, 11, SplitMode.Equal, "S03",
                "Ditalangin Dimas + PPN sewa 11%",
                new()
                {
                    ("S01", 1m, false, null),
                    ("S02", 1m, false, null),
                    ("S03", 1m, true, Utc(2026, 11, 24, 11, 20)),
                    ("S05", 1m, false, null),
                });

            return new KasDatabase
            {
                NamaKelompok = "Proyek ASP.NET — Kelas TI-3A",
                SaldoAwalKas = 350000,
                PinBendahara = pinBendahara,
                SiswaList = siswa,
                PengeluaranList = new List<Pengeluaran> { t1, t2, t3, t4 },
                AuditLogs = new List<AuditLogEntry>
                {
                    Log("LOG-004", Utc(2026, 11, 24, 11, 20), "Tambah Tagihan",
                        "Membuat tagihan Sewa Proyektor & Kabel HDMI (Rp 88.800, talangan Dimas Wijaya)."),
                    Log("LOG-003", Utc(2026, 11, 22, 15, 30), "Tambah Tagihan",
                        "Membuat tagihan Konsumsi Kerja Kelompok Malam (Rp 120.000, talangan Nadia Kusuma)."),
                    Log("LOG-002", Utc(2026, 11, 20, 9, 10), "Centang Lunas",
                        "Menandai Nadia Kusuma LUNAS pada Print & Jilid Laporan Bab 1-4 (Rp 45.000)."),
                    Log("LOG-001", Utc(2026, 11, 18, 10, 15), "Tambah Tagihan",
                        "Membuat tagihan Beli Hosting & Domain Proyek sebesar Rp 300.000."),
                }
            };
        }

        private static Pengeluaran BuatTagihan(
            KasCalculatorService calc, string id, string nama, string kategori, DateTime tanggal,
            decimal subtotal, decimal pajak, SplitMode mode, string paidBy, string catatan,
            List<(string SiswaId, decimal Bobot, bool Lunas, DateTime? PaidAt)> peserta)
        {
            var (total, shares) = calc.HitungPorsiPatungan(
                subtotal, pajak, peserta.Select(p => (p.SiswaId, p.Bobot)).ToList(), mode);

            for (int i = 0; i < shares.Count; i++)
            {
                shares[i].IsLunas = peserta[i].Lunas;
                shares[i].PaidAt = peserta[i].PaidAt;
            }

            return new Pengeluaran
            {
                IdTagihan = id,
                NamaPengeluaran = nama,
                Kategori = kategori,
                Tanggal = tanggal,
                Subtotal = subtotal,
                PajakPersen = pajak,
                TotalBiaya = total,
                ModePatungan = mode,
                PaidById = paidBy,
                Catatan = catatan,
                StatusBayar = shares
            };
        }

        private static AuditLogEntry Log(string id, DateTime waktu, string action, string detail) => new()
        {
            Id = id,
            Timestamp = waktu,
            Actor = "Raka Pratama (Bendahara)",
            Role = "bendahara",
            Action = action,
            Detail = detail
        };

        // Waktu contoh ditulis dalam UTC lalu diubah ke jam lokal server
        private static DateTime Utc(int y, int m, int d, int h, int min)
            => DateTime.SpecifyKind(new DateTime(y, m, d, h, min, 0), DateTimeKind.Utc).ToLocalTime();
    }
}
