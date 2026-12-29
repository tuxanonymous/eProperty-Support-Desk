using System.Security.Claims;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using MimeKit.Utils;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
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
QuestPDF.Settings.License = LicenseType.Community;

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

static string GenerateBase32Secret(int byteLength = 20)
{
    const string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    var bytes = RandomNumberGenerator.GetBytes(byteLength);
    var sb = new System.Text.StringBuilder();
    int buffer = bytes[0], next = 1, bitsLeft = 8;
    while (bitsLeft > 0 || next < bytes.Length)
    {
        if (bitsLeft < 5)
        {
            if (next < bytes.Length) { buffer <<= 8; buffer |= bytes[next++] & 0xff; bitsLeft += 8; }
            else { int pad = 5 - bitsLeft; buffer <<= pad; bitsLeft += pad; }
        }
        int idx = 0x1f & (buffer >> (bitsLeft - 5));
        bitsLeft -= 5;
        sb.Append(alphabet[idx]);
    }
    return sb.ToString();
}

static byte[] Base32Decode(string input)
{
    const string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    var clean = input.Trim().TrimEnd('=').ToUpperInvariant();
    var bytes = new List<byte>();
    int buffer = 0, bitsLeft = 0;
    foreach (var c in clean)
    {
        int val = alphabet.IndexOf(c);
        if (val < 0) continue;
        buffer = (buffer << 5) | val;
        bitsLeft += 5;
        if (bitsLeft >= 8) { bytes.Add((byte)((buffer >> (bitsLeft - 8)) & 0xff)); bitsLeft -= 8; }
    }
    return [.. bytes];
}

static bool VerifyTotp(string base32Secret, string? code, int window = 1)
{
    if (string.IsNullOrWhiteSpace(base32Secret) || string.IsNullOrWhiteSpace(code)) return false;
    var cleanCode = new string(code.Where(char.IsDigit).ToArray());
    if (cleanCode.Length != 6) return false;
    var key = Base32Decode(base32Secret);
    if (key.Length == 0) return false;
    var step = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30;
    for (long offset = -window; offset <= window; offset++)
    {
        var counter = BitConverter.GetBytes(step + offset);
        if (BitConverter.IsLittleEndian) Array.Reverse(counter);
        using var hmac = new HMACSHA1(key);
        var hash = hmac.ComputeHash(counter);
        int pos = hash[^1] & 0x0f;
        int binary = ((hash[pos] & 0x7f) << 24) | ((hash[pos + 1] & 0xff) << 16) | ((hash[pos + 2] & 0xff) << 8) | (hash[pos + 3] & 0xff);
        var otp = (binary % 1_000_000).ToString("D6");
        if (otp == cleanCode) return true;
    }
    return false;
}

static string BuildOtpAuthUri(string username, string secret)
    => $"otpauth://totp/eProperty%20Support%20Desk:{Uri.EscapeDataString(username)}?secret={secret}&issuer=eProperty%20Support%20Desk";

static bool IsStrongPassword(string p)
    => p.Length >= 8 && p.Any(char.IsUpper) && p.Any(char.IsLower) && p.Any(char.IsDigit) && p.Any(c => !char.IsLetterOrDigit(c));

static string BuildEmailShellHtml(string title, string badgeText, string bodyHtml, int maxWidth = 560) => $$"""
<!doctype html>
<html lang="id">
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:{{maxWidth}}px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 12px rgba(15,23,42,0.06);">
          <tr>
            <td style="background:#0f172a;padding:24px 28px;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <div style="font-size:18px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;">eProperty <span style="color:#38bdf8;">Support Desk</span></div>
                    <div style="font-size:12px;color:#94a3b8;margin-top:2px;">{{System.Net.WebUtility.HtmlEncode(title)}}</div>
                  </td>
                  <td align="right">
                    <span style="display:inline-block;background:#1e293b;color:#38bdf8;font-size:11px;font-weight:600;padding:5px 10px;border-radius:999px;border:1px solid #334155;">{{System.Net.WebUtility.HtmlEncode(badgeText)}}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              {{bodyHtml}}
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:16px 28px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
              Email ini dikirim otomatis oleh sistem <strong>eProperty Support Desk</strong>. Mohon tidak membalas langsung ke email ini jika tidak diperlukan.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
""";

static string BuildActivationEmailHtml(string fullName, string username, string role, string activateUrl)
{
    var safeName = System.Net.WebUtility.HtmlEncode(fullName);
    var safeUser = System.Net.WebUtility.HtmlEncode(username);
    var safeRole = System.Net.WebUtility.HtmlEncode(role);
    var safeUrl = System.Net.WebUtility.HtmlEncode(activateUrl);
    return BuildEmailShellHtml("Aktivasi Akun", "Konfirmasi Email", $$"""
      <p style="margin:0 0 14px;font-size:15px;line-height:1.6;">Halo <strong>{{safeName}}</strong>,</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
        Akun Anda di <strong>eProperty Support Desk</strong> telah dibuat. Silakan konfirmasi alamat email Anda (Anda juga dapat mengaktifkan <strong>MFA</strong> secara opsional) agar dapat login.
      </p>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin-bottom:22px;">
        <tr>
          <td style="padding:14px 16px;font-size:13px;line-height:1.7;">
            <div><span style="color:#64748b;">Username:</span> <strong style="font-family:monospace;color:#0f172a;">{{safeUser}}</strong></div>
            <div><span style="color:#64748b;">Role:</span> <strong style="color:#0f172a;">{{safeRole}}</strong></div>
            <div><span style="color:#64748b;">Masa Berlaku Link:</span> <strong style="color:#d97706;">24 Jam</strong></div>
          </td>
        </tr>
      </table>
      <table cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
        <tr>
          <td style="background:#2563eb;border-radius:10px;">
            <a href="{{safeUrl}}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">
              Konfirmasi &amp; Aktivasi Akun
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0 0 6px;font-size:12px;color:#64748b;">Jika tombol di atas tidak berfungsi, salin dan buka tautan berikut di browser:</p>
      <p style="margin:0;font-size:11px;word-break:break-all;color:#2563eb;">{{safeUrl}}</p>
    """);
}

static async Task<(bool Ok, string Message)> SendSmtpEmailAsync(
    TicketDbContext db,
    string actor,
    string toEmail,
    string subject,
    string body,
    bool requireEnabled = false,
    string? htmlBody = null,
    IEnumerable<(string FileName, string ContentType, byte[] Data)>? attachments = null)
{
    var dict = await db.SystemSettings.AsNoTracking().ToDictionaryAsync(x => x.Key, x => x.Value);
    if (requireEnabled && dict.GetValueOrDefault("EmailEnabled", "false") != "true")
        return (false, "Email Server (SMTP) belum diaktifkan.");

    var host = dict.GetValueOrDefault("SmtpHost", "");
    if (string.IsNullOrWhiteSpace(host))
        return (false, "SMTP Host belum diisi.");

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
        msg.To.Add(MailboxAddress.Parse(toEmail.Trim()));
        msg.Subject = subject;
        var builder = new BodyBuilder { TextBody = body };
        if (!string.IsNullOrWhiteSpace(htmlBody)) builder.HtmlBody = htmlBody;
        if (attachments != null)
        {
            foreach (var att in attachments)
                builder.Attachments.Add(att.FileName, att.Data, ContentType.Parse(att.ContentType));
        }
        msg.Body = builder.ToMessageBody();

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

        await AddLogAsync(db, "Email", "Success", actor, toEmail.Trim(), $"Email terkirim ({host}:{port}, From: {fromEmail}) — Server: {smtpResponse}");
        return (true, smtpResponse);
    }
    catch (Exception ex)
    {
        await AddLogAsync(db, "Email", "Error", actor, toEmail.Trim(), $"Gagal kirim email ({host}:{port}): {ex.Message}");
        return (false, ex.Message);
    }
}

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

    if (!user.EmailConfirmed)
    {
        await AddLogAsync(db, "Auth", "Error", user.FullName, user.Username, "Login ditolak: email belum dikonfirmasi");
        return Results.Json(new { requiresEmailConfirm = true, message = "Email akun belum dikonfirmasi. Cek email aktivasi Anda atau minta Super User mengirim ulang." }, statusCode: 403);
    }

    if (user.MfaEnabled && !string.IsNullOrWhiteSpace(user.MfaSecret))
    {
        if (string.IsNullOrWhiteSpace(req.TotpCode))
            return Results.Ok(new { requiresMfa = true, message = "Masukkan kode 6 digit dari Authenticator App." });

        if (!VerifyTotp(user.MfaSecret, req.TotpCode))
        {
            await AddLogAsync(db, "Auth", "Error", user.FullName, user.Username, "Verifikasi MFA gagal (kode tidak valid)");
            return Results.Json(new { message = "Kode MFA tidak valid atau sudah kedaluwarsa." }, statusCode: 401);
        }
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
    await AddLogAsync(db, "Auth", "Info", user.FullName, user.Username, $"Login berhasil (Role: {user.Role}{(user.MfaEnabled ? ", MFA" : "")})");
    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Role, isClientScope, permissions = perms, user.ClientId, user.MfaEnabled });
}).AllowAnonymous();

app.MapGet("/api/v1/auth/activate-info", async (string token, TicketDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(token)) return Results.BadRequest(new { message = "Token tidak valid." });
    var user = await db.Users.FirstOrDefaultAsync(u => u.EmailConfirmToken == token.Trim() && u.IsActive);
    if (user == null || !user.EmailConfirmExpiresUtc.HasValue || user.EmailConfirmExpiresUtc.Value < DateTimeOffset.UtcNow)
        return Results.BadRequest(new { message = "Link aktivasi tidak ditemukan atau sudah kedaluwarsa." });

    if (string.IsNullOrWhiteSpace(user.MfaSecret))
    {
        user.MfaSecret = GenerateBase32Secret();
        await db.SaveChangesAsync();
    }

    return Results.Ok(new
    {
        user.Username,
        user.FullName,
        user.Email,
        user.EmailConfirmed,
        user.MfaEnabled,
        mfaSecret = user.MfaSecret,
        otpAuthUri = BuildOtpAuthUri(user.Username, user.MfaSecret)
    });
}).AllowAnonymous();

