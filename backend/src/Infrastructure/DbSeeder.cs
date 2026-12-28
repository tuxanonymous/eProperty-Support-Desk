using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using TicketDesk.Domain;

namespace TicketDesk.Infrastructure;

public static class DbSeeder
{
    public static async Task EnsureSeededAsync(TicketDbContext db, IPasswordHasher<UserAccount> hasher)
    {
        await db.Database.EnsureCreatedAsync();

        if (!await db.Roles.AnyAsync())
        {
            var defaultRoles = new List<RoleConfig>
            {
                new()
                {
                    Name = "Super User",
                    Description = "Akses penuh ke seluruh fitur, RBAC, konfigurasi, dan hapus permanen",
                    IsSystem = true,
                    IsClientScope = false,
                    PermissionsJson = JsonSerializer.Serialize(PermissionCatalog.AllKeys)
                },
                new()
                {
                    Name = "Support",
                    Description = "Tim Support: kelola tiket, assignment, arsip, dan master project",
                    IsSystem = true,
                    IsClientScope = false,
                    PermissionsJson = JsonSerializer.Serialize(new[]
                    {
                        "ticket.create", "ticket.edit", "ticket.move", "ticket.assign",
                        "ticket.internal_note", "ticket.archive", "ticket.attachment_delete",
                        "client.view", "client.manage", "dashboard.view", "report.view", "report.send",
                        "backup.view", "backup.control"
                    })
                },
                new()
                {
                    Name = "Developer",
                    Description = "Tim Programmer : proses tiket, catatan internal, dan arsip",
                    IsSystem = true,
                    IsClientScope = false,
                    PermissionsJson = JsonSerializer.Serialize(new[]
                    {
                        "ticket.edit", "ticket.move", "ticket.internal_note"
                    })
                },
                new()
                {
                    Name = "QA",
                    Description = "Tim QA : proses tiket, catatan internal, dan arsip",
                    IsSystem = false,
                    IsClientScope = false,
                    PermissionsJson = JsonSerializer.Serialize(new[]
                    {
                        "ticket.edit", "ticket.move", "ticket.internal_note"
                    })
                },
                new()
                {
                    Name = "Client",
                    Description = "Portal Client: hanya melihat dan membuat tiket untuk perusahaannya",
                    IsSystem = true,
                    IsClientScope = true,
                    PermissionsJson = JsonSerializer.Serialize(new[] { "ticket.create", "ticket.edit" })
                }
            };
            await db.Roles.AddRangeAsync(defaultRoles);
            await db.SaveChangesAsync();
        }

        if (await db.BoardStages.AnyAsync()) return;

        var stages = new List<BoardStage>
        {
            new() { Name = "Inbox", Description = "Tiket baru dari Client atau Support yang belum dianalisa dan belum memiliki PIC.", ColorHex = "#64748b", SortOrder = 1, IsDefaultInbox = true },
            new() { Name = "Analisa & To Do", Description = "Sudah dianalisa/di-assign ke PIC sebagai antrean siap dikerjakan (belum masuk In Progress).", ColorHex = "#0ea5e9", SortOrder = 2 },
            new() { Name = "In Progress", Description = "Tiket yang benar-benar sedang aktif dikerjakan oleh PIC saat ini.", ColorHex = "#2563eb", SortOrder = 3 },
            new() { Name = "Testing / QA", Description = "Perbaikan selesai oleh programmer, sedang diuji oleh Tester di local/server Dev.", ColorHex = "#d97706", SortOrder = 4 },
            new() { Name = "Siap Release", Description = "Sudah lolos QA (OK) dan siap dinaikkan ke server Production oleh programmer.", ColorHex = "#0d9488", SortOrder = 5 },
            new() { Name = "Waiting Client", Description = "Menunggu konfirmasi client (timer FU 1 → FU 2 → Closing Notice per 24j) atau konfirmasi pasca-release Production (Notify WA/Email → 24j → Close Email).", ColorHex = "#7c3aed", SortOrder = 6, IsWaitingClientStage = true },
            new() { Name = "Close Email", Description = "Tahap final: email konfirmasi selesai & naik Production sudah dikirim ke client.", ColorHex = "#16a34a", SortOrder = 7, IsClosedStage = true },
            new() { Name = "Canceled", Description = "Tiket dibatalkan, duplikat, atau bukan issue agar tidak tercampur dengan Close Email.", ColorHex = "#dc2626", SortOrder = 8, IsClosedStage = true },
        };

        var priorities = new List<PriorityConfig>
        {
            new() { Name = "Critical", ColorHex = "#dc2626", SlaHours = 4, SortOrder = 1 },
            new() { Name = "High", ColorHex = "#ea580c", SlaHours = 24, SortOrder = 2 },
            new() { Name = "Medium", ColorHex = "#d97706", SlaHours = 48, SortOrder = 3 },
            new() { Name = "Low", ColorHex = "#64748b", SlaHours = 120, SortOrder = 4 },
        };

        var categories = new List<CategoryConfig>
        {
            new() { Name = "Security", ColorHex = "#475569" },
            new() { Name = "General Ledger", ColorHex = "#7c3aed" },
            new() { Name = "Customer Center", ColorHex = "#2563eb" },
            new() { Name = "Supplier Center", ColorHex = "#0284c7" },
            new() { Name = "Human Resource", ColorHex = "#db2777" },
            new() { Name = "Cash Book", ColorHex = "#059669" },
            new() { Name = "Acc. Receivable", ColorHex = "#16a34a" },
            new() { Name = "Acc. Payable", ColorHex = "#ea580c" },
            new() { Name = "Inventory", ColorHex = "#ca8a04" },
            new() { Name = "Purchasing", ColorHex = "#9333ea" },
            new() { Name = "Budget Control", ColorHex = "#0d9488" },
            new() { Name = "Tenancy", ColorHex = "#4f46e5" },
            new() { Name = "Building Maintenance", ColorHex = "#b45309" },
            new() { Name = "Unit Center", ColorHex = "#0369a1" },
            new() { Name = "Asset Control", ColorHex = "#be123c" },
            new() { Name = "Billing & Invoice", ColorHex = "#2563eb" },
            new() { Name = "Accounting", ColorHex = "#0d9488" },
            new() { Name = "Server & Infrastruktur", ColorHex = "#dc2626" },
            new() { Name = "Permintaan Fitur", ColorHex = "#d97706" },
        };

        await db.BoardStages.AddRangeAsync(stages);
        await db.Priorities.AddRangeAsync(priorities);
        await db.Categories.AddRangeAsync(categories);
        db.SystemSettings.AddRange(
            new SystemSetting { Key = "FollowUpIntervalHours", Value = "24", Description = "Jeda jam sebelum status follow-up (FU 1, FU 2, Closing Notice) muncul" },
            new SystemSetting { Key = "MaxAttachmentSizeMb", Value = "5", Description = "Batas ukuran maksimal file lampiran (MB)" },
            new SystemSetting { Key = "MaxVideoSizeMb", Value = "20", Description = "Batas ukuran maksimal file video (MB)" }
        );

        var superUser = new UserAccount { Username = "tuxdev", FullName = "Developer System", Email = "dev@eproperty.id", Role = "Super User" };
        superUser.PasswordHash = hasher.HashPassword(superUser, "Admin@123!");
        db.Users.Add(superUser);

        await db.SaveChangesAsync();
    }
}
