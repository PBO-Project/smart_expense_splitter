using System;
using System.Globalization;

namespace KasKelompok.Services
{
    /// <summary>
    /// Helper format tampilan (Rupiah & tanggal Indonesia) yang tidak bergantung
    /// pada setting bahasa Windows, jadi hasilnya selalu "Rp 300.000" dan "18 Nov 2026".
    /// </summary>
    public static class FormatKas
    {
        private static readonly string[] BulanSingkat =
            { "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des" };

        public static string Rupiah(decimal nominal)
        {
            decimal bulat = Math.Round(nominal, 0, MidpointRounding.AwayFromZero);
            string angka = Math.Abs(bulat).ToString("#,0", CultureInfo.InvariantCulture).Replace(",", ".");
            return (bulat < 0 ? "-" : "") + "Rp " + angka;
        }

        public static string TanggalIndo(DateTime tanggal)
        {
            return $"{tanggal.Day} {BulanSingkat[tanggal.Month - 1]} {tanggal.Year}";
        }

        public static string WaktuCetak(DateTime waktu)
        {
            return $"{waktu.Day}/{waktu.Month}/{waktu.Year}, {waktu:HH.mm.ss}";
        }

        public static string Angka(decimal nilai)
        {
            // 1.50 -> "1.5", 11.00 -> "11"
            return nilai.ToString("0.##", CultureInfo.InvariantCulture);
        }
    }
}