app.MapPost("/api/v1/auth/activate", async (ActivateAccountReq req, TicketDbContext db, IPasswordHasher<UserAccount> hasher) =>
{
    if (string.IsNullOrWhiteSpace(req.Token)) return Results.BadRequest(new { message = "Token wajib diisi." });
    var user = await db.Users.FirstOrDefaultAsync(u => u.EmailConfirmToken == req.Token.Trim() && u.IsActive);
    if (user == null || !user.EmailConfirmExpiresUtc.HasValue || user.EmailConfirmExpiresUtc.Value < DateTimeOffset.UtcNow)
        return Results.BadRequest(new { message = "Link aktivasi tidak valid atau sudah kedaluwarsa." });

    if (req.EnableMfa)
    {
        if (string.IsNullOrWhiteSpace(user.MfaSecret))
            return Results.BadRequest(new { message = "Secret MFA belum dibuat. Muat ulang halaman aktivasi." });

        if (!VerifyTotp(user.MfaSecret, req.TotpCode ?? ""))
            return Results.BadRequest(new { message = "Kode 6 digit Authenticator tidak valid. Pastikan waktu perangkat sinkron." });
    }

    if (!string.IsNullOrWhiteSpace(req.NewPassword))
    {
        if (!IsStrongPassword(req.NewPassword))
            return Results.BadRequest(new { message = "Password baru minimal 8 karakter dan wajib mengandung huruf besar, huruf kecil, angka, serta simbol." });
        user.PasswordHash = hasher.HashPassword(user, req.NewPassword);
    }

    user.EmailConfirmed = true;
    user.EmailConfirmToken = null;
    user.EmailConfirmExpiresUtc = null;
    user.MfaEnabled = req.EnableMfa;
    if (!req.EnableMfa) user.MfaSecret = null;
    user.UpdatedAtUtc = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();

    var logMsg = req.EnableMfa ? "Email dikonfirmasi dan MFA TOTP diaktifkan" : "Email dikonfirmasi (tanpa MFA)";
    await AddLogAsync(db, "Auth", "Success", user.FullName, user.Username, logMsg);
    return Results.Ok(new
    {
        message = req.EnableMfa
            ? "Akun berhasil dikonfirmasi dan MFA aktif! Silakan login."
            : "Email berhasil dikonfirmasi! Silakan login.",
        mfaEnabled = user.MfaEnabled
    });
}).AllowAnonymous();

app.MapPost("/api/v1/auth/mfa/setup", async (ClaimsPrincipal principal, TicketDbContext db) =>
{
    var uid = GetUserId(principal);
    var user = await db.Users.FirstOrDefaultAsync(u => u.Id == uid && u.IsActive);
    if (user == null) return Results.Unauthorized();
    if (!user.MfaEnabled || string.IsNullOrWhiteSpace(user.MfaSecret))
    {
        user.MfaSecret = GenerateBase32Secret();
        await db.SaveChangesAsync();
    }
    return Results.Ok(new { user.MfaEnabled, mfaSecret = user.MfaSecret, otpAuthUri = BuildOtpAuthUri(user.Username, user.MfaSecret) });
}).RequireAuthorization();

app.MapPost("/api/v1/auth/mfa/enable", async (TotpVerifyReq req, ClaimsPrincipal principal, TicketDbContext db) =>
{
    var uid = GetUserId(principal);
    var user = await db.Users.FirstOrDefaultAsync(u => u.Id == uid && u.IsActive);
    if (user == null) return Results.Unauthorized();
    if (string.IsNullOrWhiteSpace(user.MfaSecret) || !VerifyTotp(user.MfaSecret, req.TotpCode))
        return Results.BadRequest(new { message = "Kode 6 digit Authenticator tidak valid." });

    user.MfaEnabled = true;
    user.UpdatedAtUtc = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Auth", "Success", user.FullName, user.Username, "MFA TOTP diaktifkan oleh user");
    return Results.Ok(new { mfaEnabled = true });
}).RequireAuthorization();

app.MapPost("/api/v1/auth/mfa/disable", async (TotpVerifyReq req, ClaimsPrincipal principal, TicketDbContext db) =>
{
    var uid = GetUserId(principal);
    var user = await db.Users.FirstOrDefaultAsync(u => u.Id == uid && u.IsActive);
    if (user == null) return Results.Unauthorized();
    if (user.MfaEnabled && !VerifyTotp(user.MfaSecret ?? "", req.TotpCode))
        return Results.BadRequest(new { message = "Kode 6 digit Authenticator tidak valid." });

    user.MfaEnabled = false;
    user.MfaSecret = null;
    user.UpdatedAtUtc = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Auth", "Info", user.FullName, user.Username, "MFA TOTP dinonaktifkan oleh user");
    return Results.Ok(new { mfaEnabled = false });
}).RequireAuthorization();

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

    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Email, user.Role, isClientScope, permissions = perms, user.ClientId, clientName, user.MfaEnabled });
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
    var pubUrlSetting = await db.SystemSettings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == "PublicBaseUrl");
    string publicBaseUrl = pubUrlSetting?.Value ?? "";

    return Results.Ok(new { stages, priorities, categories, assignees, followUpIntervalHours, maxAttachmentSizeMb, maxVideoSizeMb, publicBaseUrl });
}).RequireAuthorization();

app.MapPut("/api/v1/config/public-url", async (PublicUrlReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("config.manage")) return Results.Forbid();
    var val = (req.PublicBaseUrl ?? "").Trim().TrimEnd('/');
    var item = await db.SystemSettings.FirstOrDefaultAsync(x => x.Key == "PublicBaseUrl");
    if (item == null) db.SystemSettings.Add(new SystemSetting { Key = "PublicBaseUrl", Value = val, Description = "Base URL publik (domain/IP) untuk Backup Agent & Email Aktivasi" });
    else item.Value = val;
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Config", "Info", GetActorName(u), "PublicBaseUrl", string.IsNullOrEmpty(val) ? "Dikosongkan (pakai host request)" : val);
    return Results.Ok(new { publicBaseUrl = val });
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

    var testHtml = BuildEmailShellHtml("Test Koneksi SMTP", "SMTP OK", $"""
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Halo,</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
        Ini adalah email percobaan dari <strong>eProperty TicketDesk</strong> pada <strong>{DateTimeOffset.Now:dd/MM/yyyy HH:mm}</strong>.
      </p>
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:10px;padding:12px 14px;font-size:13px;font-weight:600;">
        Konfigurasi SMTP server Anda berhasil terhubung dan siap mengirim notifikasi.
      </div>
    """);

    var (ok, msg) = await SendSmtpEmailAsync(
        db,
        GetActorName(u),
        req.ToEmail.Trim(),
        "[eProperty TicketDesk] Test Koneksi SMTP",
        $"Halo,\n\nIni adalah email percobaan dari eProperty TicketDesk pada {DateTimeOffset.Now:dd/MM/yyyy HH:mm}.\nKonfigurasi SMTP Anda berhasil terhubung.",
        htmlBody: testHtml);

    return ok
        ? Results.Ok(new { message = $"Email percobaan diterima SMTP server ({msg}) untuk {req.ToEmail.Trim()}" })
        : Results.BadRequest(new { message = $"Gagal kirim email: {msg}" });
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
                          usr.IsActive,
                          usr.EmailConfirmed,
                          usr.MfaEnabled
                      }).ToListAsync();
    return Results.Ok(list);
}).RequireAuthorization();

app.MapPost("/api/v1/users", async (UserReq req, ClaimsPrincipal u, TicketDbContext db, IPasswordHasher<UserAccount> hasher, HttpContext http) =>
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

    var email = req.Email?.Trim() ?? "";
    var emailEnabled = await db.SystemSettings.AsNoTracking().AnyAsync(s => s.Key == "EmailEnabled" && s.Value == "true");
    var shouldSendConfirm = emailEnabled && !string.IsNullOrWhiteSpace(email);

    var user = new UserAccount
    {
        Username = req.Username.Trim(),
        FullName = string.IsNullOrWhiteSpace(req.FullName) ? req.Username.Trim() : req.FullName.Trim(),
        Email = email,
        WhatsApp = req.WhatsApp?.Trim() ?? "",
        Role = resolvedRole,
        ClientId = isClientRole ? req.ClientId : null,
        IsActive = true,
        EmailConfirmed = !shouldSendConfirm,
        EmailConfirmToken = shouldSendConfirm ? Convert.ToHexString(RandomNumberGenerator.GetBytes(24)) : null,
        EmailConfirmExpiresUtc = shouldSendConfirm ? DateTimeOffset.UtcNow.AddHours(24) : null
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

    bool emailSent = false;
    string? emailError = null;
    if (shouldSendConfirm)
    {
        var pubUrl = await db.SystemSettings.AsNoTracking().Where(s => s.Key == "PublicBaseUrl").Select(s => s.Value).FirstOrDefaultAsync();
        var baseUrl = !string.IsNullOrWhiteSpace(pubUrl) ? pubUrl.TrimEnd('/') : $"{http.Request.Scheme}://{http.Request.Host}";
        var activateUrl = $"{baseUrl}/activate?token={user.EmailConfirmToken}";
        var body = $"Halo {user.FullName},\n\nAkun eProperty TicketDesk Anda telah dibuat:\n- Username: {user.Username}\n- Role: {user.Role}\n\nSilakan klik tautan berikut untuk mengonfirmasi email dan mengaktifkan MFA (berlaku 24 jam):\n{activateUrl}\n\nTerima kasih,\neProperty Support Desk";
        var html = BuildActivationEmailHtml(user.FullName, user.Username, user.Role, activateUrl);
        var (ok, msg) = await SendSmtpEmailAsync(db, GetActorName(u), user.Email, "[eProperty TicketDesk] Aktivasi Akun & Setup MFA", body, htmlBody: html);
        emailSent = ok;
        if (!ok) emailError = msg;
    }

    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Role, emailSent, emailError });
}).RequireAuthorization();

