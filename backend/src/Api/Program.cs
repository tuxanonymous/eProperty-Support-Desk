using System.Security.Claims;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using MimeKit.Utils;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using TicketDesk.Domain;
using TicketDesk.Infrastructure;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory
});

builder.Host.UseWindowsService(o => o.ServiceName = "EpropertyTicketDesk");
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 104_857_600);
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = 104_857_600);

var connStr = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? "Server=.;Database=EpropertyTicketDesk;Trusted_Connection=True;TrustServerCertificate=True;";

builder.Services.AddDbContext<TicketDbContext>(opts => opts.UseSqlServer(connStr));
builder.Services.AddSingleton<IPasswordHasher<UserAccount>, PasswordHasher<UserAccount>>();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(opts =>
    {
        opts.Cookie.Name = "td_session";
        opts.Cookie.HttpOnly = true;
        opts.Cookie.SameSite = SameSiteMode.Lax;
        opts.ExpireTimeSpan = TimeSpan.FromHours(8);
        opts.Events.OnRedirectToLogin = ctx =>
        {
            if (ctx.Request.Path.StartsWithSegments("/api"))
            {
                ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return Task.CompletedTask;
            }
            ctx.Response.Redirect(ctx.RedirectUri);
            return Task.CompletedTask;
        };
    });
builder.Services.AddAuthorization();

var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<TicketDbContext>();
    var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHasher<UserAccount>>();
    await DbSeeder.EnsureSeededAsync(db, hasher);
}

app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();

static Guid GetUserId(ClaimsPrincipal u) => Guid.TryParse(u.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : Guid.Empty;
static Guid? GetClientId(ClaimsPrincipal u) => Guid.TryParse(u.FindFirstValue("ClientId"), out var id) ? id : null;
static string GetActorName(ClaimsPrincipal u) => u.FindFirstValue("FullName") ?? u.Identity?.Name ?? "System";

static async Task AddLogAsync(TicketDbContext db, string category, string level, string actor, string target, string message)
{
    db.SystemLogs.Add(new SystemLog
    {
        Category = category,
        Level = level,
        ActorName = actor,
        Target = target,
        Message = message
    });
    await db.SaveChangesAsync();
}

static async Task<UserAccess> GetAccessAsync(ClaimsPrincipal u, TicketDbContext db)
{
    var roleName = u.FindFirstValue(ClaimTypes.Role) ?? "";
    if (string.Equals(roleName, "Admin", StringComparison.OrdinalIgnoreCase)) roleName = "Super User";
    var role = await db.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Name == roleName);
    if (role == null)
    {
        var isClient = string.Equals(roleName, "Client", StringComparison.OrdinalIgnoreCase);
        var isAdmin = string.Equals(roleName, "Super User", StringComparison.OrdinalIgnoreCase);
        return new UserAccess(roleName, isClient, isAdmin ? PermissionCatalog.AllKeys.ToHashSet(StringComparer.OrdinalIgnoreCase) : new HashSet<string>(StringComparer.OrdinalIgnoreCase));
    }
    var perms = JsonSerializer.Deserialize<string[]>(role.PermissionsJson) ?? [];
    return new UserAccess(role.Name, role.IsClientScope, perms.ToHashSet(StringComparer.OrdinalIgnoreCase));
}

app.MapGet("/health", () => Results.Ok(new { status = "Healthy", timestampUtc = DateTimeOffset.UtcNow })).AllowAnonymous();

// --- AUTH ---
app.MapPost("/api/v1/auth/login", async (LoginReq req, TicketDbContext db, IPasswordHasher<UserAccount> hasher, HttpContext http) =>
{
    var user = await db.Users.FirstOrDefaultAsync(u => u.Username == req.Username.Trim() && u.IsActive);
    if (user == null || hasher.VerifyHashedPassword(user, user.PasswordHash, req.Password) == PasswordVerificationResult.Failed)
    {
        await AddLogAsync(db, "Auth", "Error", req.Username.Trim(), "Login", "Percobaan login gagal (username/password salah atau akun nonaktif)");
        return Results.Unauthorized();
    }

    var role = await db.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Name == user.Role);
    var perms = role != null
        ? (JsonSerializer.Deserialize<string[]>(role.PermissionsJson) ?? [])
        : (user.Role == "Super User" ? PermissionCatalog.AllKeys : []);
    var isClientScope = role?.IsClientScope ?? (user.Role == "Client");

    var claims = new List<Claim>
    {
        new(ClaimTypes.NameIdentifier, user.Id.ToString()),
        new(ClaimTypes.Name, user.Username),
        new("FullName", user.FullName),
        new(ClaimTypes.Role, user.Role)
    };
    if (user.ClientId.HasValue) claims.Add(new("ClientId", user.ClientId.Value.ToString()));

    await http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
    await AddLogAsync(db, "Auth", "Info", user.FullName, user.Username, $"Login berhasil (Role: {user.Role})");
    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Role, isClientScope, permissions = perms, user.ClientId });
}).AllowAnonymous();

app.MapPost("/api/v1/auth/logout", async (HttpContext http) =>
{
    await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.Ok();
}).RequireAuthorization();

app.MapGet("/api/v1/auth/me", async (ClaimsPrincipal principal, TicketDbContext db) =>
{
    var uid = GetUserId(principal);
    var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == uid && u.IsActive);
    if (user == null) return Results.Unauthorized();

    var role = await db.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Name == user.Role);
    var perms = role != null
        ? (JsonSerializer.Deserialize<string[]>(role.PermissionsJson) ?? [])
        : (user.Role == "Super User" ? PermissionCatalog.AllKeys : []);
    var isClientScope = role?.IsClientScope ?? (user.Role == "Client");

    string? clientName = null;
    if (user.ClientId.HasValue)
        clientName = await db.Clients.AsNoTracking().Where(c => c.Id == user.ClientId.Value).Select(c => c.Name).FirstOrDefaultAsync();

    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Email, user.Role, isClientScope, permissions = perms, user.ClientId, clientName });
}).RequireAuthorization();

// --- META CONFIG (Stages, Priorities, Categories, Assignees) ---
app.MapGet("/api/v1/config/board", async (TicketDbContext db) =>
{
    var stages = await db.BoardStages.AsNoTracking().OrderBy(s => s.SortOrder).ToListAsync();
    var priorities = await db.Priorities.AsNoTracking().OrderBy(p => p.SortOrder).ToListAsync();
    var categories = await db.Categories.AsNoTracking().Where(c => c.IsActive).OrderBy(c => c.Name).ToListAsync();
    var clientRoleNames = await db.Roles.AsNoTracking().Where(r => r.IsClientScope).Select(r => r.Name).ToListAsync();
    var assignees = await db.Users.AsNoTracking()
        .Where(u => u.IsActive && !clientRoleNames.Contains(u.Role))
        .OrderBy(u => u.FullName)
        .Select(u => new { u.Id, u.FullName, u.Role })
        .ToListAsync();
    var fuSetting = await db.SystemSettings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "FollowUpIntervalHours");
    int followUpIntervalHours = fuSetting != null && int.TryParse(fuSetting.Value, out var h) ? h : 24;
    var maxMbSetting = await db.SystemSettings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "MaxAttachmentSizeMb");
    int maxAttachmentSizeMb = maxMbSetting != null && int.TryParse(maxMbSetting.Value, out var mb) ? mb : 5;
    var maxVidSetting = await db.SystemSettings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "MaxVideoSizeMb");
    int maxVideoSizeMb = maxVidSetting != null && int.TryParse(maxVidSetting.Value, out var vmb) ? vmb : 20;

    return Results.Ok(new { stages, priorities, categories, assignees, followUpIntervalHours, maxAttachmentSizeMb, maxVideoSizeMb });
}).RequireAuthorization();

app.MapPut("/api/v1/config/attachments", async (AttachmentConfigReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var mb = Math.Clamp(req.MaxSizeMb, 1, 25);
    var vmb = Math.Clamp(req.MaxVideoSizeMb, 5, 100);

    async Task Upsert(string key, string val, string desc)
    {
        var item = await db.SystemSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (item == null) db.SystemSettings.Add(new SystemSetting { Key = key, Value = val, Description = desc });
        else item.Value = val;
    }

    await Upsert("MaxAttachmentSizeMb", mb.ToString(), "Batas ukuran maksimal file lampiran (MB)");
    await Upsert("MaxVideoSizeMb", vmb.ToString(), "Batas ukuran maksimal file video (MB)");
    await db.SaveChangesAsync();
    return Results.Ok(new { maxAttachmentSizeMb = mb, maxVideoSizeMb = vmb });
}).RequireAuthorization();

