namespace TicketDesk.Domain;

public abstract class BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public DateTimeOffset CreatedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? UpdatedAtUtc { get; set; }
    public bool IsDeleted { get; set; }
}

public sealed class UserAccount : BaseEntity
{
    public string Username { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public string FullName { get; set; } = "";
    public string Email { get; set; } = "";
    public string WhatsApp { get; set; } = "";
    public string Role { get; set; } = "Support"; // Super User | Support | Developer | QA | Client
    public Guid? ClientId { get; set; }
    public bool IsActive { get; set; } = true;
    public bool EmailConfirmed { get; set; } = true;
    public string? EmailConfirmToken { get; set; }
    public DateTimeOffset? EmailConfirmExpiresUtc { get; set; }
    public bool MfaEnabled { get; set; }
    public string? MfaSecret { get; set; }
}

public sealed record ProjectPic(string Name, string Role, string Email, string WhatsApp, bool IsPrimary);

public sealed class ClientOrg : BaseEntity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string ContactPerson { get; set; } = "";
    public string ContactEmail { get; set; } = "";
    public string ContactWhatsApp { get; set; } = "";
    public string PicsJson { get; set; } = "[]";
    public bool IsActive { get; set; } = true;
}

// Config-driven Kanban stages (no hardcoded statuses)
public sealed class BoardStage : BaseEntity
{
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public string ColorHex { get; set; } = "#64748b";
    public int SortOrder { get; set; }
    public bool IsDefaultInbox { get; set; }
    public bool IsClosedStage { get; set; }
    public bool IsWaitingClientStage { get; set; }
}

// Config-driven Priorities & SLA
public sealed class PriorityConfig : BaseEntity
{
    public string Name { get; set; } = "";
    public string ColorHex { get; set; } = "#3b82f6";
    public int SlaHours { get; set; } = 24;
    public int SortOrder { get; set; }
}

// Config-driven Issue Categories / Modules
public sealed class CategoryConfig : BaseEntity
{
    public string Name { get; set; } = "";
    public string ColorHex { get; set; } = "#0ea5e9";
    public bool IsActive { get; set; } = true;
}

public sealed class Ticket : BaseEntity
{
    public string TicketKey { get; set; } = "";
    public Guid ClientId { get; set; }
    public Guid StageId { get; set; }
    public Guid PriorityId { get; set; }
    public Guid? CategoryId { get; set; }
    public Guid? AssigneeId { get; set; }
    public Guid ReportedByUserId { get; set; }
    public string ReporterName { get; set; } = "";
    public string ReporterEmail { get; set; } = "";
    public string ReporterWhatsApp { get; set; } = "";
    public string Title { get; set; } = "";
    public string Description { get; set; } = "";
    public int Position { get; set; }
    public DateTimeOffset? DueDateUtc { get; set; }
    public DateTimeOffset? ResolvedAtUtc { get; set; }
    public DateTimeOffset? WaitingSinceUtc { get; set; }
    public int FollowUpStep { get; set; }
    public string WaitingReason { get; set; } = ""; // Confirmation | PostReleaseNotify
    public bool IsArchived { get; set; }
    public DateTimeOffset? ArchivedAtUtc { get; set; }
    public string ArchivedByName { get; set; } = "";
    public string ArchiveReason { get; set; } = "";
}

public sealed class RoleConfig : BaseEntity
{
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public bool IsSystem { get; set; }
    public bool IsClientScope { get; set; }
    public string PermissionsJson { get; set; } = "[]";
}

public static class PermissionCatalog
{
    public sealed record PermissionDef(string Key, string Group, string Label);