app.MapPost("/api/v1/users/{id:guid}/resend-confirmation", async (Guid id, ClaimsPrincipal u, TicketDbContext db, HttpContext http) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("user.manage")) return Results.Forbid();
    var user = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
    if (user == null) return Results.NotFound();
    if (string.IsNullOrWhiteSpace(user.Email))
        return Results.BadRequest(new { message = "User belum memiliki alamat email." });

    user.EmailConfirmToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
    user.EmailConfirmExpiresUtc = DateTimeOffset.UtcNow.AddHours(24);
    await db.SaveChangesAsync();

    var pubUrl = await db.SystemSettings.AsNoTracking().Where(s => s.Key == "PublicBaseUrl").Select(s => s.Value).FirstOrDefaultAsync();
    var baseUrl = !string.IsNullOrWhiteSpace(pubUrl) ? pubUrl.TrimEnd('/') : $"{http.Request.Scheme}://{http.Request.Host}";
    var activateUrl = $"{baseUrl}/activate?token={user.EmailConfirmToken}";
    var body = $"Halo {user.FullName},\n\nSilakan klik tautan berikut untuk mengonfirmasi email dan setup MFA akun Anda (berlaku 24 jam):\n{activateUrl}\n\nUsername: {user.Username}\n\nTerima kasih,\neProperty Support Desk";
    var html = BuildActivationEmailHtml(user.FullName, user.Username, user.Role, activateUrl);
    var (ok, msg) = await SendSmtpEmailAsync(db, GetActorName(u), user.Email, "[eProperty TicketDesk] Aktivasi Akun & Setup MFA", body, requireEnabled: true, htmlBody: html);
    return ok ? Results.Ok(new { message = $"Email aktivasi dikirim ke {user.Email}" }) : Results.BadRequest(new { message = msg });
}).RequireAuthorization();

app.MapPost("/api/v1/users/{id:guid}/reset-mfa", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.Has("user.manage")) return Results.Forbid();
    var user = await db.Users.FirstOrDefaultAsync(x => x.Id == id);
    if (user == null) return Results.NotFound();
    user.MfaEnabled = false;
    user.MfaSecret = null;
    user.UpdatedAtUtc = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Auth", "Info", GetActorName(u), user.Username, "MFA di-reset oleh admin");
    return Results.Ok(new { message = $"MFA untuk {user.Username} telah di-reset." });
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

// --- DASHBOARD & MONTHLY REPORT ---
static (int Year, int Month) ParseYearMonth(string? monthStr)
{
    if (!string.IsNullOrWhiteSpace(monthStr) &&
        DateTime.TryParseExact(monthStr.Trim() + "-01", "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var dt))
        return (dt.Year, dt.Month);
    var now = DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(7));
    return (now.Year, now.Month);
}

app.MapGet("/api/v1/dashboard", async (string? month, Guid? clientId, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.IsClientScope && !access.Has("dashboard.view")) return Results.Forbid();

    var (year, m) = ParseYearMonth(month);
    var startUtc = new DateTimeOffset(year, m, 1, 0, 0, 0, TimeSpan.FromHours(7)).ToUniversalTime();
    var endUtc = startUtc.AddMonths(1);
    var nowUtc = DateTimeOffset.UtcNow;

    var q = db.Tickets.AsNoTracking().Where(t => !t.IsArchived);
    if (access.IsClientScope)
    {
        var cid = GetClientId(u);
        q = cid.HasValue ? q.Where(t => t.ClientId == cid.Value) : q.Where(_ => false);
    }
    else if (clientId.HasValue)
    {
        q = q.Where(t => t.ClientId == clientId.Value);
    }

    var allActiveScopeTickets = await q.ToListAsync();
    var periodTickets = allActiveScopeTickets.Where(t => t.CreatedAtUtc >= startUtc && t.CreatedAtUtc < endUtc).ToList();

    var stages = await db.BoardStages.AsNoTracking().OrderBy(s => s.SortOrder).ToListAsync();
    var priorities = await db.Priorities.AsNoTracking().OrderBy(p => p.SortOrder).ToListAsync();
    var categories = await db.Categories.AsNoTracking().ToDictionaryAsync(c => c.Id);
    var users = await db.Users.AsNoTracking().ToDictionaryAsync(x => x.Id, x => x.FullName);
    var clients = await db.Clients.AsNoTracking().ToDictionaryAsync(x => x.Id, x => x.Name);

    var stageMap = stages.ToDictionary(s => s.Id);
    var prioMap = priorities.ToDictionary(p => p.Id);

    bool IsClosed(Ticket t) => stageMap.TryGetValue(t.StageId, out var st) && st.IsClosedStage;
    bool IsWaiting(Ticket t) => stageMap.TryGetValue(t.StageId, out var st) && st.IsWaitingClientStage;
    bool IsCanceled(Ticket t) => stageMap.TryGetValue(t.StageId, out var st) && st.Name.Contains("Cancel", StringComparison.OrdinalIgnoreCase);

    var openTickets = allActiveScopeTickets.Where(t => !IsClosed(t)).ToList();
    var overdueTickets = openTickets
        .Where(t => t.DueDateUtc.HasValue && t.DueDateUtc.Value < nowUtc)
        .OrderBy(t => t.DueDateUtc)
        .Take(10)
        .Select(t =>
        {
            stageMap.TryGetValue(t.StageId, out var st);
            prioMap.TryGetValue(t.PriorityId, out var pr);
            return new
            {
                t.Id,
                t.TicketKey,
                t.Title,
                clientName = clients.GetValueOrDefault(t.ClientId, "-"),
                stageName = st?.Name ?? "-",
                priorityName = pr?.Name ?? "-",
                priorityColor = pr?.ColorHex ?? "#64748b",
                assigneeName = t.AssigneeId.HasValue ? users.GetValueOrDefault(t.AssigneeId.Value, "-") : "Unassigned",
                t.DueDateUtc,
                overdueHours = Math.Round((nowUtc - t.DueDateUtc!.Value).TotalHours, 1)
            };
        }).ToList();

    var closedInPeriod = periodTickets.Where(t => IsClosed(t) && !IsCanceled(t)).ToList();
    var slaEvaluated = periodTickets.Where(t => t.DueDateUtc.HasValue && !IsCanceled(t)).ToList();
    var slaOnTimeCount = slaEvaluated.Count(t =>
        t.ResolvedAtUtc.HasValue ? t.ResolvedAtUtc.Value <= t.DueDateUtc!.Value : nowUtc <= t.DueDateUtc!.Value);
    double slaCompliancePct = slaEvaluated.Count > 0 ? Math.Round(100.0 * slaOnTimeCount / slaEvaluated.Count, 1) : 100.0;

    var avgResolveHours = closedInPeriod.Where(t => t.ResolvedAtUtc.HasValue).Select(t => (t.ResolvedAtUtc!.Value - t.CreatedAtUtc).TotalHours).ToList();

    var stageBreakdown = stages.Select(s => new
    {
        s.Id,
        s.Name,
        s.ColorHex,
        s.IsClosedStage,
        count = allActiveScopeTickets.Count(t => t.StageId == s.Id)
    }).ToList();

    var priorityBreakdown = priorities.Select(p => new
    {
        p.Id,
        p.Name,
        p.ColorHex,
        count = periodTickets.Count(t => t.PriorityId == p.Id)
    }).ToList();

    var topCategories = periodTickets
        .GroupBy(t => t.CategoryId)
        .Select(g =>
        {
            var cat = g.Key.HasValue && categories.TryGetValue(g.Key.Value, out var c) ? c : null;
            return new { name = cat?.Name ?? "Tanpa Kategori", colorHex = cat?.ColorHex ?? "#64748b", count = g.Count() };
        })
        .OrderByDescending(x => x.count)
        .Take(8)
        .ToList();

    var picWorkload = allActiveScopeTickets
        .Where(t => t.AssigneeId.HasValue)
        .GroupBy(t => t.AssigneeId!.Value)
        .Select(g => new
        {
            assigneeId = g.Key,
            assigneeName = users.GetValueOrDefault(g.Key, "Unknown"),
            openCount = g.Count(t => !IsClosed(t)),
            closedPeriodCount = g.Count(t => t.CreatedAtUtc >= startUtc && t.CreatedAtUtc < endUtc && IsClosed(t) && !IsCanceled(t)),
            overdueCount = g.Count(t => !IsClosed(t) && t.DueDateUtc.HasValue && t.DueDateUtc.Value < nowUtc)
        })
        .OrderByDescending(x => x.openCount)
        .ThenByDescending(x => x.closedPeriodCount)
        .ToList();

    var daysInMonth = DateTime.DaysInMonth(year, m);
    var tzOffset = TimeSpan.FromHours(7);
    var dailyTrend = Enumerable.Range(1, daysInMonth).Select(day =>
    {
        var dayLabel = $"{day:D2}";
        var created = periodTickets.Count(t => t.CreatedAtUtc.ToOffset(tzOffset).Day == day);
        var closed = allActiveScopeTickets.Count(t =>
            t.ResolvedAtUtc.HasValue &&
            !IsCanceled(t) &&
            IsClosed(t) &&
            t.ResolvedAtUtc.Value.ToOffset(tzOffset).Year == year &&
            t.ResolvedAtUtc.Value.ToOffset(tzOffset).Month == m &&
            t.ResolvedAtUtc.Value.ToOffset(tzOffset).Day == day);
        return new { day = dayLabel, created, closed };
    }).ToList();

    return Results.Ok(new
    {
        month = $"{year:D4}-{m:D2}",
        summary = new
        {
            totalPeriod = periodTickets.Count,
            closedPeriod = closedInPeriod.Count,
            canceledPeriod = periodTickets.Count(IsCanceled),
            openTotal = openTickets.Count,
            waitingClientTotal = openTickets.Count(IsWaiting),
            overdueTotal = openTickets.Count(t => t.DueDateUtc.HasValue && t.DueDateUtc.Value < nowUtc),
            slaCompliancePct,
            avgResolutionHours = avgResolveHours.Count > 0 ? Math.Round(avgResolveHours.Average(), 1) : 0
        },
        dailyTrend,
        stageBreakdown,
        priorityBreakdown,
        topCategories,
        picWorkload,
        overdueTickets
    });
}).RequireAuthorization();