app.MapGet("/api/v1/config/notifications", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var dict = await db.SystemSettings.AsNoTracking().ToDictionaryAsync(x => x.Key, x => x.Value);
    string Get(string k, string def = "") => dict.GetValueOrDefault(k, def);
    return Results.Ok(new
    {
        emailEnabled = Get("EmailEnabled", "false") == "true",
        smtpHost = Get("SmtpHost"),
        smtpPort = int.TryParse(Get("SmtpPort", "587"), out var p) ? p : 587,
        smtpUseSsl = Get("SmtpUseSsl", "true") == "true",
        smtpUser = Get("SmtpUser"),
        hasSmtpPassword = !string.IsNullOrEmpty(Get("SmtpPassword")),
        smtpFromName = Get("SmtpFromName", "eProperty Support Desk"),
        smtpFromEmail = Get("SmtpFromEmail"),
        waEnabled = Get("WaEnabled", "false") == "true",
        waProvider = Get("WaProvider", "Custom"),
        waBaseUrl = Get("WaBaseUrl"),
        hasWaApiKey = !string.IsNullOrEmpty(Get("WaApiKey")),
        waSenderNumber = Get("WaSenderNumber")
    });
}).RequireAuthorization();

app.MapPut("/api/v1/config/notifications", async (NotificationConfigReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();

    async Task Upsert(string key, string val, string desc)
    {
        var item = await db.SystemSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (item == null) db.SystemSettings.Add(new SystemSetting { Key = key, Value = val, Description = desc });
        else item.Value = val;
    }

    await Upsert("EmailEnabled", req.EmailEnabled ? "true" : "false", "Aktifkan notifikasi & report Email");
    await Upsert("SmtpHost", req.SmtpHost?.Trim() ?? "", "SMTP Host");
    await Upsert("SmtpPort", Math.Clamp(req.SmtpPort, 1, 65535).ToString(), "SMTP Port");
    await Upsert("SmtpUseSsl", req.SmtpUseSsl ? "true" : "false", "Gunakan SSL/TLS untuk SMTP");
    await Upsert("SmtpUser", req.SmtpUser?.Trim() ?? "", "SMTP Username");
    if (!string.IsNullOrWhiteSpace(req.SmtpPassword))
        await Upsert("SmtpPassword", req.SmtpPassword, "SMTP Password");
    await Upsert("SmtpFromName", req.SmtpFromName?.Trim() ?? "eProperty Support Desk", "Nama pengirim email");
    await Upsert("SmtpFromEmail", req.SmtpFromEmail?.Trim() ?? "", "Alamat email pengirim");

    await Upsert("WaEnabled", req.WaEnabled ? "true" : "false", "Aktifkan notifikasi & report WhatsApp");
    await Upsert("WaProvider", string.IsNullOrWhiteSpace(req.WaProvider) ? "Custom" : req.WaProvider.Trim(), "Provider WA Gateway");
    await Upsert("WaBaseUrl", req.WaBaseUrl?.Trim() ?? "", "Endpoint URL WA Gateway");
    if (!string.IsNullOrWhiteSpace(req.WaApiKey))
        await Upsert("WaApiKey", req.WaApiKey.Trim(), "Token / API Key WA Gateway");
    await Upsert("WaSenderNumber", req.WaSenderNumber?.Trim() ?? "", "Nomor / Session pengirim WA");

    await db.SaveChangesAsync();
    await AddLogAsync(db, "Config", "Info", GetActorName(u), "Email & WhatsApp", $"Pengaturan notifikasi diperbarui (Email: {req.EmailEnabled}, WA: {req.WaEnabled})");
    return Results.Ok(new { message = "Pengaturan Email & WhatsApp disimpan." });
}).RequireAuthorization();

app.MapPost("/api/v1/config/notifications/test-email", async (TestEmailReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.ToEmail)) return Results.BadRequest(new { message = "Email tujuan wajib diisi." });

    var dict = await db.SystemSettings.AsNoTracking().ToDictionaryAsync(x => x.Key, x => x.Value);
    var host = dict.GetValueOrDefault("SmtpHost", "");
    if (string.IsNullOrWhiteSpace(host)) return Results.BadRequest(new { message = "SMTP Host belum diisi." });

    var port = int.TryParse(dict.GetValueOrDefault("SmtpPort", "587"), out var p) ? p : 587;
    var ssl = dict.GetValueOrDefault("SmtpUseSsl", "true") == "true";
    var user = dict.GetValueOrDefault("SmtpUser", "");
    var pass = dict.GetValueOrDefault("SmtpPassword", "");
    var fromEmail = string.IsNullOrWhiteSpace(dict.GetValueOrDefault("SmtpFromEmail", "")) ? user : dict["SmtpFromEmail"];
    var fromName = dict.GetValueOrDefault("SmtpFromName", "eProperty Support Desk");

    try
    {
        var msg = new MimeMessage();
        msg.MessageId = MimeUtils.GenerateMessageId(fromEmail.Contains('@') ? fromEmail.Split('@')[1] : host);
        msg.From.Add(new MailboxAddress(fromName, fromEmail));
        msg.To.Add(MailboxAddress.Parse(req.ToEmail.Trim()));
        msg.Subject = "[eProperty TicketDesk] Test Koneksi SMTP";
        msg.Body = new TextPart("plain")
        {
            Text = $"Halo,\n\nIni adalah email percobaan dari eProperty TicketDesk pada {DateTimeOffset.Now:dd/MM/yyyy HH:mm}.\nKonfigurasi SMTP Anda berhasil terhubung."
        };

        var secure = !ssl ? SecureSocketOptions.None
            : port == 465 ? SecureSocketOptions.SslOnConnect
            : SecureSocketOptions.StartTlsWhenAvailable;

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        using var smtp = new SmtpClient { Timeout = 15000 };
        await smtp.ConnectAsync(host, port, secure, cts.Token);
        if (!string.IsNullOrWhiteSpace(user))
            await smtp.AuthenticateAsync(user, pass, cts.Token);
        var smtpResponse = await smtp.SendAsync(msg);
        await smtp.DisconnectAsync(true);

        await AddLogAsync(db, "Email", "Success", GetActorName(u), req.ToEmail.Trim(), $"Test email diterima SMTP ({host}:{port}, From: {fromEmail}) — Server response: {smtpResponse}");
        return Results.Ok(new { message = $"Email percobaan diterima SMTP server ({smtpResponse}) untuk {req.ToEmail.Trim()}" });
    }
    catch (Exception ex)
    {
        await AddLogAsync(db, "Email", "Error", GetActorName(u), req.ToEmail.Trim(), $"Gagal kirim test email ({host}:{port}): {ex.Message}");
        return Results.BadRequest(new { message = $"Gagal kirim email: {ex.Message}" });
    }
}).RequireAuthorization();

app.MapPost("/api/v1/config/notifications/test-wa", async (TestWaReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.ToNumber)) return Results.BadRequest(new { message = "Nomor WhatsApp tujuan wajib diisi." });

    var dict = await db.SystemSettings.AsNoTracking().ToDictionaryAsync(x => x.Key, x => x.Value);
    var url = dict.GetValueOrDefault("WaBaseUrl", "");
    if (string.IsNullOrWhiteSpace(url)) return Results.BadRequest(new { message = "Endpoint URL WA Gateway belum diisi." });
    var token = dict.GetValueOrDefault("WaApiKey", "");
    var sender = dict.GetValueOrDefault("WaSenderNumber", "");

    try
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        if (!string.IsNullOrWhiteSpace(token)) http.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", token);
        var payload = new
        {
            target = req.ToNumber.Trim(),
            phone = req.ToNumber.Trim(),
            sender,
            message = $"[eProperty TicketDesk] Test koneksi WhatsApp Gateway berhasil pada {DateTimeOffset.Now:dd/MM/yyyy HH:mm}."
        };
        var res = await http.PostAsJsonAsync(url, payload);
        var body = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
        {
            await AddLogAsync(db, "WhatsApp", "Error", GetActorName(u), req.ToNumber.Trim(), $"Gateway HTTP {(int)res.StatusCode}: {body}");
            return Results.BadRequest(new { message = $"Gateway merespons HTTP {(int)res.StatusCode}: {body}" });
        }
        await AddLogAsync(db, "WhatsApp", "Success", GetActorName(u), req.ToNumber.Trim(), $"Test WA terkirim via {url} — Response: {body}");
        return Results.Ok(new { message = $"Test WhatsApp berhasil dikirim ke {req.ToNumber.Trim()}" });
    }
    catch (Exception ex)
    {
        await AddLogAsync(db, "WhatsApp", "Error", GetActorName(u), req.ToNumber.Trim(), $"Gagal menghubungi WA Gateway: {ex.Message}");
        return Results.BadRequest(new { message = $"Gagal menghubungi WA Gateway: {ex.Message}" });
    }
}).RequireAuthorization();

