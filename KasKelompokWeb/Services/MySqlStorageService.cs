using System;
using System.Collections.Generic;
using KasKelompok.Models;
using MySqlConnector;

namespace KasKelompok.Services
{
    /// <summary>
    /// Penyimpanan data kas di database MySQL / MariaDB (XAMPP).
    ///
    /// Konsep PBO:
    /// - Inheritance: mewarisi BaseStorageService&lt;KasDatabase&gt; (sama seperti JsonStorageService),
    ///   jadi controller tidak peduli datanya disimpan di JSON atau MySQL (polymorphism).
    /// - Override: Load(), Save(), FileExists()
    ///
    /// Tabel: pengaturan_kas, siswa, pengeluaran, status_bayar, audit_log
    /// (lihat Database/kas_kelompok.sql)
    /// </summary>
    public class MySqlStorageService : BaseStorageService<KasDatabase>
    {
        private readonly string _connectionString;

        public MySqlStorageService(string connectionString)
            : base(BuatLabel(connectionString))
        {
            _connectionString = connectionString;
        }

        // FilePath dipakai sebagai label lokasi data, contoh: mysql://localhost/kas_kelompok
        private static string BuatLabel(string connectionString)
        {
            var b = new MySqlConnectionStringBuilder(connectionString);
            return $"mysql://{b.Server}/{b.Database}";
        }

        private MySqlConnection BukaKoneksi()
        {
            var conn = new MySqlConnection(_connectionString);
            conn.Open();
            return conn;
        }