static async Task<MonthlyReportResult?> BuildMonthlyReportAsync(TicketDbContext db, Guid clientId, string? monthStr)
{
    var client = await db.Clients.AsNoTracking().FirstOrDefaultAsync(c => c.Id == clientId);
    if (client == null) return null;

    var (year, m) = ParseYearMonth(monthStr);
    var startUtc = new DateTimeOffset(year, m, 1, 0, 0, 0, TimeSpan.FromHours(7)).ToUniversalTime();
    var endUtc = startUtc.AddMonths(1);
    var nowUtc = DateTimeOffset.UtcNow;

    var tickets = await db.Tickets.AsNoTracking()
        .Where(t => !t.IsArchived && t.ClientId == clientId && t.CreatedAtUtc >= startUtc && t.CreatedAtUtc < endUtc)
        .OrderByDescending(t => t.CreatedAtUtc)
        .ToListAsync();

    var stages = await db.BoardStages.AsNoTracking().ToDictionaryAsync(s => s.Id);
    var priorities = await db.Priorities.AsNoTracking().ToDictionaryAsync(p => p.Id);
    var categories = await db.Categories.AsNoTracking().ToDictionaryAsync(c => c.Id);
    var users = await db.Users.AsNoTracking().ToDictionaryAsync(u => u.Id, u => u.FullName);

    var rows = tickets.Select(t =>
    {
        stages.TryGetValue(t.StageId, out var st);
        priorities.TryGetValue(t.PriorityId, out var pr);
        var cat = t.CategoryId.HasValue && categories.TryGetValue(t.CategoryId.Value, out var cVal) ? cVal : null;
        var isClosed = st?.IsClosedStage == true;
        var isCanceled = st?.Name.Contains("Cancel", StringComparison.OrdinalIgnoreCase) == true;
        var slaStatus = isCanceled ? "Canceled"
            : !t.DueDateUtc.HasValue ? "N/A"
            : (t.ResolvedAtUtc.HasValue ? t.ResolvedAtUtc.Value <= t.DueDateUtc.Value : nowUtc <= t.DueDateUtc.Value) ? "On Time"
            : "Overdue";

        return new MonthlyReportRow(
            t.TicketKey,
            t.Title,
            cat?.Name ?? "-",
            pr?.Name ?? "-",
            pr?.ColorHex ?? "#64748b",
            st?.Name ?? "-",
            st?.ColorHex ?? "#64748b",
            isClosed,
            isCanceled,
            t.AssigneeId.HasValue ? users.GetValueOrDefault(t.AssigneeId.Value, "-") : "Unassigned",
            t.ReporterName,
            t.CreatedAtUtc,
            t.ResolvedAtUtc,
            slaStatus
        );
    }).ToList();

    var closedCount = rows.Count(r => r.IsClosed && !r.IsCanceled);
    var canceledCount = rows.Count(r => r.IsCanceled);
    var openCount = rows.Count(r => !r.IsClosed);
    var slaRows = rows.Where(r => r.SlaStatus is "On Time" or "Overdue").ToList();
    var onTimeCount = slaRows.Count(r => r.SlaStatus == "On Time");
    var slaPct = slaRows.Count > 0 ? Math.Round(100.0 * onTimeCount / slaRows.Count, 1) : 100.0;
    var resolvedHours = rows.Where(r => r.ResolvedAtUtc.HasValue && !r.IsCanceled).Select(r => (r.ResolvedAtUtc!.Value - r.CreatedAtUtc).TotalHours).ToList();
    var avgHours = resolvedHours.Count > 0 ? Math.Round(resolvedHours.Average(), 1) : 0;

    var byCategory = rows.GroupBy(r => r.CategoryName)
        .Select(g => new NameCount(g.Key, g.Count()))
        .OrderByDescending(x => x.Count)
        .ToList();

    var periodLabel = new DateTime(year, m, 1).ToString("MMMM yyyy", new System.Globalization.CultureInfo("id-ID"));
    return new MonthlyReportResult(
        client.Id,
        client.Code,
        client.Name,
        ResolvePics(client),
        $"{year:D4}-{m:D2}",
        periodLabel,
        rows.Count,
        closedCount,
        openCount,
        canceledCount,
        slaPct,
        avgHours,
        byCategory,
        rows
    );
}

app.MapGet("/api/v1/reports/monthly", async (Guid? clientId, string? month, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (!access.IsClientScope && !access.Has("report.view")) return Results.Forbid();

    var targetClientId = access.IsClientScope ? (GetClientId(u) ?? Guid.Empty) : (clientId ?? Guid.Empty);
    if (targetClientId == Guid.Empty) return Results.BadRequest(new { message = "Project wajib dipilih." });

    var report = await BuildMonthlyReportAsync(db, targetClientId, month);
    return report == null ? Results.NotFound(new { message = "Project tidak ditemukan." }) : Results.Ok(report);
}).RequireAuthorization();

static byte[] GenerateMonthlyReportCsv(MonthlyReportResult report)
{
    static string Esc(string v) => $"\"{(v ?? "").Replace("\"", "\"\"")}\"";
    var sb = new System.Text.StringBuilder();
    sb.AppendLine("Ticket Key,Judul,Kategori,Prioritas,Status,PIC,Pelapor,Tanggal Masuk,Tanggal Selesai,Status SLA");
    foreach (var r in report.Rows)
    {
        sb.AppendLine(string.Join(",",
            Esc(r.TicketKey),
            Esc(r.Title),
            Esc(r.CategoryName),
            Esc(r.PriorityName),
            Esc(r.StageName),
            Esc(r.AssigneeName),
            Esc(r.ReporterName),
            Esc(r.CreatedAtUtc.ToOffset(TimeSpan.FromHours(7)).ToString("dd/MM/yyyy HH:mm")),
            Esc(r.ResolvedAtUtc.HasValue ? r.ResolvedAtUtc.Value.ToOffset(TimeSpan.FromHours(7)).ToString("dd/MM/yyyy HH:mm") : "-"),
            Esc(r.SlaStatus)));
    }
    var utf8 = System.Text.Encoding.UTF8.GetBytes(sb.ToString());
    return [0xEF, 0xBB, 0xBF, .. utf8];
}

static string BuildBrandLogoSvg() => """
<svg width="44" height="44" viewBox="0 0 38 38" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="38" height="38" rx="10" fill="#132B5E" stroke="#3B82F6" stroke-opacity="0.45" />
  <path d="M9 28V15.5L16.5 11V28H9Z" fill="#93C5FD" />
  <path d="M18.5 28V9.5L29 14V28H18.5Z" fill="#60A5FA" />
  <rect x="11.5" y="17.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
  <rect x="11.5" y="21.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
  <rect x="21" y="15" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
  <rect x="24.8" y="15" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
  <rect x="21" y="19.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
  <rect x="24.8" y="19.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
  <circle cx="28" cy="10.5" r="4.5" fill="#FDE68A" stroke="#132B5E" stroke-width="1.5" />
</svg>
""";

static string BuildModuleDonutSvg(List<NameCount> items, int total)
{
    string[] palette = ["#2563eb", "#0d9488", "#7c3aed", "#ea580c", "#db2777", "#0284c7", "#ca8a04", "#475569"];
    const double cx = 70, cy = 70, rOut = 60, rIn = 38;
    var sb = new System.Text.StringBuilder();
    sb.Append("""<svg width="140" height="140" viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">""");
    if (total <= 0 || items.Count == 0)
    {
        sb.Append("""<circle cx="70" cy="70" r="49" fill="none" stroke="#e2e8f0" stroke-width="22"/>""");
    }
    else
    {
        double angle = -Math.PI / 2;
        for (int i = 0; i < items.Count; i++)
        {
            var frac = (double)items[i].Count / total;
            var sweep = frac * 2 * Math.PI;
            var color = palette[i % palette.Length];
            if (items.Count == 1)
            {
                sb.Append($"""<circle cx="70" cy="70" r="49" fill="none" stroke="{color}" stroke-width="22"/>""");
                break;
            }
            var gap = 0.03;
            var a1 = angle + gap / 2;
            var a2 = angle + sweep - gap / 2;
            if (a2 > a1)
            {
                double x1o = cx + rOut * Math.Cos(a1), y1o = cy + rOut * Math.Sin(a1);
                double x2o = cx + rOut * Math.Cos(a2), y2o = cy + rOut * Math.Sin(a2);
                double x2i = cx + rIn * Math.Cos(a2), y2i = cy + rIn * Math.Sin(a2);
                double x1i = cx + rIn * Math.Cos(a1), y1i = cy + rIn * Math.Sin(a1);
                int large = (a2 - a1) > Math.PI ? 1 : 0;
                sb.Append(string.Create(System.Globalization.CultureInfo.InvariantCulture,
                    $"""<path d="M {x1o:F2} {y1o:F2} A {rOut} {rOut} 0 {large} 1 {x2o:F2} {y2o:F2} L {x2i:F2} {y2i:F2} A {rIn} {rIn} 0 {large} 0 {x1i:F2} {y1i:F2} Z" fill="{color}"/>"""));
            }
            angle += sweep;
        }
    }
    sb.Append($"""<text x="70" y="68" text-anchor="middle" font-family="Segoe UI, Arial" font-size="18" font-weight="700" fill="#0f172a">{total}</text>""");
    sb.Append("""<text x="70" y="83" text-anchor="middle" font-family="Segoe UI, Arial" font-size="9" fill="#64748b">Tiket</text>""");
    sb.Append("</svg>");
    return sb.ToString();
}