// --- SYSTEM LOGS ---
app.MapGet("/api/v1/logs", async (string? category, string? level, string? search, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("log.view") && !access.Has("config.manage")) return Results.Forbid();

    var q = db.SystemLogs.AsNoTracking().AsQueryable();
    if (!string.IsNullOrWhiteSpace(category)) q = q.Where(x => x.Category == category);
    if (!string.IsNullOrWhiteSpace(level)) q = q.Where(x => x.Level == level);
    if (!string.IsNullOrWhiteSpace(search))
    {
        var s = search.Trim();
        q = q.Where(x => x.ActorName.Contains(s) || x.Target.Contains(s) || x.Message.Contains(s));
    }

    var logs = await q.OrderByDescending(x => x.CreatedAtUtc).Take(200).ToListAsync();
    return Results.Ok(logs);
}).RequireAuthorization();

app.MapDelete("/api/v1/logs", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    await db.SystemLogs.ExecuteDeleteAsync();
    await AddLogAsync(db, "Config", "Info", GetActorName(u), "SystemLogs", "Riwayat log dibersihkan");
    return Results.Ok();
}).RequireAuthorization();

app.MapPut("/api/v1/config/followup", async (FollowUpConfigReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var hours = Math.Clamp(req.IntervalHours, 1, 720);
    var item = await db.SystemSettings.FirstOrDefaultAsync(x => x.Key == "FollowUpIntervalHours");
    if (item == null) db.SystemSettings.Add(new SystemSetting { Key = "FollowUpIntervalHours", Value = hours.ToString(), Description = "Interval follow-up dalam jam" });
    else item.Value = hours.ToString();
    await db.SaveChangesAsync();
    return Results.Ok(new { followUpIntervalHours = hours });
}).RequireAuthorization();

// Stages CRUD (Admin)
app.MapPost("/api/v1/config/stages", async (StageReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Name)) return Results.BadRequest(new { message = "Nama kolom wajib diisi." });

    if (req.IsDefaultInbox)
        await db.BoardStages.ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefaultInbox, false));

    var maxOrder = await db.BoardStages.Select(s => (int?)s.SortOrder).MaxAsync() ?? 0;
    var stage = new BoardStage
    {
        Name = req.Name.Trim(),
        Description = req.Description?.Trim() ?? "",
        ColorHex = string.IsNullOrWhiteSpace(req.ColorHex) ? "#64748b" : req.ColorHex,
        SortOrder = req.SortOrder > 0 ? req.SortOrder : maxOrder + 1,
        IsDefaultInbox = req.IsDefaultInbox,
        IsClosedStage = req.IsClosedStage
    };
    db.BoardStages.Add(stage);
    await db.SaveChangesAsync();
    return Results.Ok(stage);
}).RequireAuthorization();

app.MapPut("/api/v1/config/stages/{id:guid}", async (Guid id, StageReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var stage = await db.BoardStages.FirstOrDefaultAsync(s => s.Id == id);
    if (stage == null) return Results.NotFound();

    if (req.IsDefaultInbox && !stage.IsDefaultInbox)
        await db.BoardStages.Where(s => s.Id != id).ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefaultInbox, false));

    stage.Name = req.Name.Trim();
    stage.Description = req.Description?.Trim() ?? "";
    stage.ColorHex = req.ColorHex;
    stage.SortOrder = req.SortOrder;
    stage.IsDefaultInbox = req.IsDefaultInbox;
    stage.IsClosedStage = req.IsClosedStage;
    await db.SaveChangesAsync();
    return Results.Ok(stage);
}).RequireAuthorization();

