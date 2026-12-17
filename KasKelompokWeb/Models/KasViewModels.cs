using System;
using System.Collections.Generic;

namespace KasKelompok.Models
{
    // =========================================================================
    // VIEW MODEL / DTO: data siap tampil yang dikirim API ke halaman (UI)
    // Semua angka dihitung di C# (KasCalculatorService), JavaScript cuma menampilkan.
    // =========================================================================

    public record ProgressTagihan(
        int TotalCount,
        int LunasCount,
        int BelumCount,
        decimal Terkumpul,
        decimal Kekurangan,
        int Percent);

    public record RingkasanKas(
        decimal SisaSaldoKas,
        decimal TotalSeluruhPengeluaran,
        decimal TotalTerkumpulSemua,
        decimal TotalKekuranganSemua,
        decimal TotalTagihanKas,
        decimal TotalTerkumpulKas,
        decimal TotalTalanganPribadi,
        int PersenTerkumpul);

    public record HasilAnalisisUtang(
        List<DebtTransfer> Transfers,
        List<MemberBalance> MemberBalances,
        decimal TotalTalanganAktif,
        int RawDebtEdges);

    public record KategoriTotal(string Kategori, decimal Total, int Pct);

    public record RingkasanAnggota(
        string SiswaId,
        decimal TotalTanggungan,
        decimal SudahBayar,
        decimal BelumBayar);

    public record TagihanView(
        string IdTagihan,
        string NamaPengeluaran,
        string Kategori,
        string Tanggal,
        decimal Subtotal,
        decimal PajakPersen,
        decimal TotalBiaya,
        SplitMode ModePatungan,
        string PaidById,
        string? Catatan,
        List<StatusBayar> StatusBayar,
        ProgressTagihan Progress);

    public record KasDashboardView(
        string NamaKelompok,
        decimal SaldoAwalKas,
        IReadOnlyList<string> Kategori,
        List<Siswa> SiswaList,
        List<TagihanView> PengeluaranList,
        RingkasanKas Ringkasan,
        List<KategoriTotal> KategoriTotals,
        HasilAnalisisUtang Utang,
        List<RingkasanAnggota> RingkasanAnggota,
        List<AuditLogEntry> AuditLogs);

    // =========================================================================
    // REQUEST (body JSON dari form di UI)
    // =========================================================================

    public record PesertaInput(string SiswaId, decimal Bobot);

    public record CreateTagihanRequest(
        string NamaPengeluaran,
        string Kategori,
        decimal Subtotal,
        decimal PajakPersen,
        SplitMode ModePatungan,
        string PaidById,
        List<PesertaInput> Peserta,
        DateTime? Tanggal = null,
        string? Catatan = null);

    public record PreviewRequest(
        decimal Subtotal,
        decimal PajakPersen,
        SplitMode ModePatungan,
        List<PesertaInput> Peserta);

    public record VerifyPinRequest(string Pin);

    public record TambahSiswaRequest(string Nama, string Npm, string? Peran, string? NomorHp);

    public record PengaturanRequest(string NamaKelompok, decimal SaldoAwalKas, string PinBendahara);
}