static string BuildPriorityBarSvg(List<(string Name, string Color, int Count)> items)
{
    const int w = 250, h = 115, padL = 24, padR = 10, padT = 18, padB = 22;
    int plotW = w - padL - padR, plotH = h - padT - padB;
    int maxVal = Math.Max(1, items.Count > 0 ? items.Max(x => x.Count) : 1);
    var sb = new System.Text.StringBuilder();
    sb.Append($"""<svg width="{w}" height="{h}" viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg">""");

    for (int g = 0; g <= 2; g++)
    {
        double y = padT + plotH * (1.0 - g / 2.0);
        int val = (int)Math.Round(maxVal * (g / 2.0));
        sb.Append(string.Create(System.Globalization.CultureInfo.InvariantCulture,
            $"""<line x1="{padL}" y1="{y:F1}" x2="{w - padR}" y2="{y:F1}" stroke="#e2e8f0" stroke-dasharray="3 3"/>"""));
        sb.Append(string.Create(System.Globalization.CultureInfo.InvariantCulture,
            $"""<text x="{padL - 5}" y="{y + 3:F1}" text-anchor="end" font-family="Segoe UI, Arial" font-size="8" fill="#64748b">{val}</text>"""));
    }

    if (items.Count > 0)
    {
        double slot = (double)plotW / items.Count;
        double barW = Math.Min(30, slot * 0.52);
        for (int i = 0; i < items.Count; i++)
        {
            var it = items[i];
            double cx = padL + slot * (i + 0.5);
            double barH = Math.Max(2, plotH * ((double)it.Count / maxVal));
            double x = cx - barW / 2;
            double y = padT + plotH - barH;
            sb.Append(string.Create(System.Globalization.CultureInfo.InvariantCulture,
                $"""<rect x="{x:F1}" y="{y:F1}" width="{barW:F1}" height="{barH:F1}" rx="4" fill="{it.Color}"/>"""));
            sb.Append(string.Create(System.Globalization.CultureInfo.InvariantCulture,
                $"""<text x="{cx:F1}" y="{y - 4:F1}" text-anchor="middle" font-family="Segoe UI, Arial" font-size="9" font-weight="700" fill="#0f172a">{it.Count}</text>"""));
            sb.Append(string.Create(System.Globalization.CultureInfo.InvariantCulture,
                $"""<text x="{cx:F1}" y="{h - 6}" text-anchor="middle" font-family="Segoe UI, Arial" font-size="8.5" fill="#475569">{System.Net.WebUtility.HtmlEncode(it.Name)}</text>"""));
        }
    }
    sb.Append("</svg>");
    return sb.ToString();
}