app.MapDelete("/api/v1/config/stages/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    if (await db.Tickets.AnyAsync(t => t.StageId == id))
        return Results.Conflict(new { message = "Kolom masih memiliki tiket." });

    var stage = await db.BoardStages.FirstOrDefaultAsync(s => s.Id == id);
    if (stage == null) return Results.NotFound();
    stage.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

// Priorities CRUD (Admin)
app.MapPost("/api/v1/config/priorities", async (PriorityReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var maxOrder = await db.Priorities.Select(p => (int?)p.SortOrder).MaxAsync() ?? 0;
    var item = new PriorityConfig { Name = req.Name.Trim(), ColorHex = req.ColorHex, SlaHours = Math.Max(1, req.SlaHours), SortOrder = maxOrder + 1 };
    db.Priorities.Add(item);
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapDelete("/api/v1/config/priorities/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    if (await db.Tickets.AnyAsync(t => t.PriorityId == id))
        return Results.Conflict(new { message = "Prioritas masih dipakai oleh tiket." });
    var item = await db.Priorities.FirstOrDefaultAsync(p => p.Id == id);
    if (item == null) return Results.NotFound();
    item.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

app.MapPut("/api/v1/config/priorities/{id:guid}", async (Guid id, PriorityReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var item = await db.Priorities.FirstOrDefaultAsync(p => p.Id == id);
    if (item == null) return Results.NotFound();
    item.Name = req.Name.Trim();
    item.ColorHex = req.ColorHex;
    item.SlaHours = Math.Max(1, req.SlaHours);
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();
app.MapPost("/api/v1/config/categories", async (CategoryReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var item = new CategoryConfig { Name = req.Name.Trim(), ColorHex = req.ColorHex, IsActive = true };
    db.Categories.Add(item);
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapDelete("/api/v1/config/categories/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var item = await db.Categories.FirstOrDefaultAsync(c => c.Id == id);
    if (item == null) return Results.NotFound();
    item.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

app.MapPut("/api/v1/config/categories/{id:guid}", async (Guid id, CategoryReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var item = await db.Categories.FirstOrDefaultAsync(c => c.Id == id);
    if (item == null) return Results.NotFound();
    item.Name = req.Name.Trim();
    item.ColorHex = req.ColorHex;
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();
static List<ProjectPic> ResolvePics(ClientOrg c)
{
    var list = string.IsNullOrWhiteSpace(c.PicsJson) ? null : JsonSerializer.Deserialize<List<ProjectPic>>(c.PicsJson);
    if (list != null && list.Count > 0) return list;
    if (!string.IsNullOrWhiteSpace(c.ContactPerson) || !string.IsNullOrWhiteSpace(c.ContactEmail) || !string.IsNullOrWhiteSpace(c.ContactWhatsApp))
        return [new ProjectPic(c.ContactPerson, "", c.ContactEmail, c.ContactWhatsApp, true)];
    return [];
}

static void ApplyPics(ClientOrg c, ClientReq req)
{
    var pics = (req.Pics ?? [])
        .Where(p => !string.IsNullOrWhiteSpace(p.Name) || !string.IsNullOrWhiteSpace(p.Email) || !string.IsNullOrWhiteSpace(p.WhatsApp))
        .Select(p => new ProjectPic(p.Name?.Trim() ?? "", p.Role?.Trim() ?? "", p.Email?.Trim() ?? "", p.WhatsApp?.Trim() ?? "", p.IsPrimary))
        .ToList();
    if (pics.Count == 0 && (!string.IsNullOrWhiteSpace(req.ContactPerson) || !string.IsNullOrWhiteSpace(req.ContactEmail) || !string.IsNullOrWhiteSpace(req.ContactWhatsApp)))
        pics.Add(new ProjectPic(req.ContactPerson?.Trim() ?? "", "", req.ContactEmail?.Trim() ?? "", req.ContactWhatsApp?.Trim() ?? "", true));

    if (pics.Count > 0)
    {
        var primaryIdx = pics.FindIndex(p => p.IsPrimary);
        if (primaryIdx < 0) primaryIdx = 0;
        for (int i = 0; i < pics.Count; i++) pics[i] = pics[i] with { IsPrimary = i == primaryIdx };
        var primary = pics[primaryIdx];
        c.ContactPerson = primary.Name;
        c.ContactEmail = primary.Email;
        c.ContactWhatsApp = primary.WhatsApp;
    }
    else
    {
        c.ContactPerson = "";
        c.ContactEmail = "";
        c.ContactWhatsApp = "";
    }
    c.PicsJson = JsonSerializer.Serialize(pics);
}

app.MapGet("/api/v1/clients", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    var q = db.Clients.AsNoTracking().AsQueryable();
    if (access.IsClientScope)
    {
        var cid = GetClientId(u);
        q = cid.HasValue ? q.Where(c => c.Id == cid.Value) : q.Where(_ => false);
    }
    var list = await q.OrderBy(c => c.Name).ToListAsync();
    return Results.Ok(list.Select(c => new
    {
        c.Id,
        c.Code,
        c.Name,
        c.ContactPerson,
        c.ContactEmail,
        c.ContactWhatsApp,
        c.IsActive,
        pics = ResolvePics(c)
    }));
}).RequireAuthorization();

app.MapPost("/api/v1/clients", async (ClientReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("client.manage")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Name)) return Results.BadRequest(new { message = "Nama project wajib diisi." });

    var count = await db.Clients.IgnoreQueryFilters().CountAsync();
    var client = new ClientOrg
    {
        Code = string.IsNullOrWhiteSpace(req.Code) ? $"PRJ-{count + 1:D2}" : req.Code.Trim().ToUpperInvariant(),
        Name = req.Name.Trim(),
        IsActive = req.IsActive
    };
    ApplyPics(client, req);
    db.Clients.Add(client);
    await db.SaveChangesAsync();
    return Results.Ok(new { client.Id, client.Code, client.Name, client.ContactPerson, client.ContactEmail, client.ContactWhatsApp, client.IsActive, pics = ResolvePics(client) });
}).RequireAuthorization();

app.MapPut("/api/v1/clients/{id:guid}", async (Guid id, ClientReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("client.manage")) return Results.Forbid();
    var client = await db.Clients.FirstOrDefaultAsync(c => c.Id == id);
    if (client == null) return Results.NotFound();

    client.Code = string.IsNullOrWhiteSpace(req.Code) ? client.Code : req.Code.Trim().ToUpperInvariant();
    client.Name = req.Name.Trim();
    client.IsActive = req.IsActive;
    client.UpdatedAtUtc = DateTimeOffset.UtcNow;
    ApplyPics(client, req);

    var linkedUsers = await db.Users.Where(x => x.ClientId == id && x.Role == "Client").ToListAsync();
    if (!client.IsActive)
    {
        foreach (var lu in linkedUsers) lu.IsActive = false;
    }
    else if (linkedUsers.Count == 1)
    {
        linkedUsers[0].Email = client.ContactEmail;
        linkedUsers[0].WhatsApp = client.ContactWhatsApp;
    }

    await db.SaveChangesAsync();
    return Results.Ok(new { client.Id, client.Code, client.Name, client.ContactPerson, client.ContactEmail, client.ContactWhatsApp, client.IsActive, pics = ResolvePics(client) });
}).RequireAuthorization();

app.MapDelete("/api/v1/clients/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("client.manage")) return Results.Forbid();

    var userCount = await db.Users.CountAsync(x => x.ClientId == id);
    var ticketCount = await db.Tickets.CountAsync(t => t.ClientId == id);
    if (userCount > 0 || ticketCount > 0)
        return Results.Conflict(new
        {
            message = $"Project tidak bisa dihapus karena masih memiliki {userCount} user dan {ticketCount} tiket terkait. Hapus user & tiket terkait terlebih dahulu, atau ubah status menjadi Berhenti Langganan."
        });

    var client = await db.Clients.FirstOrDefaultAsync(c => c.Id == id);
    if (client == null) return Results.NotFound();
    client.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

// --- ROLES & RBAC ---
app.MapGet("/api/v1/roles/permissions-catalog", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("role.manage") && !access.Has("user.manage")) return Results.Forbid();
    return Results.Ok(PermissionCatalog.All);
}).RequireAuthorization();

app.MapGet("/api/v1/roles", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("role.manage") && !access.Has("user.manage")) return Results.Forbid();
    var roles = await db.Roles.AsNoTracking().OrderByDescending(r => r.IsSystem).ThenBy(r => r.Name).ToListAsync();
    var userCounts = await db.Users.AsNoTracking().GroupBy(x => x.Role).Select(g => new { Role = g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Role, x => x.Count);
    return Results.Ok(roles.Select(r => new
    {
        r.Id,
        r.Name,
        r.Description,
        r.IsSystem,
        r.IsClientScope,
        permissions = JsonSerializer.Deserialize<string[]>(r.PermissionsJson) ?? [],
        userCount = userCounts.GetValueOrDefault(r.Name, 0)
    }));
}).RequireAuthorization();

app.MapPost("/api/v1/roles", async (RoleReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("role.manage")) return Results.Forbid();
    var name = req.Name.Trim();
    if (string.IsNullOrWhiteSpace(name)) return Results.BadRequest(new { message = "Nama role wajib diisi." });
    if (await db.Roles.AnyAsync(r => r.Name == name)) return Results.Conflict(new { message = "Nama role sudah ada." });

    var validPerms = (req.Permissions ?? []).Where(p => PermissionCatalog.AllKeys.Contains(p)).Distinct().ToArray();
    var role = new RoleConfig
    {
        Name = name,
        Description = req.Description?.Trim() ?? "",
        IsSystem = false,
        IsClientScope = req.IsClientScope,
        PermissionsJson = JsonSerializer.Serialize(validPerms)
    };
    db.Roles.Add(role);
    await db.SaveChangesAsync();
    return Results.Ok(new { role.Id, role.Name, role.Description, role.IsSystem, role.IsClientScope, permissions = validPerms, userCount = 0 });
}).RequireAuthorization();

app.MapPut("/api/v1/roles/{id:guid}", async (Guid id, RoleReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("role.manage")) return Results.Forbid();
    var role = await db.Roles.FirstOrDefaultAsync(r => r.Id == id);
    if (role == null) return Results.NotFound();

    var newName = req.Name.Trim();
    if (string.IsNullOrWhiteSpace(newName)) return Results.BadRequest(new { message = "Nama role wajib diisi." });
    if (role.IsSystem && !string.Equals(role.Name, newName, StringComparison.Ordinal))
        return Results.BadRequest(new { message = "Nama system role tidak dapat diubah." });
    if (!role.IsSystem && await db.Roles.AnyAsync(r => r.Id != id && r.Name == newName))
        return Results.Conflict(new { message = "Nama role sudah digunakan." });

    var validPerms = (req.Permissions ?? []).Where(p => PermissionCatalog.AllKeys.Contains(p)).Distinct().ToHashSet();
    if (role.Name == "Super User")
    {
        validPerms.Add("role.manage");
        validPerms.Add("user.manage");
    }

    var oldName = role.Name;
    role.Name = newName;
    role.Description = req.Description?.Trim() ?? "";
    if (!role.IsSystem) role.IsClientScope = req.IsClientScope;
    role.PermissionsJson = JsonSerializer.Serialize(validPerms.ToArray());
    role.UpdatedAtUtc = DateTimeOffset.UtcNow;

    if (oldName != newName)
        await db.Users.Where(x => x.Role == oldName).ExecuteUpdateAsync(s => s.SetProperty(x => x.Role, newName));

    await db.SaveChangesAsync();
    return Results.Ok(new { role.Id, role.Name, role.Description, role.IsSystem, role.IsClientScope, permissions = validPerms.ToArray() });
}).RequireAuthorization();

app.MapDelete("/api/v1/roles/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("role.manage")) return Results.Forbid();
    var role = await db.Roles.FirstOrDefaultAsync(r => r.Id == id);
    if (role == null) return Results.NotFound();
    if (role.Name == "Super User") return Results.BadRequest(new { message = "Role Super User utama tidak dapat dihapus." });
    if (await db.Users.AnyAsync(x => x.Role == role.Name))
        return Results.Conflict(new { message = "Role masih digunakan oleh user aktif." });

    role.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

// --- USERS CRUD ---
app.MapGet("/api/v1/users", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("user.manage")) return Results.Forbid();
    var list = await (from usr in db.Users.AsNoTracking()
                      join cl in db.Clients.AsNoTracking() on usr.ClientId equals cl.Id into clJoin
                      from cl in clJoin.DefaultIfEmpty()
                      join rl in db.Roles.AsNoTracking() on usr.Role equals rl.Name into rlJoin
                      from rl in rlJoin.DefaultIfEmpty()
                      orderby usr.FullName
                      select new
                      {
                          usr.Id,
                          usr.Username,
                          usr.FullName,
                          usr.Email,
                          usr.WhatsApp,
                          usr.Role,
                          isClientScope = rl != null ? rl.IsClientScope : usr.Role == "Client",
                          usr.ClientId,
                          clientName = cl != null ? cl.Name : null,
                          clientCode = cl != null ? cl.Code : null,
                          usr.IsActive
                      }).ToListAsync();
    return Results.Ok(list);
}).RequireAuthorization();

app.MapPost("/api/v1/users", async (UserReq req, ClaimsPrincipal u, TicketDbContext db, IPasswordHasher<UserAccount> hasher) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("user.manage")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Username) || string.IsNullOrWhiteSpace(req.Password))
        return Results.BadRequest(new { message = "Username dan password wajib diisi." });

    if (await db.Users.AnyAsync(x => x.Username == req.Username.Trim()))
        return Results.Conflict(new { message = "Username sudah digunakan." });

    var roleObj = await db.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Name == req.Role)
        ?? await db.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Name == "Support");
    var resolvedRole = roleObj?.Name ?? "Support";
    var isClientRole = roleObj?.IsClientScope ?? (resolvedRole == "Client");

    var user = new UserAccount
    {
        Username = req.Username.Trim(),
        FullName = string.IsNullOrWhiteSpace(req.FullName) ? req.Username.Trim() : req.FullName.Trim(),
        Email = req.Email?.Trim() ?? "",
        WhatsApp = req.WhatsApp?.Trim() ?? "",
        Role = resolvedRole,
        ClientId = isClientRole ? req.ClientId : null,
        IsActive = true
    };
    user.PasswordHash = hasher.HashPassword(user, req.Password);
    db.Users.Add(user);
    if (isClientRole && user.ClientId.HasValue && req.SyncToClient)
    {
        var cl = await db.Clients.FirstOrDefaultAsync(c => c.Id == user.ClientId.Value);
        if (cl != null)
        {
            if (!string.IsNullOrWhiteSpace(user.Email)) cl.ContactEmail = user.Email;
            if (!string.IsNullOrWhiteSpace(user.WhatsApp)) cl.ContactWhatsApp = user.WhatsApp;
        }
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Role });
}).RequireAuthorization();