        /// <summary>
        /// Membuat database + tabel kalau belum ada (dipanggil sekali saat aplikasi start).
        /// </summary>
        public void PastikanSkema()
        {
            var builder = new MySqlConnectionStringBuilder(_connectionString);
            string namaDb = builder.Database;
            builder.Database = string.Empty;

            using (var server = new MySqlConnection(builder.ConnectionString))
            {
                server.Open();
                using var cmd = new MySqlCommand(
                    $"CREATE DATABASE IF NOT EXISTS `{namaDb.Replace("`", "")}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
                    server);
                cmd.ExecuteNonQuery();
            }

            using var conn = BukaKoneksi();
            foreach (var sql in SkemaTabel)
            {
                using var cmd = new MySqlCommand(sql, conn);
                cmd.ExecuteNonQuery();
            }
        }

        // Dianggap "ada" kalau baris pengaturan kas sudah pernah disimpan
        public override bool FileExists()
        {
            using var conn = BukaKoneksi();
            using var cmd = new MySqlCommand("SELECT COUNT(*) FROM pengaturan_kas WHERE id = 1", conn);
            return Convert.ToInt32(cmd.ExecuteScalar()) > 0;
        }

        public override KasDatabase Load()
        {
            var db = new KasDatabase();
            using var conn = BukaKoneksi();

            // 1. Pengaturan kas
            using (var cmd = new MySqlCommand(
                "SELECT nama_kelompok, saldo_awal_kas, pin_bendahara FROM pengaturan_kas WHERE id = 1", conn))
            using (var r = cmd.ExecuteReader())
            {
                if (!r.Read()) return db; // belum ada data sama sekali
                db.NamaKelompok = r.GetString(0);
                db.SaldoAwalKas = r.GetDecimal(1);
                db.PinBendahara = r.GetString(2);
            }

            // 2. Siswa (Bendahara dibuat sebagai objek turunan Bendahara)
            using (var cmd = new MySqlCommand(
                "SELECT id, nama, npm, peran, nomor_hp FROM siswa ORDER BY urutan, id", conn))
            using (var r = cmd.ExecuteReader())
            {
                while (r.Read())
                {
                    string peran = r.GetString(3);
                    Siswa s = peran.Equals("Bendahara", StringComparison.OrdinalIgnoreCase)
                        ? new Bendahara(r.GetString(0), r.GetString(1), r.GetString(2), db.PinBendahara, r.GetString(4))
                        : new Siswa(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(4));
                    s.Peran = peran;
                    db.SiswaList.Add(s);
                }
            }

            // 3. Pengeluaran / tagihan
            var tagihanMap = new Dictionary<string, Pengeluaran>();
            using (var cmd = new MySqlCommand(
                @"SELECT id_tagihan, nama_pengeluaran, kategori, tanggal, subtotal, pajak_persen,
                         total_biaya, mode_patungan, paid_by_siswa_id, catatan
                  FROM pengeluaran ORDER BY urutan, id_tagihan", conn))
            using (var r = cmd.ExecuteReader())
            {
                while (r.Read())
                {
                    var p = new Pengeluaran
                    {
                        IdTagihan = r.GetString(0),
                        NamaPengeluaran = r.GetString(1),
                        Kategori = r.GetString(2),
                        Tanggal = r.GetDateTime(3),
                        Subtotal = r.GetDecimal(4),
                        PajakPersen = r.GetDecimal(5),
                        TotalBiaya = r.GetDecimal(6),
                        ModePatungan = r.GetString(7) == "weighted" ? SplitMode.Weighted : SplitMode.Equal,
                        PaidById = r.IsDBNull(8) ? "kas" : r.GetString(8),
                        Catatan = r.IsDBNull(9) ? null : r.GetString(9)
                    };
                    db.PengeluaranList.Add(p);
                    tagihanMap[p.IdTagihan] = p;
                }
            }

            // 4. Status bayar tiap anggota
            using (var cmd = new MySqlCommand(
                "SELECT id_tagihan, siswa_id, bobot, porsi, is_lunas, paid_at FROM status_bayar ORDER BY id_tagihan, urutan",
                conn))
            using (var r = cmd.ExecuteReader())
            {
                while (r.Read())
                {
                    if (!tagihanMap.TryGetValue(r.GetString(0), out var p)) continue;
                    p.StatusBayar.Add(new StatusBayar
                    {
                        SiswaId = r.GetString(1),
                        Bobot = r.GetDecimal(2),
                        Porsi = r.GetDecimal(3),
                        IsLunas = r.GetBoolean(4),
                        PaidAt = r.IsDBNull(5) ? null : r.GetDateTime(5)
                    });
                }
            }

            // 5. Audit log (terbaru di atas)
            using (var cmd = new MySqlCommand(
                "SELECT id, waktu, actor, role, action, detail FROM audit_log ORDER BY urutan", conn))
            using (var r = cmd.ExecuteReader())
            {
                while (r.Read())
                {
                    db.AuditLogs.Add(new AuditLogEntry
                    {
                        Id = r.GetString(0),
                        Timestamp = r.GetDateTime(1),
                        Actor = r.GetString(2),
                        Role = r.GetString(3),
                        Action = r.GetString(4),
                        Detail = r.GetString(5)
                    });
                }
            }

            return db;
        }

        /// <summary>
        /// Menyimpan seluruh isi KasDatabase dalam 1 transaksi.
        /// Kalau ada yang gagal, semua dibatalkan (ROLLBACK) sehingga data tidak setengah tersimpan.
        /// </summary>
        public override void Save(KasDatabase data)
        {
            if (data == null) throw new ArgumentNullException(nameof(data));

            using var conn = BukaKoneksi();
            using var tx = conn.BeginTransaction();

            try
            {
                Exec(conn, tx, "DELETE FROM status_bayar");
                Exec(conn, tx, "DELETE FROM pengeluaran");
                Exec(conn, tx, "DELETE FROM siswa");
                Exec(conn, tx, "DELETE FROM audit_log");

                Exec(conn, tx,
                    @"INSERT INTO pengaturan_kas (id, nama_kelompok, saldo_awal_kas, pin_bendahara)
                      VALUES (1, @nama, @saldo, @pin)
                      ON DUPLICATE KEY UPDATE nama_kelompok = @nama, saldo_awal_kas = @saldo, pin_bendahara = @pin",
                    ("@nama", data.NamaKelompok), ("@saldo", data.SaldoAwalKas), ("@pin", data.PinBendahara));

                for (int i = 0; i < data.SiswaList.Count; i++)
                {
                    var s = data.SiswaList[i];
                    Exec(conn, tx,
                        @"INSERT INTO siswa (id, nama, npm, peran, nomor_hp, urutan)
                          VALUES (@id, @nama, @npm, @peran, @hp, @urutan)",
                        ("@id", s.Id), ("@nama", s.Nama), ("@npm", s.Npm),
                        ("@peran", string.IsNullOrWhiteSpace(s.Peran) ? "Anggota" : s.Peran),
                        ("@hp", s.NomorHp ?? string.Empty), ("@urutan", i));
                }

                for (int i = 0; i < data.PengeluaranList.Count; i++)
                {
                    var p = data.PengeluaranList[i];
                    Exec(conn, tx,
                        @"INSERT INTO pengeluaran (id_tagihan, nama_pengeluaran, kategori, tanggal, subtotal,
                              pajak_persen, total_biaya, mode_patungan, paid_by_siswa_id, catatan, urutan)
                          VALUES (@id, @nama, @kat, @tgl, @sub, @pajak, @total, @mode, @paidBy, @catatan, @urutan)",
                        ("@id", p.IdTagihan), ("@nama", p.NamaPengeluaran), ("@kat", p.Kategori),
                        ("@tgl", p.Tanggal.Date), ("@sub", p.Subtotal), ("@pajak", p.PajakPersen),
                        ("@total", p.TotalBiaya),
                        ("@mode", p.ModePatungan == SplitMode.Weighted ? "weighted" : "equal"),
                        ("@paidBy", p.PaidById == "kas" ? null : p.PaidById),
                        ("@catatan", string.IsNullOrWhiteSpace(p.Catatan) ? null : p.Catatan),
                        ("@urutan", i));

                    for (int j = 0; j < p.StatusBayar.Count; j++)
                    {
                        var sb = p.StatusBayar[j];
                        Exec(conn, tx,
                            @"INSERT INTO status_bayar (id_tagihan, siswa_id, bobot, porsi, is_lunas, paid_at, urutan)
                              VALUES (@id, @siswa, @bobot, @porsi, @lunas, @paidAt, @urutan)",
                            ("@id", p.IdTagihan), ("@siswa", sb.SiswaId), ("@bobot", sb.Bobot),
                            ("@porsi", sb.Porsi), ("@lunas", sb.IsLunas), ("@paidAt", sb.PaidAt),
                            ("@urutan", j));
                    }
                }

                for (int i = 0; i < data.AuditLogs.Count; i++)
                {
                    var log = data.AuditLogs[i];
                    Exec(conn, tx,
                        @"INSERT INTO audit_log (id, waktu, actor, role, action, detail, urutan)
                          VALUES (@id, @waktu, @actor, @role, @action, @detail, @urutan)",
                        ("@id", log.Id), ("@waktu", log.Timestamp), ("@actor", log.Actor),
                        ("@role", log.Role), ("@action", log.Action), ("@detail", log.Detail),
                        ("@urutan", i));
                }

                tx.Commit();
            }
            catch
            {
                tx.Rollback();
                throw;
            }
        }

        private static void Exec(MySqlConnection conn, MySqlTransaction tx, string sql,
            params (string Nama, object? Nilai)[] parameter)
        {
            using var cmd = new MySqlCommand(sql, conn, tx);
            foreach (var (nama, nilai) in parameter)
            {
                cmd.Parameters.AddWithValue(nama, nilai ?? DBNull.Value);
            }
            cmd.ExecuteNonQuery();
        }

        // Sama persis dengan Database/kas_kelompok.sql
        private static readonly string[] SkemaTabel =
        {
            @"CREATE TABLE IF NOT EXISTS pengaturan_kas (
                id TINYINT NOT NULL PRIMARY KEY,
                nama_kelompok VARCHAR(120) NOT NULL,
                saldo_awal_kas DECIMAL(15,2) NOT NULL DEFAULT 0,
                pin_bendahara VARCHAR(20) NOT NULL DEFAULT '1234'
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",

            @"CREATE TABLE IF NOT EXISTS siswa (
                id VARCHAR(10) NOT NULL PRIMARY KEY,
                nama VARCHAR(100) NOT NULL,
                npm VARCHAR(30) NOT NULL,
                peran VARCHAR(50) NOT NULL DEFAULT 'Anggota',
                nomor_hp VARCHAR(20) NOT NULL DEFAULT '',
                urutan INT NOT NULL DEFAULT 0,
                UNIQUE KEY uq_siswa_npm (npm)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",

            @"CREATE TABLE IF NOT EXISTS pengeluaran (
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",

            @"CREATE TABLE IF NOT EXISTS status_bayar (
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",

            @"CREATE TABLE IF NOT EXISTS audit_log (
                id VARCHAR(30) NOT NULL PRIMARY KEY,
                waktu DATETIME NOT NULL,
                actor VARCHAR(100) NOT NULL,
                role VARCHAR(20) NOT NULL DEFAULT 'bendahara',
                action VARCHAR(60) NOT NULL,
                detail VARCHAR(500) NOT NULL,
                urutan INT NOT NULL DEFAULT 0
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
        };
    }
}
