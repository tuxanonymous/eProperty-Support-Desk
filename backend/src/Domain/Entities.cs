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
    public string Role { get; set; } = "Support"; // Admin | Support | Developer | Client
    public Guid? ClientId { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class ClientOrg : BaseEntity
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string ContactPerson { get; set; } = "";
    public string ContactEmail { get; set; } = "";
    public bool IsActive { get; set; } = true;
}

// Config-driven Kanban stages (no hardcoded statuses)
public sealed class BoardStage : BaseEntity
{
    public string Name { get; set; } = "";
    public string ColorHex { get; set; } = "#64748b";
    public int SortOrder { get; set; }
    public bool IsDefaultInbox { get; set; }
    public bool IsClosedStage { get; set; }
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
    public string Title { get; set; } = "";
    public string Description { get; set; } = "";
    public int Position { get; set; }
    public DateTimeOffset? DueDateUtc { get; set; }
    public DateTimeOffset? ResolvedAtUtc { get; set; }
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