app.MapPut("/api/v1/users/{id:guid}", async (Guid id, UpdateUserReq req, ClaimsPrincipal u, TicketDbContext db, IPasswordHasher<UserAccount> hasher) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("user.manage")) return Results.Forbid();
    var user = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
    if (user == null) return Results.NotFound();

    var roleObj = await db.Roles.AsNoTracking().FirstOrDefaultAsync(r => r.Name == req.Role);
    var resolvedRole = roleObj?.Name ?? user.Role;
    var isClientRole = roleObj?.IsClientScope ?? (resolvedRole == "Client");

    user.FullName = string.IsNullOrWhiteSpace(req.FullName) ? user.FullName : req.FullName.Trim();
    user.Email = req.Email?.Trim() ?? "";
    user.WhatsApp = req.WhatsApp?.Trim() ?? "";
    user.Role = resolvedRole;
    user.ClientId = isClientRole ? req.ClientId : null;
    user.IsActive = req.IsActive;
    user.UpdatedAtUtc = DateTimeOffset.UtcNow;

    if (!string.IsNullOrWhiteSpace(req.Password))
        user.PasswordHash = hasher.HashPassword(user, req.Password);

    if (isClientRole && user.ClientId.HasValue && req.SyncToClient)
    {
        var cl = await db.Clients.FirstOrDefaultAsync(c => c.Id == user.ClientId.Value);
        if (cl != null)
        {
            if (!string.IsNullOrWhiteSpace(user.Email)) cl.ContactEmail = user.Email;
            if (!string.IsNullOrWhiteSpace(user.WhatsApp)) cl.ContactWhatsApp = user.WhatsApp;
            cl.UpdatedAtUtc = DateTimeOffset.UtcNow;
        }
    }

    await db.SaveChangesAsync();
    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Role, user.IsActive });
}).RequireAuthorization();

app.MapDelete("/api/v1/users/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("user.manage")) return Results.Forbid();
    if (GetUserId(u) == id)
        return Results.BadRequest(new { message = "Tidak dapat menghapus akun yang sedang digunakan login." });

    var user = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
    if (user == null) return Results.NotFound();

    var ticketCount = await db.Tickets.CountAsync(t => t.AssigneeId == id || t.ReportedByUserId == id);
    var commentCount = await db.Comments.CountAsync(c => c.AuthorId == id);
    if (ticketCount > 0 || commentCount > 0)
        return Results.Conflict(new
        {
            message = $"User tidak bisa dihapus karena masih terkait pada {ticketCount} tiket dan {commentCount} komentar. Pindahkan/hapus tiket terkait terlebih dahulu, atau ubah status akun menjadi Nonaktif."
        });

    user.IsDeleted = true;
    user.IsActive = false;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

// --- TICKETS (Board, Detail, Create, Move, Assign, Checklists, Comments) ---
app.MapGet("/api/v1/tickets", async (
    Guid? clientId,
    Guid? assigneeId,
    Guid? stageId,
    string? search,
    bool archived,
    ClaimsPrincipal u,
    TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (archived && access.IsClientScope) return Results.Forbid();

    var q = db.Tickets.AsNoTracking().Where(t => t.IsArchived == archived);
    if (access.IsClientScope)
    {
        var cid = GetClientId(u);
        q = cid.HasValue ? q.Where(t => t.ClientId == cid.Value) : q.Where(_ => false);
    }
    else if (clientId.HasValue)
    {
        q = q.Where(t => t.ClientId == clientId.Value);
    }

    if (assigneeId.HasValue) q = q.Where(t => t.AssigneeId == assigneeId.Value);
    if (stageId.HasValue) q = q.Where(t => t.StageId == stageId.Value);
    if (!string.IsNullOrWhiteSpace(search))
    {
        var s = search.Trim();
        q = q.Where(t => t.TicketKey.Contains(s) || t.Title.Contains(s));
    }

    var tickets = await q.OrderBy(t => t.Position).ThenByDescending(t => t.CreatedAtUtc).ToListAsync();
    var ticketIds = tickets.Select(t => t.Id).ToList();

    var clients = await db.Clients.AsNoTracking().ToDictionaryAsync(c => c.Id, c => c.Name);
    var stages = await db.BoardStages.AsNoTracking().ToDictionaryAsync(s => s.Id);
    var priorities = await db.Priorities.AsNoTracking().ToDictionaryAsync(p => p.Id);
    var categories = await db.Categories.AsNoTracking().ToDictionaryAsync(c => c.Id);
    var users = await db.Users.AsNoTracking().ToDictionaryAsync(x => x.Id, x => x.FullName);

    var checklistCounts = await db.Checklists.AsNoTracking()
        .Where(c => ticketIds.Contains(c.TicketId))
        .GroupBy(c => c.TicketId)
        .Select(g => new { TicketId = g.Key, Total = g.Count(), Done = g.Count(x => x.IsCompleted) })
        .ToDictionaryAsync(x => x.TicketId);

    var canSeeInternal = !access.IsClientScope && access.Has("ticket.internal_note");
    var commentCounts = await db.Comments.AsNoTracking()
        .Where(c => ticketIds.Contains(c.TicketId) && (canSeeInternal || !c.IsInternalNote))
        .GroupBy(c => c.TicketId)
        .Select(g => new { TicketId = g.Key, Count = g.Count() })
        .ToDictionaryAsync(x => x.TicketId, x => x.Count);

    var attachmentCounts = await db.Attachments.AsNoTracking()
        .Where(a => ticketIds.Contains(a.TicketId))
        .GroupBy(a => a.TicketId)
        .Select(g => new { TicketId = g.Key, Count = g.Count() })
        .ToDictionaryAsync(x => x.TicketId, x => x.Count);

    var fuSetting = await db.SystemSettings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "FollowUpIntervalHours");
    int fuHours = fuSetting != null && int.TryParse(fuSetting.Value, out var fh) ? fh : 24;
    var nowUtc = DateTimeOffset.UtcNow;

    var items = tickets.Select(t =>
    {
        stages.TryGetValue(t.StageId, out var st);
        priorities.TryGetValue(t.PriorityId, out var pr);
        CategoryConfig? cat = t.CategoryId.HasValue && categories.TryGetValue(t.CategoryId.Value, out var cVal) ? cVal : null;
        checklistCounts.TryGetValue(t.Id, out var chk);

        string? followUpBadge = null;
        bool isFollowUpDue = false;
        if (st?.IsWaitingClientStage == true && t.WaitingSinceUtc.HasValue)
        {
            var elapsedHours = (nowUtc - t.WaitingSinceUtc.Value).TotalHours;
            if (t.WaitingReason == "PostReleaseNotify")
            {
                if (t.FollowUpStep == 0) { followUpBadge = "Perlu Notify Client"; isFollowUpDue = true; }
                else if (elapsedHours >= fuHours) { followUpBadge = "Siap Close Email (24j+)"; isFollowUpDue = true; }
                else { followUpBadge = "Menunggu Respon Post-Release"; }
            }
            else
            {
                if (t.FollowUpStep >= 3) { followUpBadge = "Siap Close Email"; isFollowUpDue = true; }
                else if (elapsedHours >= fuHours)
                {
                    followUpBadge = t.FollowUpStep == 0 ? "Perlu FU 1" : t.FollowUpStep == 1 ? "Perlu FU 2" : "Perlu Closing Notice";
                    isFollowUpDue = true;
                }
                else
                {
                    followUpBadge = t.FollowUpStep == 0 ? "Menunggu Konfirmasi" : $"FU {t.FollowUpStep} Terkirim";
                }
            }
        }

        return new
        {
            t.Id,
            t.TicketKey,
            t.ClientId,
            clientName = clients.GetValueOrDefault(t.ClientId, "-"),
            t.StageId,
            stageName = st?.Name ?? "-",
            stageColor = st?.ColorHex ?? "#64748b",
            isClosed = st?.IsClosedStage ?? false,
            isWaitingClient = st?.IsWaitingClientStage ?? false,
            t.PriorityId,
            priorityName = pr?.Name ?? "-",
            priorityColor = pr?.ColorHex ?? "#64748b",
            t.CategoryId,
            categoryName = cat?.Name,
            categoryColor = cat?.ColorHex,
            t.AssigneeId,
            assigneeName = t.AssigneeId.HasValue ? users.GetValueOrDefault(t.AssigneeId.Value) : null,
            t.Title,
            t.Description,
            t.Position,
            t.DueDateUtc,
            t.CreatedAtUtc,
            t.WaitingSinceUtc,
            t.FollowUpStep,
            t.WaitingReason,
            t.IsArchived,
            t.ArchivedAtUtc,
            t.ArchivedByName,
            t.ArchiveReason,
            followUpBadge,
            isFollowUpDue,
            checklistTotal = chk?.Total ?? 0,
            checklistDone = chk?.Done ?? 0,
            commentCount = commentCounts.GetValueOrDefault(t.Id, 0),
            attachmentCount = attachmentCounts.GetValueOrDefault(t.Id, 0)
        };
    });

    return Results.Ok(items);
}).RequireAuthorization();

