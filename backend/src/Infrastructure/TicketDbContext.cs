using Microsoft.EntityFrameworkCore;
using TicketDesk.Domain;

namespace TicketDesk.Infrastructure;

public sealed class TicketDbContext : DbContext
{
    public TicketDbContext(DbContextOptions<TicketDbContext> options) : base(options) { }

    public DbSet<UserAccount> Users => Set<UserAccount>();
    public DbSet<RoleConfig> Roles => Set<RoleConfig>();
    public DbSet<ClientOrg> Clients => Set<ClientOrg>();
    public DbSet<BoardStage> BoardStages => Set<BoardStage>();
    public DbSet<PriorityConfig> Priorities => Set<PriorityConfig>();
    public DbSet<CategoryConfig> Categories => Set<CategoryConfig>();
    public DbSet<Ticket> Tickets => Set<Ticket>();
    public DbSet<TicketChecklistItem> Checklists => Set<TicketChecklistItem>();
    public DbSet<TicketComment> Comments => Set<TicketComment>();
    public DbSet<TicketActivity> Activities => Set<TicketActivity>();
    public DbSet<TicketAttachment> Attachments => Set<TicketAttachment>();
    public DbSet<SystemSetting> SystemSettings => Set<SystemSetting>();
    public DbSet<SystemLog> SystemLogs => Set<SystemLog>();
    public DbSet<BackupAgentNode> BackupNodes => Set<BackupAgentNode>();
    public DbSet<BackupAgentLog> BackupLogs => Set<BackupAgentLog>();
    public DbSet<BackupAgentCommand> BackupCommands => Set<BackupAgentCommand>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<UserAccount>(e =>
        {
            e.ToTable("Users", "sso");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.Username).IsUnique().HasFilter("[IsDeleted] = 0");
            e.Property(x => x.Username).HasMaxLength(80).IsRequired();
            e.Property(x => x.FullName).HasMaxLength(150);
            e.Property(x => x.Email).HasMaxLength(150);
            e.Property(x => x.Role).HasMaxLength(30).IsRequired();
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<RoleConfig>(e =>
        {
            e.ToTable("Roles", "sso");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.Name).IsUnique().HasFilter("[IsDeleted] = 0");
            e.Property(x => x.Name).HasMaxLength(40).IsRequired();
            e.Property(x => x.Description).HasMaxLength(200);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<ClientOrg>(e =>
        {
            e.ToTable("Clients", "clients");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.Code).IsUnique().HasFilter("[IsDeleted] = 0");
            e.Property(x => x.Code).HasMaxLength(30).IsRequired();
            e.Property(x => x.Name).HasMaxLength(150).IsRequired();
            e.Property(x => x.ContactPerson).HasMaxLength(120);
            e.Property(x => x.ContactEmail).HasMaxLength(150);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<BoardStage>(e =>
        {
            e.ToTable("BoardStages", "config");
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(80).IsRequired();
            e.Property(x => x.ColorHex).HasMaxLength(20);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<PriorityConfig>(e =>
        {
            e.ToTable("Priorities", "config");
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(60).IsRequired();
            e.Property(x => x.ColorHex).HasMaxLength(20);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<CategoryConfig>(e =>
        {
            e.ToTable("Categories", "config");
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(80).IsRequired();
            e.Property(x => x.ColorHex).HasMaxLength(20);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<Ticket>(e =>
        {
            e.ToTable("Tickets", "ticketing");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TicketKey).IsUnique();
            e.HasIndex(x => new { x.StageId, x.Position });
            e.HasIndex(x => x.ClientId);
            e.HasIndex(x => x.IsArchived);
            e.Property(x => x.TicketKey).HasMaxLength(30).IsRequired();
            e.Property(x => x.Title).HasMaxLength(300).IsRequired();
            e.HasOne<ClientOrg>().WithMany().HasForeignKey(x => x.ClientId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<BoardStage>().WithMany().HasForeignKey(x => x.StageId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<PriorityConfig>().WithMany().HasForeignKey(x => x.PriorityId).OnDelete(DeleteBehavior.Restrict);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<TicketChecklistItem>(e =>
        {
            e.ToTable("TicketChecklists", "ticketing");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TicketId);
            e.Property(x => x.Title).HasMaxLength(250).IsRequired();
            e.HasOne<Ticket>().WithMany().HasForeignKey(x => x.TicketId).OnDelete(DeleteBehavior.Cascade);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<TicketComment>(e =>
        {
            e.ToTable("TicketComments", "ticketing");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TicketId);
            e.HasOne<Ticket>().WithMany().HasForeignKey(x => x.TicketId).OnDelete(DeleteBehavior.Cascade);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<TicketActivity>(e =>
        {
            e.ToTable("TicketActivities", "ticketing");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TicketId);
            e.HasOne<Ticket>().WithMany().HasForeignKey(x => x.TicketId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<TicketAttachment>(e =>
        {
            e.ToTable("TicketAttachments", "ticketing");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.TicketId);
            e.HasIndex(x => x.Sha256);
            e.Property(x => x.FileName).HasMaxLength(260).IsRequired();
            e.Property(x => x.ContentType).HasMaxLength(120);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.StoragePath).HasMaxLength(300);
            e.HasOne<Ticket>().WithMany().HasForeignKey(x => x.TicketId).OnDelete(DeleteBehavior.Cascade);
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<SystemSetting>(e =>
        {
            e.ToTable("SystemSettings", "config");
            e.HasKey(x => x.Key);
            e.Property(x => x.Key).HasMaxLength(80);
        });

        b.Entity<SystemLog>(e =>
        {
            e.ToTable("SystemLogs", "config");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.CreatedAtUtc);
            e.Property(x => x.Category).HasMaxLength(40);
            e.Property(x => x.Level).HasMaxLength(20);
            e.Property(x => x.ActorName).HasMaxLength(150);
            e.Property(x => x.Target).HasMaxLength(200);
        });

        b.Entity<BackupAgentNode>(e =>
        {
            e.ToTable("AgentNodes", "backup");
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.ApiKey).IsUnique().HasFilter("[IsDeleted] = 0");
            e.Property(x => x.ServerName).HasMaxLength(120).IsRequired();
            e.Property(x => x.ApiKey).HasMaxLength(100).IsRequired();
            e.HasQueryFilter(x => !x.IsDeleted);
        });

        b.Entity<BackupAgentLog>(e =>
        {
            e.ToTable("AgentLogs", "backup");
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.NodeId, x.StartTimeUtc });
            e.HasOne<BackupAgentNode>().WithMany().HasForeignKey(x => x.NodeId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<BackupAgentCommand>(e =>
        {
            e.ToTable("AgentCommands", "backup");
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.NodeId, x.Status });
            e.HasOne<BackupAgentNode>().WithMany().HasForeignKey(x => x.NodeId).OnDelete(DeleteBehavior.Cascade);
        });
    }
}