static byte[] GenerateMonthlyReportPdf(MonthlyReportResult report)
{
    string[] palette = ["#2563eb", "#0d9488", "#7c3aed", "#ea580c", "#db2777", "#0284c7", "#ca8a04", "#475569"];
    var docNo = $"RPT/{report.ProjectCode}/{report.Period.Replace("-", "")}";
    var onTimeCount = report.Rows.Count(r => r.SlaStatus == "On Time");
    var overdueCount = report.Rows.Count(r => r.SlaStatus == "Overdue");
    var completionPct = report.TotalTickets > 0 ? Math.Round(100.0 * report.ClosedTickets / report.TotalTickets) : 0;

    var prioritySummary = report.Rows
        .GroupBy(r => new { r.PriorityName, r.PriorityColor })
        .Select(g => (Name: g.Key.PriorityName, Color: g.Key.PriorityColor, Count: g.Count()))
        .ToList();

    var logoSvg = BuildBrandLogoSvg();
    var donutSvg = BuildModuleDonutSvg(report.ByCategory, report.TotalTickets);
    var barSvg = BuildPriorityBarSvg(prioritySummary);

    return Document.Create(container =>
    {
        container.Page(page =>
        {
            page.Size(PageSizes.A4);
            page.Margin(24);
            page.DefaultTextStyle(x => x.FontSize(8.5f).FontColor("#0f172a"));

            page.Header().Column(col =>
            {
                col.Item().PaddingBottom(10).BorderBottom(1.5f).BorderColor("#e2e8f0").Row(row =>
                {
                    var darkLogoPath = Path.Combine(AppContext.BaseDirectory, "wwwroot", "logo-eproperty-dark.png");
                    row.RelativeItem().Column(t =>
                    {
                        if (File.Exists(darkLogoPath))
                            t.Item().Height(22).Image(darkLogoPath).FitHeight();
                        else
                            t.Item().Text("EPROPERTY SUPPORT DESK").FontSize(8).Bold().FontColor("#2563eb");
                        t.Item().PaddingTop(3).Text("Laporan Layanan Support Bulanan").FontSize(14).Bold().FontColor("#0f172a");
                        t.Item().Text("eProperty Support Desk · Service Level & Issue Resolution Report").FontSize(8).FontColor("#64748b");
                    });
                    row.ConstantItem(145).Border(1).BorderColor("#e2e8f0").Background("#f8fafc").Padding(8).AlignRight().Column(right =>
                    {
                        right.Item().AlignRight().Text(docNo).FontSize(8).Bold().FontColor("#2563eb");
                        right.Item().AlignRight().Text($"Periode: {report.PeriodLabel}").FontSize(8.5f).Bold().FontColor("#0f172a");
                        right.Item().AlignRight().Text($"Tanggal Cetak: {DateTimeOffset.Now:dd/MM/yyyy}").FontSize(7.5f).FontColor("#64748b");
                    });
                });
            });

            page.Content().PaddingTop(12).Column(col =>
            {
                col.Spacing(10);

                // Client & Executive Summary
                col.Item().Row(row =>
                {
                    row.RelativeItem(5).Border(1).BorderColor("#e2e8f0").Background("#f8fafc").Padding(10).Column(c =>
                    {
                        c.Item().Text("DITUJUKAN KEPADA").FontSize(7).Bold().FontColor("#64748b");
                        c.Item().PaddingTop(2).Text(report.ProjectName).FontSize(10.5f).Bold();
                        c.Item().Text($"Kode Project: {report.ProjectCode}").FontSize(8).FontColor("#64748b");
                        if (report.Pics.Count > 0)
                        {
                            c.Item().PaddingTop(5).BorderTop(0.5f).BorderColor("#e2e8f0").PaddingTop(4).Text("PIC Terdaftar:").FontSize(7.5f).Bold().FontColor("#334155");
                            foreach (var p in report.Pics)
                            {
                                var rolePart = string.IsNullOrWhiteSpace(p.Role) ? "" : $" ({p.Role})";
                                var contactPart = !string.IsNullOrWhiteSpace(p.Email) ? p.Email : p.WhatsApp;
                                c.Item().Text($"{p.Name}{rolePart} · {contactPart}").FontSize(7.5f).FontColor("#475569");
                            }
                        }
                    });
                    row.ConstantItem(10);
                    row.RelativeItem(7).Border(1).BorderColor("#bfdbfe").Background("#eff6ff").Padding(10).Column(c =>
                    {
                        c.Item().Text("RINGKASAN EKSEKUTIF").FontSize(7).Bold().FontColor("#1d4ed8");
                        var topCat = report.ByCategory.Count > 0 ? $" Modul dengan laporan terbanyak adalah {report.ByCategory[0].Name} ({report.ByCategory[0].Count} tiket)." : "";
                        c.Item().PaddingTop(3).Text(
                            $"Selama periode {report.PeriodLabel}, tim support menerima total {report.TotalTickets} tiket untuk {report.ProjectName}. " +
                            $"Sebanyak {report.ClosedTickets} tiket ({completionPct}%) telah selesai ditangani, {report.OpenTickets} tiket masih dalam proses penanganan, dan {report.CanceledTickets} tiket dibatalkan. " +
                            $"Tingkat kepatuhan SLA tercatat sebesar {report.SlaCompliancePct}% ({onTimeCount} tepat waktu, {overdueCount} melewati SLA) dengan rata-rata waktu penyelesaian {report.AvgResolutionHours} jam.{topCat}")
                            .FontSize(8).LineHeight(1.35f).FontColor("#1e293b");
                    });
                });

                // 5 KPI Cards
                col.Item().Row(row =>
                {
                    void Kpi(string label, string val, string sub, string valColor, string subColor)
                    {
                        row.RelativeItem().Border(1).BorderColor("#e2e8f0").Background("#f8fafc").Padding(8).Column(c =>
                        {
                            c.Item().Text(label).FontSize(7.5f).FontColor("#64748b");
                            c.Item().PaddingTop(2).Text(val).FontSize(14).Bold().FontColor(valColor);
                            c.Item().Text(sub).FontSize(6.8f).FontColor(subColor);
                        });
                    }
                    Kpi("Total Tiket", report.TotalTickets.ToString(), $"Batal: {report.CanceledTickets}", "#0f172a", "#64748b");
                    row.ConstantItem(6);
                    Kpi("Selesai", report.ClosedTickets.ToString(), $"{completionPct}% penyelesaian", "#15803d", "#15803d");
                    row.ConstantItem(6);
                    Kpi("Dalam Proses", report.OpenTickets.ToString(), "Aktif berjalan", "#1d4ed8", "#64748b");
                    row.ConstantItem(6);
                    Kpi("Kepatuhan SLA", $"{report.SlaCompliancePct}%", $"{onTimeCount} On Time · {overdueCount} Overdue", "#2563eb", "#64748b");
                    row.ConstantItem(6);
                    Kpi("Rata-rata Selesai", $"{report.AvgResolutionHours}j", "Dari masuk hingga closed", "#0f172a", "#64748b");
                });

                // 2 Charts Row (Donut + Priority Bar + SLA Ratio)
                if (report.Rows.Count > 0)
                {
                    col.Item().Row(row =>
                    {
                        row.RelativeItem().Border(1).BorderColor("#e2e8f0").Background("#f8fafc").Padding(10).Column(left =>
                        {
                            left.Item().PaddingBottom(6).Text("RINGKASAN PER MODUL / KATEGORI").FontSize(7.5f).Bold().FontColor("#475569");
                            left.Item().Row(r =>
                            {
                                r.ConstantItem(110).Height(110).Svg(donutSvg);
                                r.ConstantItem(8);
                                r.RelativeItem().AlignMiddle().Column(leg =>
                                {
                                    leg.Spacing(4);
                                    for (int i = 0; i < report.ByCategory.Count; i++)
                                    {
                                        var cat = report.ByCategory[i];
                                        var pct = Math.Round(100.0 * cat.Count / Math.Max(1, report.TotalTickets));
                                        var colHex = palette[i % palette.Length];
                                        leg.Item().Row(lr =>
                                        {
                                            lr.ConstantItem(8).AlignMiddle().Height(8).Background(colHex);
                                            lr.ConstantItem(5);
                                            lr.RelativeItem().Text(cat.Name).FontSize(7.5f);
                                            lr.ConstantItem(42).AlignRight().Text($"{cat.Count} ({pct}%)").FontSize(7.5f).Bold();
                                        });
                                    }
                                });
                            });
                        });

                        row.ConstantItem(10);

                        row.RelativeItem().Border(1).BorderColor("#e2e8f0").Background("#f8fafc").Padding(10).Column(right =>
                        {
                            right.Item().PaddingBottom(4).Text("DISTRIBUSI TINGKAT PRIORITAS").FontSize(7.5f).Bold().FontColor("#475569");
                            right.Item().Height(102).Svg(barSvg);
                            right.Item().PaddingTop(6).BorderTop(0.5f).BorderColor("#e2e8f0").PaddingTop(5).Column(sla =>
                            {
                                sla.Item().Row(sr =>
                                {
                                    sr.RelativeItem().Text("Rasio Kepatuhan SLA").FontSize(7.5f).Bold().FontColor("#334155");
                                    sr.AutoItem().Text($"{onTimeCount} On Time · {overdueCount} Overdue").FontSize(7.5f).Bold().FontColor("#475569");
                                });
                                if (onTimeCount + overdueCount > 0)
                                {
                                    var otPct = (float)onTimeCount / (onTimeCount + overdueCount);
                                    var ovPct = 1f - otPct;
                                    sla.Item().PaddingTop(3).Height(6).Row(bar =>
                                    {
                                        if (otPct > 0) bar.RelativeItem(otPct).Background("#10b981");
                                        if (ovPct > 0) bar.RelativeItem(ovPct).Background("#f43f5e");
                                    });
                                }
                            });
                        });
                    });
                }

                col.Item().PaddingTop(2).Text($"RINCIAN TIKET PERIODE {report.PeriodLabel.ToUpperInvariant()} ({report.Rows.Count})").FontSize(7.5f).Bold().FontColor("#475569");

                col.Item().Table(table =>
                {
                    table.ColumnsDefinition(cols =>
                    {
                        cols.ConstantColumn(56);
                        cols.RelativeColumn(3);
                        cols.RelativeColumn(1.4f);
                        cols.ConstantColumn(56);
                        cols.ConstantColumn(70);
                        cols.ConstantColumn(56);
                        cols.ConstantColumn(52);
                    });

                    table.Header(h =>
                    {
                        void Th(string txt) => h.Cell().Background("#f1f5f9").BorderBottom(1).BorderColor("#cbd5e1").Padding(5).Text(txt).FontSize(7).Bold().FontColor("#475569");
                        Th("KEY"); Th("JUDUL ISSUE"); Th("MODUL"); Th("PRIORITAS"); Th("STATUS"); Th("MASUK"); Th("SLA");
                    });

                    foreach (var r in report.Rows)
                    {
                        table.Cell().BorderBottom(1).BorderColor("#e2e8f0").Padding(5).Text(r.TicketKey).FontSize(7.5f).Bold().FontColor("#2563eb");
                        table.Cell().BorderBottom(1).BorderColor("#e2e8f0").Padding(5).Column(tc =>
                        {
                            tc.Item().Text(r.Title).FontSize(7.5f).SemiBold();
                            if (!string.IsNullOrWhiteSpace(r.ReporterName))
                                tc.Item().Text($"Pelapor: {r.ReporterName}").FontSize(6.8f).FontColor("#64748b");
                        });
                        table.Cell().BorderBottom(1).BorderColor("#e2e8f0").Padding(5).Text(r.CategoryName).FontSize(7.5f);
                        table.Cell().BorderBottom(1).BorderColor("#e2e8f0").Padding(5).AlignMiddle().Row(pr =>
                            pr.AutoItem().CornerRadius(8).Background(r.PriorityColor).PaddingHorizontal(7).PaddingVertical(2.5f).Text(r.PriorityName).FontSize(6.8f).Bold().FontColor("#ffffff"));
                        table.Cell().BorderBottom(1).BorderColor("#e2e8f0").Padding(5).AlignMiddle().Text(r.StageName).FontSize(7.5f);
                        table.Cell().BorderBottom(1).BorderColor("#e2e8f0").Padding(5).AlignMiddle().Text(r.CreatedAtUtc.ToOffset(TimeSpan.FromHours(7)).ToString("dd/MM/yyyy")).FontSize(7);
                        var slaBg = r.SlaStatus == "Overdue" ? "#fef2f2" : r.SlaStatus == "On Time" ? "#ecfdf5" : "#f1f5f9";
                        var slaCol = r.SlaStatus == "Overdue" ? "#dc2626" : r.SlaStatus == "On Time" ? "#15803d" : "#475569";
                        table.Cell().BorderBottom(1).BorderColor("#e2e8f0").Padding(5).AlignMiddle().Row(sr =>
                            sr.AutoItem().CornerRadius(8).Background(slaBg).PaddingHorizontal(6).PaddingVertical(2.5f).Text(r.SlaStatus).FontSize(6.8f).Bold().FontColor(slaCol));
                    }
                });
            });

            page.Footer().AlignCenter().Text(x =>
            {
                x.Span("eProperty Support Desk · Dokumen dihasilkan otomatis · Halaman ").FontSize(7.5f).FontColor("#64748b");
                x.CurrentPageNumber().FontSize(7.5f).FontColor("#64748b");
                x.Span(" dari ").FontSize(7.5f).FontColor("#64748b");
                x.TotalPages().FontSize(7.5f).FontColor("#64748b");
            });
        });
    }).GeneratePdf();
}

