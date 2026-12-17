using KasKelompok.Models;

namespace KasKelompok.Services
{
    public class KasCalculatorService
    {
        // Hitung pembagian rata maupun skala prioritas (anti pembagian nol & anti minus)
        public (decimal TotalBiaya, List<StatusBayar> Shares) HitungPorsiPatungan(
            decimal subtotal,
            decimal pajakPersen,
            List<(string SiswaId, decimal Bobot)> peserta,
            SplitMode mode)
        {
            if (subtotal <= 0)
                throw new ArgumentException("Nominal pengeluaran harus lebih dari 0.");
            if (pajakPersen < 0)
                throw new ArgumentException("Pajak/biaya admin tidak boleh negatif.");
            if (peserta == null || peserta.Count == 0)
                throw new InvalidOperationException("Minimal 1 siswa harus dipilih.");

            decimal totalBiaya = Math.Round(subtotal * (1 + pajakPersen / 100m), 0);
            var bobotList = peserta
                .Select(p => mode == SplitMode.Equal ? 1m : Math.Max(0.1m, p.Bobot))
                .ToList();

            decimal totalBobot = bobotList.Sum();
            var shares = new List<StatusBayar>();
            decimal allocated = 0;

            for (int i = 0; i < peserta.Count; i++)
            {
                decimal porsi = Math.Floor(totalBiaya * bobotList[i] / totalBobot);
                allocated += porsi;
                shares.Add(new StatusBayar
                {
                    SiswaId = peserta[i].SiswaId,
                    Bobot = bobotList[i],
                    Porsi = porsi,
                    IsLunas = false
                });
            }

            // Bagikan sisa pembulatan Rp 1 per orang agar jumlah porsi == totalBiaya
            int sisa = (int)(totalBiaya - allocated);
            for (int i = 0; i < sisa; i++)
            {
                shares[i % shares.Count].Porsi += 1;
            }

            return (totalBiaya, shares);
        }

        // Hitung total dana terkumpul & sisa kekurangan per pengeluaran
        public (decimal Terkumpul, decimal Kekurangan) HitungProgress(Pengeluaran p)
        {
            decimal terkumpul = p.StatusBayar.Where(s => s.IsLunas).Sum(s => s.Porsi);
            decimal kekurangan = Math.Max(0, p.TotalBiaya - terkumpul);
            return (terkumpul, kekurangan);
        }

        // Progress lengkap satu tagihan (dipakai progress bar, badge "x/y Lunas", dll)
        public ProgressTagihan HitungProgressLengkap(Pengeluaran p)
        {
            var (terkumpul, kekurangan) = HitungProgress(p);
            int total = p.StatusBayar.Count;
            int lunas = p.StatusBayar.Count(s => s.IsLunas);
            int persen = p.TotalBiaya > 0
                ? (int)Math.Round(terkumpul / p.TotalBiaya * 100, MidpointRounding.AwayFromZero)
                : 100;
            return new ProgressTagihan(total, lunas, total - lunas, terkumpul, kekurangan, Math.Min(100, persen));
        }

        // Ringkasan kas: sisa saldo, total pengeluaran, dana terkumpul, tunggakan
        public RingkasanKas HitungRingkasanKas(KasDatabase db)
        {
            decimal totalTagihanKas = 0, totalTerkumpulKas = 0;
            decimal totalTalanganPribadi = 0, totalTerkumpulTalangan = 0;

            foreach (var bill in db.PengeluaranList)
            {
                var (terkumpul, _) = HitungProgress(bill);
                if (bill.PaidById == "kas")
                {
                    totalTagihanKas += bill.TotalBiaya;
                    totalTerkumpulKas += terkumpul;
                }
                else
                {
                    totalTalanganPribadi += bill.TotalBiaya;
                    totalTerkumpulTalangan += terkumpul;
                }
            }

            // Sisa Saldo Kas = Saldo Awal + iuran kas yang sudah masuk - total pengeluaran dari kas
            decimal sisaSaldo = db.SaldoAwalKas + totalTerkumpulKas - totalTagihanKas;
            decimal totalPengeluaran = totalTagihanKas + totalTalanganPribadi;
            decimal totalTerkumpul = totalTerkumpulKas + totalTerkumpulTalangan;
            decimal totalKekurangan = Math.Max(0, totalPengeluaran - totalTerkumpul);
            int persen = totalPengeluaran > 0
                ? (int)Math.Round(totalTerkumpul / totalPengeluaran * 100, MidpointRounding.AwayFromZero)
                : 100;

            return new RingkasanKas(sisaSaldo, totalPengeluaran, totalTerkumpul, totalKekurangan,
                totalTagihanKas, totalTerkumpulKas, totalTalanganPribadi, persen);
        }