app.MapGet("/api/v1/tickets/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var t = await db.Tickets.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope && (GetClientId(u) != t.ClientId || t.IsArchived)) return Results.Forbid();
    var canSeeInternal = !access.IsClientScope && access.Has("ticket.internal_note");

    var checklists = await db.Checklists.AsNoTracking().Where(c => c.TicketId == id).OrderBy(c => c.SortOrder).ToListAsync();
    var comments = await db.Comments.AsNoTracking()
        .Where(c => c.TicketId == id && (canSeeInternal || !c.IsInternalNote))
        .OrderBy(c => c.CreatedAtUtc)
        .ToListAsync();
    var activities = await db.Activities.AsNoTracking()
        .Where(a => a.TicketId == id)
        .OrderByDescending(a => a.CreatedAtUtc)
        .Take(30)
        .ToListAsync();
    var clientInfo = await db.Clients.AsNoTracking()
        .Where(c => c.Id == t.ClientId)
        .Select(c => new { c.Name, c.ContactPerson, c.ContactEmail, c.ContactWhatsApp })
        .FirstOrDefaultAsync();
    var attachments = await db.Attachments.AsNoTracking()
        .Where(a => a.TicketId == id)
        .OrderBy(a => a.CreatedAtUtc)
        .Select(a => new { a.Id, a.FileName, a.ContentType, a.SizeBytes, a.UploadedByName, a.CreatedAtUtc })
        .ToListAsync();

    return Results.Ok(new { ticket = t, client = clientInfo, checklists, comments, activities, attachments });
}).RequireAuthorization();

app.MapPost("/api/v1/tickets", async (CreateTicketReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("ticket.create")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Title)) return Results.BadRequest(new { message = "Judul issue wajib diisi." });

    var isClient = access.IsClientScope;
    if (!isClient && string.IsNullOrWhiteSpace(req.ReporterEmail) && string.IsNullOrWhiteSpace(req.ReporterWhatsApp))
        return Results.BadRequest(new { message = "Email atau No. WhatsApp pelapor wajib diisi." });

    var clientId = isClient ? (GetClientId(u) ?? Guid.Empty) : req.ClientId;
    var client = await db.Clients.FirstOrDefaultAsync(c => c.Id == clientId && c.IsActive);
    if (client == null) return Results.BadRequest(new { message = "Client tidak valid atau tidak aktif." });

    var stage = (req.StageId.HasValue && !isClient)
        ? await db.BoardStages.FirstOrDefaultAsync(s => s.Id == req.StageId.Value)
        : await db.BoardStages.OrderByDescending(s => s.IsDefaultInbox).ThenBy(s => s.SortOrder).FirstOrDefaultAsync();
    if (stage == null) return Results.BadRequest(new { message = "Konfigurasi stage belum tersedia." });

    var priority = await db.Priorities.FirstOrDefaultAsync(p => p.Id == req.PriorityId)
        ?? await db.Priorities.OrderBy(p => p.SortOrder).FirstAsync();

    var total = await db.Tickets.IgnoreQueryFilters().CountAsync();
    var maxPos = await db.Tickets.Where(t => t.StageId == stage.Id).Select(t => (int?)t.Position).MaxAsync() ?? 0;

    var uid = GetUserId(u);
    var reporterUser = isClient ? await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == uid) : null;
    var ticket = new Ticket
    {
        TicketKey = $"TCK-{total + 1:D4}",
        ClientId = client.Id,
        StageId = stage.Id,
        PriorityId = priority.Id,
        CategoryId = req.CategoryId,
        AssigneeId = isClient ? null : req.AssigneeId,
        ReportedByUserId = GetUserId(u),
        ReporterName = string.IsNullOrWhiteSpace(req.ReporterName) ? (isClient ? GetActorName(u) : client.ContactPerson) : req.ReporterName.Trim(),
        ReporterEmail = string.IsNullOrWhiteSpace(req.ReporterEmail) ? (isClient ? (string.IsNullOrWhiteSpace(reporterUser?.Email) ? client.ContactEmail : reporterUser!.Email) : "") : req.ReporterEmail.Trim(),
        ReporterWhatsApp = string.IsNullOrWhiteSpace(req.ReporterWhatsApp) ? (isClient ? (string.IsNullOrWhiteSpace(reporterUser?.WhatsApp) ? client.ContactWhatsApp : reporterUser!.WhatsApp) : "") : req.ReporterWhatsApp.Trim(),
        Title = req.Title.Trim(),
        Description = req.Description?.Trim() ?? "",
        Position = maxPos + 1,
        DueDateUtc = req.DueDateUtc ?? DateTimeOffset.UtcNow.AddHours(priority.SlaHours)
    };

    db.Tickets.Add(ticket);
    db.Activities.Add(new TicketActivity { TicketId = ticket.Id, ActorName = GetActorName(u), ActionText = $"membuat tiket di kolom {stage.Name}" });
    await db.SaveChangesAsync();
    return Results.Ok(ticket);
}).RequireAuthorization();

app.MapPut("/api/v1/tickets/{id:guid}", async (Guid id, UpdateTicketReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.edit")) return Results.Forbid();
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var changes = new List<string>();
    if (t.StageId != req.StageId)
    {
        if (!access.Has("ticket.move")) return Results.Forbid();
        var prevStage = await db.BoardStages.AsNoTracking().FirstOrDefaultAsync(s => s.Id == t.StageId);
        var st = await db.BoardStages.FirstOrDefaultAsync(s => s.Id == req.StageId);
        if (st != null)
        {
            t.StageId = st.Id;
            t.ResolvedAtUtc = st.IsClosedStage ? DateTimeOffset.UtcNow : null;
            if (st.IsWaitingClientStage)
            {
                t.WaitingSinceUtc = DateTimeOffset.UtcNow;
                t.FollowUpStep = 0;
                t.WaitingReason = prevStage?.Name.Contains("Release", StringComparison.OrdinalIgnoreCase) == true
                    ? "PostReleaseNotify"
                    : "Confirmation";
            }
            else
            {
                t.WaitingSinceUtc = null;
                t.FollowUpStep = 0;
                t.WaitingReason = "";
            }
            changes.Add($"memindahkan ke {st.Name}");
        }
    }
    if (t.AssigneeId != req.AssigneeId)
    {
        if (!access.Has("ticket.assign")) return Results.Forbid();
        t.AssigneeId = req.AssigneeId;
        var assigneeName = req.AssigneeId.HasValue
            ? await db.Users.Where(x => x.Id == req.AssigneeId.Value).Select(x => x.FullName).FirstOrDefaultAsync()
            : "Unassigned";
        changes.Add($"menugaskan ke {assigneeName ?? "Unassigned"}");
    }

    t.Title = string.IsNullOrWhiteSpace(req.Title) ? t.Title : req.Title.Trim();
    t.Description = req.Description?.Trim() ?? "";
    t.PriorityId = req.PriorityId;
    t.CategoryId = req.CategoryId;
    t.DueDateUtc = req.DueDateUtc;
    t.UpdatedAtUtc = DateTimeOffset.UtcNow;

    if (changes.Count > 0)
        db.Activities.Add(new TicketActivity { TicketId = t.Id, ActorName = GetActorName(u), ActionText = string.Join(" dan ", changes) });

    await db.SaveChangesAsync();
    return Results.Ok(t);
}).RequireAuthorization();

