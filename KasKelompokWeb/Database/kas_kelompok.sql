-- =====================================================================
-- KasKelompok — skema database MySQL / MariaDB (XAMPP)
--
-- TIDAK WAJIB di-import manual: aplikasi otomatis membuat database
-- `kas_kelompok` + semua tabel + data contoh saat pertama kali dijalankan.
-- File ini untuk dokumentasi / laporan, atau kalau mau bikin lewat phpMyAdmin.
-- =====================================================================

CREATE DATABASE IF NOT EXISTS `kas_kelompok` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `kas_kelompok`;

CREATE TABLE IF NOT EXISTS pengaturan_kas (
    id TINYINT NOT NULL PRIMARY KEY,
    nama_kelompok VARCHAR(120) NOT NULL,
    saldo_awal_kas DECIMAL(15,2) NOT NULL DEFAULT 0,
    pin_bendahara VARCHAR(20) NOT NULL DEFAULT '1234'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS siswa (
    id VARCHAR(10) NOT NULL PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    npm VARCHAR(30) NOT NULL,
    peran VARCHAR(50) NOT NULL DEFAULT 'Anggota',
    nomor_hp VARCHAR(20) NOT NULL DEFAULT '',
    urutan INT NOT NULL DEFAULT 0,
    UNIQUE KEY uq_siswa_npm (npm)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS pengeluaran (
    id_tagihan VARCHAR(20) NOT NULL PRIMARY KEY,
    nama_pengeluaran VARCHAR(150) NOT NULL,
    kategori VARCHAR(50) NOT NULL,
    tanggal DATE NOT NULL,
    subtotal DECIMAL(15,2) NOT NULL,
    pajak_persen DECIMAL(5,2) NOT NULL DEFAULT 0,
    total_biaya DECIMAL(15,2) NOT NULL,
    mode_patungan ENUM('equal','weighted') NOT NULL DEFAULT 'equal',
    paid_by_siswa_id VARCHAR(10) NULL COMMENT 'NULL = dibayar dari Kas Bendahara',
    catatan VARCHAR(255) NULL,
    urutan INT NOT NULL DEFAULT 0,
    CONSTRAINT fk_pengeluaran_penalang FOREIGN KEY (paid_by_siswa_id)
        REFERENCES siswa(id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS status_bayar (
    id_tagihan VARCHAR(20) NOT NULL,
    siswa_id VARCHAR(10) NOT NULL,
    bobot DECIMAL(4,2) NOT NULL DEFAULT 1,
    porsi DECIMAL(15,2) NOT NULL,
    is_lunas TINYINT(1) NOT NULL DEFAULT 0,
    paid_at DATETIME NULL,
    urutan INT NOT NULL DEFAULT 0,
    PRIMARY KEY (id_tagihan, siswa_id),
    CONSTRAINT fk_status_tagihan FOREIGN KEY (id_tagihan)
        REFERENCES pengeluaran(id_tagihan) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_status_siswa FOREIGN KEY (siswa_id)
        REFERENCES siswa(id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS audit_log (
    id VARCHAR(30) NOT NULL PRIMARY KEY,
    waktu DATETIME NOT NULL,
    actor VARCHAR(100) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'bendahara',
    action VARCHAR(60) NOT NULL,
    detail VARCHAR(500) NOT NULL,
    urutan INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Relasi:
--   pengaturan_kas  : 1 baris (id = 1) berisi nama kelompok, saldo awal, PIN bendahara
--   siswa           : anggota kelompok (peran 'Bendahara' dimuat sebagai class Bendahara di C#)
--   pengeluaran     : tagihan patungan; paid_by_siswa_id NULL = dibayar dari Kas Bendahara
--   status_bayar    : porsi & status lunas tiap anggota per tagihan (PK gabungan id_tagihan + siswa_id)
--   audit_log       : catatan aktivitas bendahara (urutan 0 = terbaru)