        // Total pengeluaran per kategori (untuk bar chart di halaman Ringkasan)
        public List<KategoriTotal> HitungTotalPerKategori(List<Pengeluaran> pengeluaranList)
        {
            var totals = KategoriPengeluaran.Semua.ToDictionary(k => k, _ => 0m);
            foreach (var p in pengeluaranList)
            {
                totals[p.Kategori] = totals.GetValueOrDefault(p.Kategori) + p.TotalBiaya;
            }

            decimal maxVal = Math.Max(1, totals.Values.DefaultIfEmpty(0).Max());
            return totals
                .Where(kv => kv.Value > 0)
                .Select(kv => new KategoriTotal(kv.Key, kv.Value,
                    (int)Math.Round(kv.Value / maxVal * 100, MidpointRounding.AwayFromZero)))
                .ToList();
        }

        // Rekap porsi per anggota (dipakai panel "Cek Status Pembayaran Saya")
        public List<RingkasanAnggota> HitungRingkasanAnggota(KasDatabase db)
        {
            return db.SiswaList.Select(s =>
            {
                var porsiSaya = db.PengeluaranList
                    .SelectMany(p => p.StatusBayar)
                    .Where(sb => sb.SiswaId == s.Id)
                    .ToList();
                decimal total = porsiSaya.Sum(x => x.Porsi);
                decimal lunas = porsiSaya.Where(x => x.IsLunas).Sum(x => x.Porsi);
                return new RingkasanAnggota(s.Id, total, lunas, Math.Max(0, total - lunas));
            }).ToList();
        }

        // Algoritma Penyederhanaan Utang (Greedy Min-Cash-Flow) - versi lama tetap dipertahankan
        public List<DebtTransfer> SederhanakanUtang(List<Pengeluaran> pengeluaranList, List<Siswa> siswaList)
        {
            return AnalisisUtang(pengeluaranList, siswaList).Transfers;
        }

        // Analisis lengkap: neraca tiap anggota + transfer minimal (Greedy Min-Cash-Flow)
        public HasilAnalisisUtang AnalisisUtang(List<Pengeluaran> pengeluaranList, List<Siswa> siswaList)
        {
            var siswaMap = siswaList.ToDictionary(s => s.Id, s => s);
            var neraca = siswaList.ToDictionary(s => s.Id, s => new MemberBalance
            {
                SiswaId = s.Id,
                Nama = s.Nama,
                Npm = s.Npm
            });

            decimal totalTalanganAktif = 0;
            int rawDebtEdges = 0;

            // Hanya tagihan yang ditalangin anggota tertentu yang menimbulkan utang antar anggota
            foreach (var tagihan in pengeluaranList.Where(p => p.PaidById != "kas" && siswaMap.ContainsKey(p.PaidById)))
            {
                var penalang = neraca[tagihan.PaidById];
                penalang.TotalTalangan += tagihan.TotalBiaya;

                foreach (var sb in tagihan.StatusBayar)
                {
                    if (!neraca.TryGetValue(sb.SiswaId, out var anggota)) continue;
                    anggota.TotalKewajiban += sb.Porsi;

                    if (sb.SiswaId == tagihan.PaidById) continue; // porsi sendiri tidak jadi utang

                    if (sb.IsLunas)
                    {
                        anggota.SudahDisetor += sb.Porsi;
                    }
                    else
                    {
                        rawDebtEdges++;
                        totalTalanganAktif += sb.Porsi;
                        anggota.NetBalance -= sb.Porsi;
                        penalang.NetBalance += sb.Porsi;
                    }
                }
            }

            var balances = siswaList.Select(s => neraca[s.Id]).ToList();

            var debtors = balances.Where(m => m.NetBalance < 0)
                .Select(m => (Member: m, Sisa: Math.Abs(m.NetBalance)))
                .OrderByDescending(x => x.Sisa).ToList();

            var creditors = balances.Where(m => m.NetBalance > 0)
                .Select(m => (Member: m, Sisa: m.NetBalance))
                .OrderByDescending(x => x.Sisa).ToList();

            var transfers = new List<DebtTransfer>();
            int i = 0, j = 0;

            while (i < debtors.Count && j < creditors.Count)
            {
                decimal nominal = Math.Min(debtors[i].Sisa, creditors[j].Sisa);
                if (nominal > 0)
                {
                    transfers.Add(new DebtTransfer
                    {
                        FromId = debtors[i].Member.SiswaId,
                        FromNama = debtors[i].Member.Nama,
                        FromNpm = debtors[i].Member.Npm,
                        ToId = creditors[j].Member.SiswaId,
                        ToNama = creditors[j].Member.Nama,
                        ToNpm = creditors[j].Member.Npm,
                        Amount = nominal
                    });
                }

                debtors[i] = (debtors[i].Member, debtors[i].Sisa - nominal);
                creditors[j] = (creditors[j].Member, creditors[j].Sisa - nominal);
                if (debtors[i].Sisa == 0) i++;
                if (creditors[j].Sisa == 0) j++;
            }

            return new HasilAnalisisUtang(transfers, balances, totalTalanganAktif, rawDebtEdges);
        }
    }
}