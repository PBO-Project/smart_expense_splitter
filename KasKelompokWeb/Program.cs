using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using KasKelompok.Models;
using KasKelompok.Services;

// Format angka & tanggal Indonesia (Rp 300.000, 18 Desember 2026)
var budaya = new CultureInfo("id-ID");
CultureInfo.DefaultThreadCurrentCulture = budaya;
CultureInfo.DefaultThreadCurrentUICulture = budaya;

var builder = WebApplication.CreateBuilder(args);

// 1. Daftarkan Controller & Services (Mencakup Semua Modul PBO)
builder.Services.AddControllersWithViews()
    .AddJsonOptions(o =>
    {
        // "equal" / "weighted" di JSON (sama dengan versi AI Studio)
        o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
    });

builder.Services.AddSingleton<KasCalculatorService>();
builder.Services.AddSingleton<JsonStorageAndReportService>();
builder.Services.AddSingleton<IWhatsAppService, WhatsAppService>();
builder.Services.AddSingleton<IExporter<Pengeluaran>, CsvExportService>();
builder.Services.AddSingleton(typeof(IRepository<>), typeof(Repository<>));
builder.Services.AddSingleton<IPatunganService, PatunganService>();
builder.Services.AddSingleton<LaporanTeksService>();

// 2. Pilih penyimpanan: "MySql" (default) atau "Json" (file App_Data/patungan_kelas.json)
string jenisStorage = builder.Configuration["Storage"] ?? "MySql";
if (jenisStorage.Equals("Json", StringComparison.OrdinalIgnoreCase))
{
    builder.Services.AddSingleton<BaseStorageService<KasDatabase>>(sp =>
        sp.GetRequiredService<JsonStorageAndReportService>());
}
else
{
    string connStr = builder.Configuration.GetConnectionString("KasDb")
        ?? throw new InvalidOperationException("ConnectionStrings:KasDb belum diisi di appsettings.json");
    builder.Services.AddSingleton<BaseStorageService<KasDatabase>>(new MySqlStorageService(connStr));
}

var app = builder.Build();

// 3. Siapkan database + isi data contoh kalau masih kosong
using (var scope = app.Services.CreateScope())
{
    var storage = scope.ServiceProvider.GetRequiredService<BaseStorageService<KasDatabase>>();
    var calc = scope.ServiceProvider.GetRequiredService<KasCalculatorService>();

    if (storage is MySqlStorageService mysql)
    {
        try
        {
            mysql.PastikanSkema();
        }
        catch (Exception ex)
        {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine("[KasKelompok] Gagal konek ke MySQL. Pastikan MySQL di XAMPP sudah Start");
            Console.WriteLine("              dan ConnectionStrings:KasDb di appsettings.json sudah benar.");
            Console.WriteLine("              Detail: " + ex.Message);
            Console.ResetColor();
            throw;
        }
    }

    if (!storage.FileExists() || storage.Load().SiswaList.Count == 0)
    {
        storage.Save(KasSeeder.BuatDataContoh(calc));
        Console.WriteLine($"[KasKelompok] Data contoh dibuat di {storage.FilePath}");
    }
}

// 4. Jalankan middleware standar ASP.NET Core
if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Home/Error");
}
app.UseHttpsRedirection();
app.UseStaticFiles();
app.UseRouting();
app.UseAuthorization();

app.MapControllerRoute(
    name: "default",
    pattern: "{controller=Home}/{action=Index}/{id?}");
app.MapControllers();

app.Run();