    public static readonly PermissionDef[] All =
    [
        new("ticket.create", "Tiket", "Buat Tiket Baru"),
        new("ticket.edit", "Tiket", "Edit Detail Tiket"),
        new("ticket.move", "Tiket", "Pindah Kolom & Follow-Up"),
        new("ticket.assign", "Tiket", "Assign PIC / Developer"),
        new("ticket.internal_note", "Tiket", "Lihat & Tulis Catatan Internal"),
        new("ticket.archive", "Tiket", "Arsipkan & Pulihkan Tiket"),
        new("ticket.delete_permanent", "Tiket", "Hapus Permanen Tiket & File"),
        new("ticket.attachment_delete", "Tiket", "Hapus Lampiran Tiket"),
        new("client.view", "Master Project", "Lihat Daftar Project"),
        new("client.manage", "Master Project", "Tambah / Edit / Hapus Project"),
        new("user.manage", "User & RBAC", "Kelola Manajemen User"),
        new("role.manage", "User & RBAC", "Kelola Role & Hak Akses"),
        new("config.manage", "Konfigurasi", "Kelola Board, SLA, Kategori & Upload"),
        new("log.view", "Konfigurasi", "Lihat Log Aktivitas Sistem"),
        new("dashboard.view", "Dashboard & Report", "Lihat Dashboard Statistik"),
        new("report.view", "Dashboard & Report", "Lihat & Export Report Bulanan"),
        new("report.send", "Dashboard & Report", "Kirim Report Bulanan via Email & WA"),
        new("backup.view", "Backup Monitor", "Pantau Status & Log Backup Client"),
        new("backup.control", "Backup Monitor", "Kelola Agent, Trigger Backup & Update")
    ];

    public static readonly string[] AllKeys = All.Select(x => x.Key).ToArray();
}

public sealed class SystemSetting
{
    public string Key { get; set; } = "";
    public string Value { get; set; } = "";
    public string Description { get; set; } = "";
}

public sealed class SystemLog
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public DateTimeOffset CreatedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public string Category { get; set; } = "System"; // Email | WhatsApp | Auth | Ticket | Config | RBAC | Backup
    public string Level { get; set; } = "Info"; // Info | Success | Error
    public string ActorName { get; set; } = "";
    public string Target { get; set; } = "";
    public string Message { get; set; } = "";
}

public sealed class BackupAgentNode : BaseEntity
{
    public Guid? ClientId { get; set; }
    public string ServerName { get; set; } = "";
    public string ApiKey { get; set; } = "";
    public string AgentVersion { get; set; } = "";
    public double DriveFreeSpaceGb { get; set; }
    public double DriveTotalSpaceGb { get; set; }
    public string LastBackupStatus { get; set; } = "Pending";
    public DateTimeOffset? LastBackupTimeUtc { get; set; }
    public string LastErrorMessage { get; set; } = "";
    public DateTimeOffset? LastHeartbeatUtc { get; set; }
}

public sealed class BackupAgentLog
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid NodeId { get; set; }
    public string DatabaseName { get; set; } = "";
    public string Status { get; set; } = "";
    public string BackupType { get; set; } = "";
    public DateTimeOffset StartTimeUtc { get; set; }
    public int DurationSec { get; set; }
    public long FileSizeBytes { get; set; }
    public string ErrorMessage { get; set; } = "";
    public DateTimeOffset CreatedAtUtc { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class BackupAgentCommand
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid NodeId { get; set; }
    public string CommandType { get; set; } = ""; // RunBackup | SelfUpdate
    public string Status { get; set; } = "Pending"; // Pending | Dispatched | Completed | Failed
    public string CreatedByName { get; set; } = "";
    public string ResultMessage { get; set; } = "";
    public DateTimeOffset CreatedAtUtc { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ExecutedAtUtc { get; set; }
}

public sealed class TicketChecklistItem : BaseEntity
{
    public Guid TicketId { get; set; }
    public string Title { get; set; } = "";
    public bool IsCompleted { get; set; }
    public int SortOrder { get; set; }
}

public sealed class TicketComment : BaseEntity
{
    public Guid TicketId { get; set; }
    public Guid AuthorId { get; set; }
    public string AuthorName { get; set; } = "";
    public string AuthorRole { get; set; } = "";
    public bool IsInternalNote { get; set; }
    public string Body { get; set; } = "";
}

public sealed class TicketActivity : BaseEntity
{
    public Guid TicketId { get; set; }
    public string ActorName { get; set; } = "";
    public string ActionText { get; set; } = "";
}

public sealed class TicketAttachment : BaseEntity
{
    public Guid TicketId { get; set; }
    public string FileName { get; set; } = "";
    public string ContentType { get; set; } = "application/octet-stream";
    public long SizeBytes { get; set; }
    public string Sha256 { get; set; } = "";
    public string StoragePath { get; set; } = "";
    public string UploadedByName { get; set; } = "";
}
