using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using TicketDesk.Domain;

namespace TicketDesk.Infrastructure;

public static class DbSeeder
{
    public static async Task EnsureSeededAsync(TicketDbContext db, IPasswordHasher<UserAccount> hasher)
    {
        await db.Database.EnsureCreatedAsync();

        if (await db.BoardStages.AnyAsync()) return;

        var stages = new List<BoardStage>
        {
            new() { Name = "Inbox", ColorHex = "#64748b", SortOrder = 1, IsDefaultInbox = true },
            new() { Name = "Analisa & Triage", ColorHex = "#0ea5e9", SortOrder = 2 },
            new() { Name = "In Progress", ColorHex = "#2563eb", SortOrder = 3 },
            new() { Name = "Testing / QA", ColorHex = "#d97706", SortOrder = 4 },
            new() { Name = "Waiting Client", ColorHex = "#7c3aed", SortOrder = 5 },
            new() { Name = "Done", ColorHex = "#16a34a", SortOrder = 6, IsClosedStage = true },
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
            new() { Name = "Billing & Invoice", ColorHex = "#2563eb" },
            new() { Name = "Accounting", ColorHex = "#0d9488" },
            new() { Name = "Portal Tenant", ColorHex = "#7c3aed" },
            new() { Name = "Server & Infrastruktur", ColorHex = "#dc2626" },
            new() { Name = "Permintaan Fitur", ColorHex = "#d97706" },
        };

        var clients = new List<ClientOrg>
        {
            new() { Code = "CL-01", Name = "PT Properti Nusantara", ContactPerson = "Rina", ContactEmail = "rina@propnusantara.co.id" },
            new() { Code = "CL-02", Name = "PT Graha Sejahtera", ContactPerson = "Hendra", ContactEmail = "hendra@grahasejahtera.id" },
        };

        await db.BoardStages.AddRangeAsync(stages);
        await db.Priorities.AddRangeAsync(priorities);
        await db.Categories.AddRangeAsync(categories);
        await db.Clients.AddRangeAsync(clients);
        await db.SaveChangesAsync();

        var admin = new UserAccount { Username = "admin", FullName = "Admin Support", Email = "admin@eproperty.id", Role = "Admin" };
        admin.PasswordHash = hasher.HashPassword(admin, "Admin@123!");

        var support = new UserAccount { Username = "budi", FullName = "Budi Santoso", Email = "budi@eproperty.id", Role = "Support" };
        support.PasswordHash = hasher.HashPassword(support, "Support@123!");

        var dev = new UserAccount { Username = "sari", FullName = "Sari Wijaya", Email = "sari@eproperty.id", Role = "Developer" };
        dev.PasswordHash = hasher.HashPassword(dev, "Dev@123!");

        var clientUser = new UserAccount
        {
            Username = "client",
            FullName = "Rina (PT Properti Nusantara)",
            Email = "rina@propnusantara.co.id",
            Role = "Client",
            ClientId = clients[0].Id
        };
        clientUser.PasswordHash = hasher.HashPassword(clientUser, "Client@123!");

        await db.Users.AddRangeAsync(admin, support, dev, clientUser);
        await db.SaveChangesAsync();

        var t1 = new Ticket
        {
            TicketKey = "TCK-0001",
            ClientId = clients[0].Id,
            StageId = stages[2].Id, // In Progress
            PriorityId = priorities[1].Id, // High
            CategoryId = categories[0].Id,
            AssigneeId = dev.Id,
            ReportedByUserId = clientUser.Id,
            Title = "Invoice bulanan tenant tidak muncul di portal",
            Description = "Beberapa unit di Tower B tidak melihat tagihan periode berjalan setelah proses generate massal.",
            Position = 1,
            DueDateUtc = DateTimeOffset.UtcNow.AddHours(18)
        };

        var t2 = new Ticket
        {
            TicketKey = "TCK-0002",
            ClientId = clients[1].Id,
            StageId = stages[0].Id, // Inbox
            PriorityId = priorities[2].Id, // Medium
            CategoryId = categories[1].Id,
            AssigneeId = null,
            ReportedByUserId = admin.Id,
            Title = "Export laporan kas bank ke Excel lambat saat > 5.000 baris",
            Description = "Dilaporkan oleh tim finance via telepon, butuh optimasi query export.",
            Position = 1,
            DueDateUtc = DateTimeOffset.UtcNow.AddHours(48)
        };

        var t3 = new Ticket
        {
            TicketKey = "TCK-0003",
            ClientId = clients[0].Id,
            StageId = stages[3].Id, // Testing / QA
            PriorityId = priorities[0].Id, // Critical
            CategoryId = categories[3].Id,
            AssigneeId = support.Id,
            ReportedByUserId = clientUser.Id,
            Title = "Koneksi database sempat timeout saat jam sibuk pagi",
            Description = "Terjadi sekitar pukul 08:30 WIB selama 3 menit.",
            Position = 1,
            DueDateUtc = DateTimeOffset.UtcNow.AddHours(4)
        };

        await db.Tickets.AddRangeAsync(t1, t2, t3);
        await db.SaveChangesAsync();

        await db.Checklists.AddRangeAsync(
            new TicketChecklistItem { TicketId = t1.Id, Title = "Reproduksi query invoice Tower B", IsCompleted = true, SortOrder = 1 },
            new TicketChecklistItem { TicketId = t1.Id, Title = "Perbaiki filter periode pada API portal", IsCompleted = false, SortOrder = 2 }
        );

        await db.Comments.AddRangeAsync(
            new TicketComment { TicketId = t1.Id, AuthorId = dev.Id, AuthorName = dev.FullName, AuthorRole = "Developer", IsInternalNote = false, Body = "Sedang kami investigasi pada query tagihan Tower B ya Bu Rina." },
            new TicketComment { TicketId = t1.Id, AuthorId = dev.Id, AuthorName = dev.FullName, AuthorRole = "Developer", IsInternalNote = true, Body = "Ditemukan bug di index tanggal jatuh tempo, sedang siapkan patch." }
        );

        await db.Activities.AddRangeAsync(
            new TicketActivity { TicketId = t1.Id, ActorName = clientUser.FullName, ActionText = "membuat tiket" },
            new TicketActivity { TicketId = t1.Id, ActorName = admin.FullName, ActionText = "menugaskan ke Sari Wijaya & memindahkan ke In Progress" }
        );

        await db.SaveChangesAsync();
    }
}