app.MapPatch("/api/v1/tickets/{id:guid}/move", async (Guid id, MoveTicketReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.move")) return Results.Forbid();
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var prevStage = await db.BoardStages.AsNoTracking().FirstOrDefaultAsync(s => s.Id == t.StageId);
    var st = await db.BoardStages.FirstOrDefaultAsync(s => s.Id == req.StageId);
    if (st == null) return Results.BadRequest(new { message = "Kolom tujuan tidak ditemukan." });

    t.StageId = st.Id;
    t.Position = req.Position;
    t.ResolvedAtUtc = st.IsClosedStage ? DateTimeOffset.UtcNow : null;
    if (st.IsWaitingClientStage && prevStage?.Id != st.Id)
    {
        t.WaitingSinceUtc = DateTimeOffset.UtcNow;
        t.FollowUpStep = 0;
        t.WaitingReason = prevStage?.Name.Contains("Release", StringComparison.OrdinalIgnoreCase) == true
            ? "PostReleaseNotify"
            : "Confirmation";
    }
    else if (!st.IsWaitingClientStage)
    {
        t.WaitingSinceUtc = null;
        t.FollowUpStep = 0;
        t.WaitingReason = "";
    }
    t.UpdatedAtUtc = DateTimeOffset.UtcNow;
    db.Activities.Add(new TicketActivity { TicketId = t.Id, ActorName = GetActorName(u), ActionText = $"memindahkan ke {st.Name}" });

    await db.SaveChangesAsync();
    return Results.Ok(t);
}).RequireAuthorization();

app.MapPost("/api/v1/tickets/{id:guid}/followup", async (Guid id, FollowUpActionReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.move")) return Results.Forbid();
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    t.FollowUpStep += 1;
    t.WaitingSinceUtc = DateTimeOffset.UtcNow;
    t.UpdatedAtUtc = DateTimeOffset.UtcNow;

    var label = t.WaitingReason == "PostReleaseNotify"
        ? "Notify Client (WA/Email) pasca release Production"
        : t.FollowUpStep == 1 ? "Follow-Up 1 (FU 1)"
        : t.FollowUpStep == 2 ? "Follow-Up 2 (FU 2)"
        : "Closing Notice";

    var note = string.IsNullOrWhiteSpace(req.Message) ? $"[{label}] dikirim ke client." : req.Message.Trim();
    db.Comments.Add(new TicketComment
    {
        TicketId = id,
        AuthorId = GetUserId(u),
        AuthorName = GetActorName(u),
        AuthorRole = u.FindFirstValue(ClaimTypes.Role) ?? "Support",
        IsInternalNote = false,
        Body = note
    });
    db.Activities.Add(new TicketActivity { TicketId = id, ActorName = GetActorName(u), ActionText = $"mencatat {label}" });
    await db.SaveChangesAsync();
    return Results.Ok(t);
}).RequireAuthorization();

app.MapPost("/api/v1/tickets/{id:guid}/archive", async (Guid id, ArchiveTicketReq? req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.archive")) return Results.Forbid();
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var reason = req?.Reason?.Trim() ?? "";
    t.IsArchived = true;
    t.ArchivedAtUtc = DateTimeOffset.UtcNow;
    t.ArchivedByName = GetActorName(u);
    t.ArchiveReason = reason;
    t.UpdatedAtUtc = DateTimeOffset.UtcNow;
    db.Activities.Add(new TicketActivity
    {
        TicketId = id,
        ActorName = GetActorName(u),
        ActionText = string.IsNullOrWhiteSpace(reason) ? "mengarsipkan tiket" : $"mengarsipkan tiket ({reason})"
    });
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Ticket", "Info", GetActorName(u), t.TicketKey, string.IsNullOrWhiteSpace(reason) ? "Tiket diarsipkan" : $"Tiket diarsipkan ({reason})");
    return Results.Ok(t);
}).RequireAuthorization();

app.MapPost("/api/v1/tickets/{id:guid}/restore", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.archive")) return Results.Forbid();
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    t.IsArchived = false;
    t.ArchivedAtUtc = null;
    t.ArchivedByName = "";
    t.ArchiveReason = "";
    t.UpdatedAtUtc = DateTimeOffset.UtcNow;
    db.Activities.Add(new TicketActivity { TicketId = id, ActorName = GetActorName(u), ActionText = "memulihkan tiket dari arsip" });
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Ticket", "Info", GetActorName(u), t.TicketKey, "Tiket dipulihkan dari arsip");
    return Results.Ok(t);
}).RequireAuthorization();

app.MapDelete("/api/v1/tickets/{id:guid}/permanent", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.delete_permanent")) return Results.Forbid();

    var t = await db.Tickets.IgnoreQueryFilters().FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();
    if (!t.IsArchived)
        return Results.BadRequest(new { message = "Tiket harus diarsipkan terlebih dahulu sebelum dihapus permanen." });

    var allAttachments = await db.Attachments.IgnoreQueryFilters().Where(a => a.TicketId == id).ToListAsync();
    var candidatePaths = allAttachments.Select(a => a.StoragePath).Where(p => !string.IsNullOrWhiteSpace(p)).Distinct().ToList();

    var checklists = await db.Checklists.IgnoreQueryFilters().Where(c => c.TicketId == id).ToListAsync();
    var comments = await db.Comments.IgnoreQueryFilters().Where(c => c.TicketId == id).ToListAsync();
    var activities = await db.Activities.Where(a => a.TicketId == id).ToListAsync();

    db.Checklists.RemoveRange(checklists);
    db.Comments.RemoveRange(comments);
    db.Activities.RemoveRange(activities);
    db.Attachments.RemoveRange(allAttachments);
    db.Tickets.Remove(t);
    await db.SaveChangesAsync();

    foreach (var relPath in candidatePaths)
    {
        var stillReferenced = await db.Attachments.IgnoreQueryFilters().AnyAsync(a => !a.IsDeleted && a.StoragePath == relPath);
        if (!stillReferenced)
        {
            var fullPath = Path.Combine(AppContext.BaseDirectory, "uploads", "sha256", relPath);
            if (File.Exists(fullPath)) File.Delete(fullPath);
        }
    }

    await AddLogAsync(db, "Ticket", "Success", GetActorName(u), t.TicketKey, $"Tiket dan {candidatePaths.Count} lampiran dihapus permanen");
    return Results.Ok(new { deletedTicketId = id, cleanedFiles = candidatePaths.Count });
}).RequireAuthorization();