app.MapPost("/api/v1/reports/monthly/send-email", async (SendReportEmailReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("report.send")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.ToEmail)) return Results.BadRequest(new { message = "Email tujuan wajib diisi." });

    var report = await BuildMonthlyReportAsync(db, req.ClientId, req.Month);
    if (report == null) return Results.NotFound(new { message = "Project tidak ditemukan." });

    var docNo = $"RPT/{report.ProjectCode}/{report.Period.Replace("-", "")}";
    var onTimeCount = report.Rows.Count(r => r.SlaStatus == "On Time");
    var overdueCount = report.Rows.Count(r => r.SlaStatus == "Overdue");
    var completionPct = report.TotalTickets > 0 ? Math.Round(100.0 * report.ClosedTickets / report.TotalTickets) : 0;
    var picNames = report.Pics.Count > 0 ? string.Join(", ", report.Pics.Select(p => System.Net.WebUtility.HtmlEncode(p.Name))) : "-";

    var catBarsHtml = string.Join("", report.ByCategory.Select(c =>
    {
        var pct = Math.Round(100.0 * c.Count / Math.Max(1, report.TotalTickets));
        return $"""
          <div style="margin-bottom:8px;">
            <div style="font-size:12px;margin-bottom:3px;color:#0f172a;">
              <span>{System.Net.WebUtility.HtmlEncode(c.Name)}</span>
              <span style="float:right;font-weight:600;">{c.Count} ({pct}%)</span>
            </div>
            <div style="height:6px;background:#e2e8f0;border-radius:999px;overflow:hidden;">
              <div style="height:6px;width:{pct}%;background:#2563eb;border-radius:999px;"></div>
            </div>
          </div>
        """;
    }));

    var rowsHtml = string.Join("", report.Rows.Take(50).Select(r =>
    {
        var slaBg = r.SlaStatus == "Overdue" ? "#fef2f2" : r.SlaStatus == "On Time" ? "#ecfdf5" : "#f1f5f9";
        var slaFg = r.SlaStatus == "Overdue" ? "#b91c1c" : r.SlaStatus == "On Time" ? "#15803d" : "#475569";
        return $"""
          <tr>
            <td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:12px;font-weight:700;color:#2563eb;white-space:nowrap;">{System.Net.WebUtility.HtmlEncode(r.TicketKey)}</td>
            <td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;">
              <div style="font-weight:600;color:#0f172a;">{System.Net.WebUtility.HtmlEncode(r.Title)}</div>
              {(string.IsNullOrWhiteSpace(r.ReporterName) ? "" : $"<div style='font-size:11px;color:#64748b;'>Pelapor: {System.Net.WebUtility.HtmlEncode(r.ReporterName)}</div>")}
            </td>
            <td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#334155;">{System.Net.WebUtility.HtmlEncode(r.CategoryName)}</td>
            <td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;white-space:nowrap;">
              <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:{System.Net.WebUtility.HtmlEncode(r.PriorityColor)};color:#ffffff;font-weight:700;font-size:10px;">{System.Net.WebUtility.HtmlEncode(r.PriorityName)}</span>
            </td>
            <td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;white-space:nowrap;color:#334155;">{System.Net.WebUtility.HtmlEncode(r.StageName)}</td>
            <td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;white-space:nowrap;color:#64748b;">{r.CreatedAtUtc.ToOffset(TimeSpan.FromHours(7)):dd/MM/yyyy}</td>
            <td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;white-space:nowrap;">
              <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:{slaBg};color:{slaFg};font-weight:700;font-size:10px;">{System.Net.WebUtility.HtmlEncode(r.SlaStatus)}</span>
            </td>
          </tr>
        """;
    }));

    var html = BuildEmailShellHtml($"Laporan Bulanan Support · {report.PeriodLabel}", docNo, $"""
      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:16px;">
        <tr>
          <td style="width:48%;vertical-align:top;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;">
            <div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;">Ditujukan Kepada</div>
            <div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:3px;">{System.Net.WebUtility.HtmlEncode(report.ProjectName)}</div>
            <div style="font-size:11px;color:#64748b;margin-top:2px;">Kode: {System.Net.WebUtility.HtmlEncode(report.ProjectCode)} · PIC: {picNames}</div>
          </td>
          <td style="width:4%;"></td>
          <td style="width:48%;vertical-align:top;background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:12px 14px;">
            <div style="font-size:10px;font-weight:700;color:#1d4ed8;text-transform:uppercase;">Ringkasan Eksekutif</div>
            <div style="font-size:12px;line-height:1.5;color:#1e293b;margin-top:3px;">
              Periode <strong>{System.Net.WebUtility.HtmlEncode(report.PeriodLabel)}</strong>: tercatat <strong>{report.TotalTickets} tiket</strong> ({report.ClosedTickets} selesai / {completionPct}%), kepatuhan SLA <strong>{report.SlaCompliancePct}%</strong> ({onTimeCount} On Time, {overdueCount} Overdue), rata-rata selesai <strong>{report.AvgResolutionHours} jam</strong>.
            </div>
          </td>
        </tr>
      </table>

      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:18px;">
        <tr>
          <td style="width:19%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;text-align:center;">
            <div style="font-size:10px;color:#64748b;">Total Tiket</div>
            <div style="font-size:20px;font-weight:700;color:#0f172a;">{report.TotalTickets}</div>
          </td>
          <td style="width:1.25%;"></td>
          <td style="width:19%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;text-align:center;">
            <div style="font-size:10px;color:#64748b;">Selesai</div>
            <div style="font-size:20px;font-weight:700;color:#15803d;">{report.ClosedTickets}</div>
          </td>
          <td style="width:1.25%;"></td>
          <td style="width:19%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;text-align:center;">
            <div style="font-size:10px;color:#64748b;">Proses</div>
            <div style="font-size:20px;font-weight:700;color:#1d4ed8;">{report.OpenTickets}</div>
          </td>
          <td style="width:1.25%;"></td>
          <td style="width:19%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;text-align:center;">
            <div style="font-size:10px;color:#64748b;">SLA</div>
            <div style="font-size:20px;font-weight:700;color:#2563eb;">{report.SlaCompliancePct}%</div>
          </td>
          <td style="width:1.25%;"></td>
          <td style="width:19%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;text-align:center;">
            <div style="font-size:10px;color:#64748b;">Rata-rata</div>
            <div style="font-size:20px;font-weight:700;color:#0f172a;">{report.AvgResolutionHours}j</div>
          </td>
        </tr>
      </table>

      {(string.IsNullOrEmpty(catBarsHtml) ? "" : $"""
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin-bottom:18px;">
          <div style="font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;margin-bottom:10px;">Ringkasan per Modul / Kategori</div>
          {catBarsHtml}
        </div>
      """)}

      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
        <thead>
          <tr style="background:#f1f5f9;text-align:left;font-size:10px;color:#475569;text-transform:uppercase;">
            <th style="padding:8px;">Key</th><th style="padding:8px;">Judul Issue</th><th style="padding:8px;">Modul</th><th style="padding:8px;">Prioritas</th><th style="padding:8px;">Status</th><th style="padding:8px;">Masuk</th><th style="padding:8px;">SLA</th>
          </tr>
        </thead>
        <tbody>{(string.IsNullOrEmpty(rowsHtml) ? "<tr><td colspan='7' style='padding:12px;text-align:center;font-size:12px;color:#64748b;'>Tidak ada tiket pada periode ini.</td></tr>" : rowsHtml)}</tbody>
      </table>
      <p style="margin:14px 0 0;font-size:12px;color:#475569;">
        Terlampir juga file <strong>PDF</strong> dan <strong>Excel (CSV)</strong> laporan resmi pada email ini.
      </p>
    """, maxWidth: 780);

    var pdfBytes = GenerateMonthlyReportPdf(report);
    var csvBytes = GenerateMonthlyReportCsv(report);
    var attachments = new (string FileName, string ContentType, byte[] Data)[]
    {
        ($"Laporan_{report.ProjectCode}_{report.Period}.pdf", "application/pdf", pdfBytes),
        ($"Laporan_{report.ProjectCode}_{report.Period}.csv", "text/csv", csvBytes)
    };

    var plain = $"Laporan Bulanan eProperty Support Desk\nProject: {report.ProjectName} ({report.ProjectCode})\nPeriode: {report.PeriodLabel}\nTotal: {report.TotalTickets} | Selesai: {report.ClosedTickets} | Proses: {report.OpenTickets} | SLA: {report.SlaCompliancePct}%\n\nFile PDF & CSV terlampir.";
    var (ok, msg) = await SendSmtpEmailAsync(db, GetActorName(u), req.ToEmail.Trim(), $"[eProperty Support Desk] Laporan Bulanan {report.ProjectName} - {report.PeriodLabel}", plain, requireEnabled: true, htmlBody: html, attachments: attachments);
    return ok ? Results.Ok(new { message = $"Report bulanan + lampiran PDF & CSV terkirim ke {req.ToEmail.Trim()}" }) : Results.BadRequest(new { message = msg });
}).RequireAuthorization();

app.MapPost("/api/v1/reports/monthly/send-wa", async (SendReportWaReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("report.send")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.ToNumber)) return Results.BadRequest(new { message = "Nomor WhatsApp tujuan wajib diisi." });

    var report = await BuildMonthlyReportAsync(db, req.ClientId, req.Month);
    if (report == null) return Results.NotFound(new { message = "Project tidak ditemukan." });

    var dict = await db.SystemSettings.AsNoTracking().ToDictionaryAsync(x => x.Key, x => x.Value);
    if (dict.GetValueOrDefault("WaEnabled", "false") != "true")
        return Results.BadRequest(new { message = "WhatsApp Gateway belum diaktifkan di Konfigurasi." });
    var url = dict.GetValueOrDefault("WaBaseUrl", "");
    if (string.IsNullOrWhiteSpace(url))
        return Results.BadRequest(new { message = "Endpoint URL WA Gateway belum diisi." });

    var topCats = string.Join("\n", report.ByCategory.Take(5).Select(c => $"- {c.Name}: {c.Count} tiket"));
    var waText = $"*Laporan Bulanan eProperty Support Desk*\nProject: *{report.ProjectName}* ({report.ProjectCode})\nPeriode: *{report.PeriodLabel}*\n\n• Total Tiket: *{report.TotalTickets}*\n• Selesai: *{report.ClosedTickets}*\n• Dalam Proses: *{report.OpenTickets}*\n• Kepatuhan SLA: *{report.SlaCompliancePct}%*\n• Rata-rata Selesai: *{report.AvgResolutionHours} jam*"
        + (string.IsNullOrEmpty(topCats) ? "" : $"\n\n*Ringkasan Modul:*\n{topCats}");

    try
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        var token = dict.GetValueOrDefault("WaApiKey", "");
        if (!string.IsNullOrWhiteSpace(token)) http.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", token);
        var payload = new { target = req.ToNumber.Trim(), phone = req.ToNumber.Trim(), sender = dict.GetValueOrDefault("WaSenderNumber", ""), message = waText };
        var res = await http.PostAsJsonAsync(url, payload);
        var body = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
        {
            await AddLogAsync(db, "WhatsApp", "Error", GetActorName(u), req.ToNumber.Trim(), $"Gagal kirim report WA HTTP {(int)res.StatusCode}: {body}");
            return Results.BadRequest(new { message = $"Gateway merespons HTTP {(int)res.StatusCode}: {body}" });
        }
        await AddLogAsync(db, "WhatsApp", "Success", GetActorName(u), req.ToNumber.Trim(), $"Report {report.ProjectCode} ({report.Period}) terkirim — {body}");
        return Results.Ok(new { message = $"Report bulanan terkirim ke WhatsApp {req.ToNumber.Trim()}" });
    }
    catch (Exception ex)
    {
        await AddLogAsync(db, "WhatsApp", "Error", GetActorName(u), req.ToNumber.Trim(), $"Gagal kirim report WA: {ex.Message}");
        return Results.BadRequest(new { message = $"Gagal menghubungi WA Gateway: {ex.Message}" });
    }
}).RequireAuthorization();

