using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using KasKelompok.Models;

namespace KasKelompok.Services
{
    /// <summary>
    /// Generator "Laporan Teks Bersih" (pratinjau di menu Laporan + unduhan .TXT)
    /// Konsep PBO: Dependency Injection (memakai KasCalculatorService), Collection, Dictionary
    /// </summary>
    public class LaporanTeksService
    {
        private const string Hr = "============================================================";
        private const string SubHr = "------------------------------------------------------------";

        private readonly KasCalculatorService _calc;

        public LaporanTeksService(KasCalculatorService calc)
        {
            _calc = calc;
        }

        public string GenerateLaporan(KasDatabase db, IEnumerable<Pengeluaran> tagihanDiekspor)
        {
            var ringkasan = _calc.HitungRingkasanKas(db);
            var utang = _calc.AnalisisUtang(db.PengeluaranList, db.SiswaList);
            var siswaMap = db.SiswaList.ToDictionary(s => s.Id, s => s);
            var daftar = tagihanDiekspor.ToList();

            var sb = new StringBuilder();
            sb.AppendLine(Hr);
            sb.AppendLine("LAPORAN SISA SALDO KAS & PENGELUARAN");
            sb.AppendLine($"Kelompok : {db.NamaKelompok}");
            sb.AppendLine($"Dicetak  : {FormatKas.WaktuCetak(DateTime.Now)}");
            sb.AppendLine(Hr);
            sb.AppendLine($"Saldo Awal Kas         : {FormatKas.Rupiah(db.SaldoAwalKas)}");
            sb.AppendLine($"Total Pengeluaran      : {FormatKas.Rupiah(ringkasan.TotalSeluruhPengeluaran)}");
            sb.AppendLine($"Total Dana Terkumpul   : {FormatKas.Rupiah(ringkasan.TotalTerkumpulSemua)}");
            sb.AppendLine($"Total Kekurangan/Utang : {FormatKas.Rupiah(ringkasan.TotalKekuranganSemua)}");
            sb.AppendLine($"SISA SALDO KAS AKHIR   : {FormatKas.Rupiah(ringkasan.SisaSaldoKas)}");
            sb.AppendLine(Hr);
            sb.AppendLine();
            sb.AppendLine($"RINCIAN PENGELUARAN ({daftar.Count} item):");
            sb.AppendLine(SubHr);

            for (int i = 0; i < daftar.Count; i++)
            {
                var b = daftar[i];
                var p = _calc.HitungProgressLengkap(b);
                string penanggung = b.PaidById == "kas"
                    ? "Kas Bendahara"
                    : siswaMap.GetValueOrDefault(b.PaidById)?.Nama ?? "-";

                sb.AppendLine($"{i + 1}. [{b.IdTagihan}] {b.NamaPengeluaran}");
                sb.AppendLine($"   Kategori : {b.Kategori} | Tanggal: {FormatKas.TanggalIndo(b.Tanggal)} | Penanggung/Talangan: {penanggung}");
                sb.AppendLine($"   Total    : {FormatKas.Rupiah(b.TotalBiaya)} (Pajak {FormatKas.Angka(b.PajakPersen)}%) | Terkumpul: {FormatKas.Rupiah(p.Terkumpul)} | Sisa: {FormatKas.Rupiah(p.Kekurangan)}");
                sb.AppendLine($"   Status   : {p.LunasCount}/{p.TotalCount} Anggota Lunas");

                foreach (var st in b.StatusBayar)
                {
                    var m = siswaMap.GetValueOrDefault(st.SiswaId);
                    string label = st.IsLunas ? "[LUNAS]" : "[BELUM]";
                    sb.AppendLine($"     - {label} {m?.Nama ?? st.SiswaId} ({m?.Npm ?? "-"}) : {FormatKas.Rupiah(st.Porsi)}");
                }
                sb.AppendLine(SubHr);
            }

            sb.AppendLine();
            sb.AppendLine("PENYEDERHANAAN UTANG TALANGAN ANTAR ANGGOTA:");
            if (utang.Transfers.Count == 0)
            {
                sb.AppendLine("- Semua talangan antar anggota sudah lunas / seimbang.");
            }
            else
            {
                for (int i = 0; i < utang.Transfers.Count; i++)
                {
                    var t = utang.Transfers[i];
                    sb.AppendLine($"{i + 1}. {t.FromNama} ({t.FromNpm}) -> {t.ToNama} ({t.ToNpm}) : {FormatKas.Rupiah(t.Amount)}");
                }
            }
            sb.Append(Hr);

            return sb.ToString();
        }
    }
}