app.MapPost("/api/v1/tickets/{id:guid}/checklists", async (Guid id, ChecklistReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.edit")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Title)) return Results.BadRequest();
    var maxOrder = await db.Checklists.Where(c => c.TicketId == id).Select(c => (int?)c.SortOrder).MaxAsync() ?? 0;
    var item = new TicketChecklistItem { TicketId = id, Title = req.Title.Trim(), SortOrder = maxOrder + 1 };
    db.Checklists.Add(item);
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapPatch("/api/v1/checklists/{itemId:guid}/toggle", async (Guid itemId, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.edit")) return Results.Forbid();
    var item = await db.Checklists.FirstOrDefaultAsync(c => c.Id == itemId);
    if (item == null) return Results.NotFound();
    item.IsCompleted = !item.IsCompleted;
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapDelete("/api/v1/checklists/{itemId:guid}", async (Guid itemId, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.edit")) return Results.Forbid();
    var item = await db.Checklists.FirstOrDefaultAsync(c => c.Id == itemId);
    if (item == null) return Results.NotFound();
    item.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

app.MapPost("/api/v1/tickets/{id:guid}/comments", async (Guid id, CommentReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(req.Body)) return Results.BadRequest(new { message = "Komentar wajib diisi." });
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var access = await GetAccessAsync(u, db);
    var isClient = access.IsClientScope;
    if (isClient && GetClientId(u) != t.ClientId) return Results.Forbid();
    var isInternal = !isClient && access.Has("ticket.internal_note") && req.IsInternalNote;

    var comment = new TicketComment
    {
        TicketId = id,
        AuthorId = GetUserId(u),
        AuthorName = GetActorName(u),
        AuthorRole = u.FindFirstValue(ClaimTypes.Role) ?? "Support",
        IsInternalNote = isInternal,
        Body = req.Body.Trim()
    };
    db.Comments.Add(comment);
    if (isClient && t.WaitingSinceUtc.HasValue)
    {
        t.WaitingSinceUtc = DateTimeOffset.UtcNow;
        t.FollowUpStep = 0;
        db.Activities.Add(new TicketActivity { TicketId = id, ActorName = GetActorName(u), ActionText = "memberikan respon di Portal Client" });
    }
    await db.SaveChangesAsync();
    return Results.Ok(comment);
}).RequireAuthorization();

// --- TICKET ATTACHMENTS (Disk Dedup via SHA-256) ---
app.MapPost("/api/v1/tickets/{id:guid}/attachments", async (Guid id, HttpRequest req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope && GetClientId(u) != t.ClientId) return Results.Forbid();

    if (!req.HasFormContentType) return Results.BadRequest(new { message = "Multipart form required." });
    var form = await req.ReadFormAsync();
    if (form.Files.Count == 0) return Results.BadRequest(new { message = "Pilih minimal 1 file." });

    var maxMbSetting = await db.SystemSettings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "MaxAttachmentSizeMb");
    long maxBytes = (maxMbSetting != null && int.TryParse(maxMbSetting.Value, out var mb) ? mb : 5) * 1024L * 1024L;
    var maxVidSetting = await db.SystemSettings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "MaxVideoSizeMb");
    long maxVideoBytes = (maxVidSetting != null && int.TryParse(maxVidSetting.Value, out var vmb) ? vmb : 20) * 1024L * 1024L;

    var videoExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".mp4", ".webm" };
    var allowedExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".xlsx", ".xls", ".csv", ".txt", ".log", ".zip", ".mp4", ".webm" };

    var uploadsRoot = Path.Combine(AppContext.BaseDirectory, "uploads", "sha256");
    Directory.CreateDirectory(uploadsRoot);

    var added = new List<object>();
    foreach (var file in form.Files)
    {
        if (file.Length <= 0) continue;
        var ext = Path.GetExtension(file.FileName);
        if (string.IsNullOrEmpty(ext) || !allowedExts.Contains(ext))
            return Results.BadRequest(new { message = $"Ekstensi '{ext}' tidak diizinkan." });

        var limit = videoExts.Contains(ext) ? maxVideoBytes : maxBytes;
        if (file.Length > limit)
            return Results.BadRequest(new { message = $"File '{file.FileName}' melebihi batas {limit / (1024 * 1024)} MB." });

        await using var ms = new MemoryStream();
        await file.CopyToAsync(ms);
        var bytes = ms.ToArray();
        var hash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        var relPath = $"{hash}{ext.ToLowerInvariant()}";
        var fullPath = Path.Combine(uploadsRoot, relPath);

        if (!File.Exists(fullPath))
            await File.WriteAllBytesAsync(fullPath, bytes);

        var att = new TicketAttachment
        {
            TicketId = id,
            FileName = Path.GetFileName(file.FileName),
            ContentType = string.IsNullOrWhiteSpace(file.ContentType) ? "application/octet-stream" : file.ContentType,
            SizeBytes = file.Length,
            Sha256 = hash,
            StoragePath = relPath,
            UploadedByName = GetActorName(u)
        };
        db.Attachments.Add(att);
        added.Add(new { att.Id, att.FileName, att.ContentType, att.SizeBytes });
    }

    if (added.Count > 0)
    {
        db.Activities.Add(new TicketActivity { TicketId = id, ActorName = GetActorName(u), ActionText = $"mengunggah {added.Count} lampiran" });
        await db.SaveChangesAsync();
    }
    return Results.Ok(added);
}).RequireAuthorization();

app.MapGet("/api/v1/attachments/{attachmentId:guid}", async (Guid attachmentId, ClaimsPrincipal u, TicketDbContext db) =>
{
    var att = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(a => a.Id == attachmentId);
    if (att == null) return Results.NotFound();

    var t = await db.Tickets.AsNoTracking().FirstOrDefaultAsync(x => x.Id == att.TicketId);
    if (t == null) return Results.NotFound();
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope && GetClientId(u) != t.ClientId) return Results.Forbid();

    var fullPath = Path.Combine(AppContext.BaseDirectory, "uploads", "sha256", att.StoragePath);
    if (!File.Exists(fullPath)) return Results.NotFound();

    var inline = att.ContentType.StartsWith("image/") || att.ContentType.StartsWith("video/") || att.ContentType == "application/pdf";
    return Results.File(fullPath, att.ContentType, fileDownloadName: inline ? null : att.FileName, enableRangeProcessing: true);
}).RequireAuthorization();

app.MapDelete("/api/v1/attachments/{attachmentId:guid}", async (Guid attachmentId, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("ticket.attachment_delete")) return Results.Forbid();
    var att = await db.Attachments.FirstOrDefaultAsync(a => a.Id == attachmentId);
    if (att == null) return Results.NotFound();

    att.IsDeleted = true;
    await db.SaveChangesAsync();

    var stillReferenced = await db.Attachments.AnyAsync(a => a.StoragePath == att.StoragePath);
    if (!stillReferenced)
    {
        var fullPath = Path.Combine(AppContext.BaseDirectory, "uploads", "sha256", att.StoragePath);
        if (File.Exists(fullPath)) File.Delete(fullPath);
    }
    return Results.Ok();
}).RequireAuthorization();

app.MapFallbackToFile("index.html");

app.Run();

public sealed record LoginReq(string Username, string Password);
public sealed record StageReq(string Name, string? Description, string ColorHex, int SortOrder, bool IsDefaultInbox, bool IsClosedStage);
public sealed record PriorityReq(string Name, string ColorHex, int SlaHours);
public sealed record CategoryReq(string Name, string ColorHex);
public sealed record ClientReq(string Code, string Name, string ContactPerson, string ContactEmail, string? ContactWhatsApp, bool IsActive = true, ProjectPic[]? Pics = null);
public sealed record UserReq(string Username, string Password, string FullName, string Email, string? WhatsApp, string Role, Guid? ClientId, bool SyncToClient = true);
public sealed record UpdateUserReq(string? Password, string FullName, string Email, string? WhatsApp, string Role, Guid? ClientId, bool IsActive, bool SyncToClient = true);
public sealed record CreateTicketReq(Guid ClientId, Guid? StageId, Guid PriorityId, Guid? CategoryId, Guid? AssigneeId, string Title, string Description, DateTimeOffset? DueDateUtc, string? ReporterName, string? ReporterEmail, string? ReporterWhatsApp);
public sealed record UpdateTicketReq(string Title, string Description, Guid StageId, Guid PriorityId, Guid? CategoryId, Guid? AssigneeId, DateTimeOffset? DueDateUtc);
public sealed record MoveTicketReq(Guid StageId, int Position);
public sealed record ChecklistReq(string Title);
public sealed record CommentReq(string Body, bool IsInternalNote);
public sealed record NotificationConfigReq(
    bool EmailEnabled,
    string? SmtpHost,
    int SmtpPort,
    bool SmtpUseSsl,
    string? SmtpUser,
    string? SmtpPassword,
    string? SmtpFromName,
    string? SmtpFromEmail,
    bool WaEnabled,
    string? WaProvider,
    string? WaBaseUrl,
    string? WaApiKey,
    string? WaSenderNumber);
public sealed record TestEmailReq(string ToEmail);
public sealed record TestWaReq(string ToNumber);
public sealed record ArchiveTicketReq(string? Reason);
public sealed record RoleReq(string Name, string? Description, bool IsClientScope, string[]? Permissions);
public sealed record UserAccess(string Role, bool IsClientScope, HashSet<string> Permissions)
{
    public bool Has(string perm) => Permissions.Contains(perm);
}
public sealed record FollowUpConfigReq(int IntervalHours);
public sealed record AttachmentConfigReq(int MaxSizeMb, int MaxVideoSizeMb = 20);
public sealed record FollowUpActionReq(string? Message);