// --- BACKUP MONITOR & AGENT CONTROL ---
app.MapPost("/api/v1/backup-agents/heartbeat", async (BackupHeartbeatReq req, HttpRequest http, TicketDbContext db) =>
{
    var apiKey = http.Headers["X-Api-Key"].FirstOrDefault()?.Trim();
    if (string.IsNullOrWhiteSpace(apiKey)) return Results.Unauthorized();

    var node = await db.BackupNodes.FirstOrDefaultAsync(n => n.ApiKey == apiKey);
    if (node == null) return Results.Unauthorized();

    node.ServerName = string.IsNullOrWhiteSpace(req.ServerName) ? node.ServerName : req.ServerName.Trim();
    node.AgentVersion = req.TuxArchVersion?.Trim() ?? "";
    node.DriveFreeSpaceGb = req.DriveFreeSpaceGB;
    node.DriveTotalSpaceGb = req.DriveTotalSpaceGB;
    node.LastBackupStatus = string.IsNullOrWhiteSpace(req.LastBackupStatus) ? "Ready" : req.LastBackupStatus.Trim();
    node.LastBackupTimeUtc = req.LastBackupTime.HasValue ? new DateTimeOffset(req.LastBackupTime.Value) : DateTimeOffset.UtcNow;
    node.LastErrorMessage = req.ErrorMessage ?? "";
    node.LastHeartbeatUtc = DateTimeOffset.UtcNow;
    node.UpdatedAtUtc = DateTimeOffset.UtcNow;

    if (req.Logs != null && req.Logs.Count > 0)
    {
        foreach (var l in req.Logs)
        {
            db.BackupLogs.Add(new BackupAgentLog
            {
                NodeId = node.Id,
                DatabaseName = l.DatabaseName ?? "",
                Status = l.Status ?? "",
                BackupType = l.BackupType ?? "",
                StartTimeUtc = new DateTimeOffset(l.StartTime),
                DurationSec = l.DurationSec,
                FileSizeBytes = l.FileSizeBytes,
                ErrorMessage = l.ErrorMessage ?? ""
            });
            if (string.Equals(l.Status, "Failed", StringComparison.OrdinalIgnoreCase))
            {
                db.SystemLogs.Add(new SystemLog
                {
                    Category = "Backup",
                    Level = "Error",
                    ActorName = node.ServerName,
                    Target = l.DatabaseName ?? "Database",
                    Message = $"Backup {l.BackupType} gagal: {l.ErrorMessage}"
                });
            }
        }
    }

    var pendingCmds = await db.BackupCommands
        .Where(c => c.NodeId == node.Id && c.Status == "Pending")
        .OrderBy(c => c.CreatedAtUtc)
        .ToListAsync();

    foreach (var cmd in pendingCmds)
    {
        cmd.Status = "Dispatched";
        cmd.ExecutedAtUtc = DateTimeOffset.UtcNow;
    }

    await db.SaveChangesAsync();

    return Results.Ok(new
    {
        ok = true,
        pendingCommands = pendingCmds.Select(c => new { c.Id, c.CommandType })
    });
}).AllowAnonymous();

app.MapPost("/api/v1/backup-agents/commands/{cmdId:guid}/ack", async (Guid cmdId, BackupCmdAckReq req, HttpRequest http, TicketDbContext db) =>
{
    var apiKey = http.Headers["X-Api-Key"].FirstOrDefault()?.Trim();
    if (string.IsNullOrWhiteSpace(apiKey)) return Results.Unauthorized();
    var node = await db.BackupNodes.AsNoTracking().FirstOrDefaultAsync(n => n.ApiKey == apiKey);
    if (node == null) return Results.Unauthorized();

    var cmd = await db.BackupCommands.FirstOrDefaultAsync(c => c.Id == cmdId && c.NodeId == node.Id);
    if (cmd == null) return Results.NotFound();

    cmd.Status = req.Success ? "Completed" : "Failed";
    cmd.ResultMessage = req.Message ?? "";
    cmd.ExecutedAtUtc = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();

    await AddLogAsync(db, "Backup", req.Success ? "Success" : "Error", node.ServerName, cmd.CommandType,
        string.IsNullOrWhiteSpace(req.Message) ? $"Perintah {cmd.CommandType} selesai ({cmd.Status})" : req.Message);
    return Results.Ok();
}).AllowAnonymous();

app.MapGet("/api/v1/backup-agents", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("backup.view")) return Results.Forbid();

    var nodes = await db.BackupNodes.AsNoTracking().OrderBy(n => n.ServerName).ToListAsync();
    var clients = await db.Clients.AsNoTracking().ToDictionaryAsync(c => c.Id);
    var nodeIds = nodes.Select(n => n.Id).ToList();

    var logs = await db.BackupLogs.AsNoTracking()
        .Where(l => nodeIds.Contains(l.NodeId))
        .OrderByDescending(l => l.StartTimeUtc)
        .Take(200)
        .ToListAsync();

    var cmds = await db.BackupCommands.AsNoTracking()
        .Where(c => nodeIds.Contains(c.NodeId))
        .OrderByDescending(c => c.CreatedAtUtc)
        .Take(100)
        .ToListAsync();

    var now = DateTimeOffset.UtcNow;
    return Results.Ok(nodes.Select(n =>
    {
        clients.TryGetValue(n.ClientId ?? Guid.Empty, out var cl);
        var isOnline = n.LastHeartbeatUtc.HasValue && (now - n.LastHeartbeatUtc.Value).TotalMinutes <= 30;
        return new
        {
            n.Id,
            n.ClientId,
            projectName = cl?.Name ?? "Internal / Unassigned",
            projectCode = cl?.Code ?? "-",
            n.ServerName,
            n.ApiKey,
            n.AgentVersion,
            n.DriveFreeSpaceGb,
            n.DriveTotalSpaceGb,
            n.LastBackupStatus,
            n.LastBackupTimeUtc,
            n.LastErrorMessage,
            n.LastHeartbeatUtc,
            isOnline,
            recentLogs = logs.Where(l => l.NodeId == n.Id).Take(12),
            recentCommands = cmds.Where(c => c.NodeId == n.Id).Take(5)
        };
    }));
}).RequireAuthorization();

app.MapPost("/api/v1/backup-agents", async (CreateBackupNodeReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("backup.control")) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.ServerName)) return Results.BadRequest(new { message = "Nama server wajib diisi." });

    var node = new BackupAgentNode
    {
        ClientId = req.ClientId,
        ServerName = req.ServerName.Trim(),
        ApiKey = "ebk_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant()
    };
    db.BackupNodes.Add(node);
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Backup", "Info", GetActorName(u), node.ServerName, "Node Backup Agent baru didaftarkan");
    return Results.Ok(node);
}).RequireAuthorization();

app.MapDelete("/api/v1/backup-agents/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("backup.control")) return Results.Forbid();
    var node = await db.BackupNodes.FirstOrDefaultAsync(n => n.Id == id);
    if (node == null) return Results.NotFound();
    node.IsDeleted = true;
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Backup", "Info", GetActorName(u), node.ServerName, "Node Backup Agent dihapus");
    return Results.Ok();
}).RequireAuthorization();

app.MapPost("/api/v1/backup-agents/{id:guid}/commands", async (Guid id, QueueBackupCmdReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    var access = await GetAccessAsync(u, db);
    if (access.IsClientScope || !access.Has("backup.control")) return Results.Forbid();
    var node = await db.BackupNodes.FirstOrDefaultAsync(n => n.Id == id);
    if (node == null) return Results.NotFound();
    if (req.CommandType is not ("RunBackup" or "SelfUpdate"))
        return Results.BadRequest(new { message = "CommandType harus RunBackup atau SelfUpdate." });

    var cmd = new BackupAgentCommand
    {
        NodeId = id,
        CommandType = req.CommandType,
        Status = "Pending",
        CreatedByName = GetActorName(u)
    };
    db.BackupCommands.Add(cmd);
    await db.SaveChangesAsync();
    await AddLogAsync(db, "Backup", "Info", GetActorName(u), node.ServerName, $"Perintah {req.CommandType} ditambahkan ke antrean agent");
    return Results.Ok(cmd);
}).RequireAuthorization();

app.MapFallbackToFile("index.html");

app.Run();

public sealed record PublicUrlReq(string? PublicBaseUrl);
public sealed record BackupHeartbeatLogDto(string? DatabaseName, string? Status, string? BackupType, DateTime StartTime, int DurationSec, long FileSizeBytes, string? ErrorMessage);
public sealed record BackupHeartbeatReq(string? ServerName, double DriveFreeSpaceGB, double DriveTotalSpaceGB, string? LastBackupStatus, DateTime? LastBackupTime, string? ErrorMessage, string? TuxArchVersion, List<BackupHeartbeatLogDto>? Logs);
public sealed record BackupCmdAckReq(bool Success, string? Message);
public sealed record CreateBackupNodeReq(Guid? ClientId, string ServerName);
public sealed record QueueBackupCmdReq(string CommandType);
public sealed record SendReportEmailReq(Guid ClientId, string Month, string ToEmail);
public sealed record SendReportWaReq(Guid ClientId, string Month, string ToNumber);
public sealed record NameCount(string Name, int Count);
public sealed record MonthlyReportRow(
    string TicketKey,
    string Title,
    string CategoryName,
    string PriorityName,
    string PriorityColor,
    string StageName,
    string StageColor,
    bool IsClosed,
    bool IsCanceled,
    string AssigneeName,
    string ReporterName,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset? ResolvedAtUtc,
    string SlaStatus);
public sealed record MonthlyReportResult(
    Guid ProjectId,
    string ProjectCode,
    string ProjectName,
    List<ProjectPic> Pics,
    string Period,
    string PeriodLabel,
    int TotalTickets,
    int ClosedTickets,
    int OpenTickets,
    int CanceledTickets,
    double SlaCompliancePct,
    double AvgResolutionHours,
    List<NameCount> ByCategory,
    List<MonthlyReportRow> Rows);
public sealed record LoginReq(string Username, string Password, string? TotpCode = null);
public sealed record ActivateAccountReq(string Token, string? NewPassword, string? TotpCode = null, bool EnableMfa = false);
public sealed record TotpVerifyReq(string TotpCode);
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
