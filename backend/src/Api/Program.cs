using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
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

static bool IsClient(ClaimsPrincipal u) => u.IsInRole("Client");
static bool IsAdmin(ClaimsPrincipal u) => u.IsInRole("Admin");
static Guid GetUserId(ClaimsPrincipal u) => Guid.TryParse(u.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : Guid.Empty;
static Guid? GetClientId(ClaimsPrincipal u) => Guid.TryParse(u.FindFirstValue("ClientId"), out var id) ? id : null;
static string GetActorName(ClaimsPrincipal u) => u.FindFirstValue("FullName") ?? u.Identity?.Name ?? "System";

app.MapGet("/health", () => Results.Ok(new { status = "Healthy", timestampUtc = DateTimeOffset.UtcNow })).AllowAnonymous();

// --- AUTH ---
app.MapPost("/api/v1/auth/login", async (LoginReq req, TicketDbContext db, IPasswordHasher<UserAccount> hasher, HttpContext http) =>
{
    var user = await db.Users.FirstOrDefaultAsync(u => u.Username == req.Username.Trim() && u.IsActive);
    if (user == null || hasher.VerifyHashedPassword(user, user.PasswordHash, req.Password) == PasswordVerificationResult.Failed)
        return Results.Unauthorized();

    var claims = new List<Claim>
    {
        new(ClaimTypes.NameIdentifier, user.Id.ToString()),
        new(ClaimTypes.Name, user.Username),
        new("FullName", user.FullName),
        new(ClaimTypes.Role, user.Role)
    };
    if (user.ClientId.HasValue) claims.Add(new("ClientId", user.ClientId.Value.ToString()));

    await http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Role, user.ClientId });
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

    string? clientName = null;
    if (user.ClientId.HasValue)
        clientName = await db.Clients.AsNoTracking().Where(c => c.Id == user.ClientId.Value).Select(c => c.Name).FirstOrDefaultAsync();

    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Email, user.Role, user.ClientId, clientName });
}).RequireAuthorization();

// --- META CONFIG (Stages, Priorities, Categories, Assignees) ---
app.MapGet("/api/v1/config/board", async (TicketDbContext db) =>
{
    var stages = await db.BoardStages.AsNoTracking().OrderBy(s => s.SortOrder).ToListAsync();
    var priorities = await db.Priorities.AsNoTracking().OrderBy(p => p.SortOrder).ToListAsync();
    var categories = await db.Categories.AsNoTracking().Where(c => c.IsActive).OrderBy(c => c.Name).ToListAsync();
    var assignees = await db.Users.AsNoTracking()
        .Where(u => u.IsActive && u.Role != "Client")
        .OrderBy(u => u.FullName)
        .Select(u => new { u.Id, u.FullName, u.Role })
        .ToListAsync();

    return Results.Ok(new { stages, priorities, categories, assignees });
}).RequireAuthorization();

// Stages CRUD (Admin)
app.MapPost("/api/v1/config/stages", async (StageReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (!IsAdmin(u)) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Name)) return Results.BadRequest(new { message = "Nama kolom wajib diisi." });

    if (req.IsDefaultInbox)
        await db.BoardStages.ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefaultInbox, false));

    var maxOrder = await db.BoardStages.Select(s => (int?)s.SortOrder).MaxAsync() ?? 0;
    var stage = new BoardStage
    {
        Name = req.Name.Trim(),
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
    if (!IsAdmin(u)) return Results.Forbid();
    var stage = await db.BoardStages.FirstOrDefaultAsync(s => s.Id == id);
    if (stage == null) return Results.NotFound();

    if (req.IsDefaultInbox && !stage.IsDefaultInbox)
        await db.BoardStages.Where(s => s.Id != id).ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefaultInbox, false));

    stage.Name = req.Name.Trim();
    stage.ColorHex = req.ColorHex;
    stage.SortOrder = req.SortOrder;
    stage.IsDefaultInbox = req.IsDefaultInbox;
    stage.IsClosedStage = req.IsClosedStage;
    await db.SaveChangesAsync();
    return Results.Ok(stage);
}).RequireAuthorization();

app.MapDelete("/api/v1/config/stages/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (!IsAdmin(u)) return Results.Forbid();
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
    if (!IsAdmin(u)) return Results.Forbid();
    var maxOrder = await db.Priorities.Select(p => (int?)p.SortOrder).MaxAsync() ?? 0;
    var item = new PriorityConfig { Name = req.Name.Trim(), ColorHex = req.ColorHex, SlaHours = Math.Max(1, req.SlaHours), SortOrder = maxOrder + 1 };
    db.Priorities.Add(item);
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapDelete("/api/v1/config/priorities/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (!IsAdmin(u)) return Results.Forbid();
    if (await db.Tickets.AnyAsync(t => t.PriorityId == id))
        return Results.Conflict(new { message = "Prioritas masih dipakai oleh tiket." });
    var item = await db.Priorities.FirstOrDefaultAsync(p => p.Id == id);
    if (item == null) return Results.NotFound();
    item.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

// Categories CRUD (Admin)
app.MapPost("/api/v1/config/categories", async (CategoryReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (!IsAdmin(u)) return Results.Forbid();
    var item = new CategoryConfig { Name = req.Name.Trim(), ColorHex = req.ColorHex, IsActive = true };
    db.Categories.Add(item);
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapDelete("/api/v1/config/categories/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (!IsAdmin(u)) return Results.Forbid();
    var item = await db.Categories.FirstOrDefaultAsync(c => c.Id == id);
    if (item == null) return Results.NotFound();
    item.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

// --- CLIENTS CRUD ---
app.MapGet("/api/v1/clients", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    var q = db.Clients.AsNoTracking().AsQueryable();
    if (IsClient(u))
    {
        var cid = GetClientId(u);
        q = cid.HasValue ? q.Where(c => c.Id == cid.Value) : q.Where(_ => false);
    }
    return Results.Ok(await q.OrderBy(c => c.Name).ToListAsync());
}).RequireAuthorization();

app.MapPost("/api/v1/clients", async (ClientReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (IsClient(u)) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Name)) return Results.BadRequest(new { message = "Nama client wajib diisi." });

    var count = await db.Clients.IgnoreQueryFilters().CountAsync();
    var client = new ClientOrg
    {
        Code = string.IsNullOrWhiteSpace(req.Code) ? $"CL-{count + 1:D2}" : req.Code.Trim().ToUpperInvariant(),
        Name = req.Name.Trim(),
        ContactPerson = req.ContactPerson?.Trim() ?? "",
        ContactEmail = req.ContactEmail?.Trim() ?? "",
        IsActive = req.IsActive
    };
    db.Clients.Add(client);
    await db.SaveChangesAsync();
    return Results.Ok(client);
}).RequireAuthorization();

app.MapPut("/api/v1/clients/{id:guid}", async (Guid id, ClientReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (IsClient(u)) return Results.Forbid();
    var client = await db.Clients.FirstOrDefaultAsync(c => c.Id == id);
    if (client == null) return Results.NotFound();

    client.Code = string.IsNullOrWhiteSpace(req.Code) ? client.Code : req.Code.Trim().ToUpperInvariant();
    client.Name = req.Name.Trim();
    client.ContactPerson = req.ContactPerson?.Trim() ?? "";
    client.ContactEmail = req.ContactEmail?.Trim() ?? "";
    client.IsActive = req.IsActive;
    client.UpdatedAtUtc = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();
    return Results.Ok(client);
}).RequireAuthorization();

app.MapDelete("/api/v1/clients/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (IsClient(u)) return Results.Forbid();
    if (await db.Tickets.AnyAsync(t => t.ClientId == id))
        return Results.Conflict(new { message = "Client masih memiliki tiket terkait." });
    var client = await db.Clients.FirstOrDefaultAsync(c => c.Id == id);
    if (client == null) return Results.NotFound();
    client.IsDeleted = true;
    await db.SaveChangesAsync();
    return Results.Ok();
}).RequireAuthorization();

// --- USERS CRUD (Admin) ---
app.MapGet("/api/v1/users", async (ClaimsPrincipal u, TicketDbContext db) =>
{
    if (!IsAdmin(u)) return Results.Forbid();
    var list = await (from usr in db.Users.AsNoTracking()
                      join cl in db.Clients.AsNoTracking() on usr.ClientId equals cl.Id into clJoin
                      from cl in clJoin.DefaultIfEmpty()
                      orderby usr.FullName
                      select new
                      {
                          usr.Id,
                          usr.Username,
                          usr.FullName,
                          usr.Email,
                          usr.Role,
                          usr.ClientId,
                          clientName = cl != null ? cl.Name : null,
                          usr.IsActive
                      }).ToListAsync();
    return Results.Ok(list);
}).RequireAuthorization();

app.MapPost("/api/v1/users", async (UserReq req, ClaimsPrincipal u, TicketDbContext db, IPasswordHasher<UserAccount> hasher) =>
{
    if (!IsAdmin(u)) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Username) || string.IsNullOrWhiteSpace(req.Password))
        return Results.BadRequest(new { message = "Username dan password wajib diisi." });

    if (await db.Users.AnyAsync(x => x.Username == req.Username.Trim()))
        return Results.Conflict(new { message = "Username sudah digunakan." });

    var user = new UserAccount
    {
        Username = req.Username.Trim(),
        FullName = string.IsNullOrWhiteSpace(req.FullName) ? req.Username.Trim() : req.FullName.Trim(),
        Email = req.Email?.Trim() ?? "",
        Role = req.Role is "Admin" or "Support" or "Developer" or "Client" ? req.Role : "Support",
        ClientId = req.Role == "Client" ? req.ClientId : null,
        IsActive = true
    };
    user.PasswordHash = hasher.HashPassword(user, req.Password);
    db.Users.Add(user);
    await db.SaveChangesAsync();
    return Results.Ok(new { user.Id, user.Username, user.FullName, user.Role });
}).RequireAuthorization();

// --- TICKETS (Board, Detail, Create, Move, Assign, Checklists, Comments) ---
app.MapGet("/api/v1/tickets", async (
    Guid? clientId,
    Guid? assigneeId,
    Guid? stageId,
    string? search,
    ClaimsPrincipal u,
    TicketDbContext db) =>
{
    var q = db.Tickets.AsNoTracking().AsQueryable();
    if (IsClient(u))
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

    var isClient = IsClient(u);
    var commentCounts = await db.Comments.AsNoTracking()
        .Where(c => ticketIds.Contains(c.TicketId) && (!isClient || !c.IsInternalNote))
        .GroupBy(c => c.TicketId)
        .Select(g => new { TicketId = g.Key, Count = g.Count() })
        .ToDictionaryAsync(x => x.TicketId, x => x.Count);

    var items = tickets.Select(t =>
    {
        stages.TryGetValue(t.StageId, out var st);
        priorities.TryGetValue(t.PriorityId, out var pr);
        CategoryConfig? cat = t.CategoryId.HasValue && categories.TryGetValue(t.CategoryId.Value, out var cVal) ? cVal : null;
        checklistCounts.TryGetValue(t.Id, out var chk);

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
            checklistTotal = chk?.Total ?? 0,
            checklistDone = chk?.Done ?? 0,
            commentCount = commentCounts.GetValueOrDefault(t.Id, 0)
        };
    });

    return Results.Ok(items);
}).RequireAuthorization();

app.MapGet("/api/v1/tickets/{id:guid}", async (Guid id, ClaimsPrincipal u, TicketDbContext db) =>
{
    var t = await db.Tickets.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var isClient = IsClient(u);
    if (isClient && GetClientId(u) != t.ClientId) return Results.Forbid();

    var checklists = await db.Checklists.AsNoTracking().Where(c => c.TicketId == id).OrderBy(c => c.SortOrder).ToListAsync();
    var comments = await db.Comments.AsNoTracking()
        .Where(c => c.TicketId == id && (!isClient || !c.IsInternalNote))
        .OrderBy(c => c.CreatedAtUtc)
        .ToListAsync();
    var activities = await db.Activities.AsNoTracking()
        .Where(a => a.TicketId == id)
        .OrderByDescending(a => a.CreatedAtUtc)
        .Take(30)
        .ToListAsync();

    return Results.Ok(new { ticket = t, checklists, comments, activities });
}).RequireAuthorization();

app.MapPost("/api/v1/tickets", async (CreateTicketReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(req.Title)) return Results.BadRequest(new { message = "Judul issue wajib diisi." });

    var isClient = IsClient(u);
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

    var ticket = new Ticket
    {
        TicketKey = $"TCK-{total + 1:D4}",
        ClientId = client.Id,
        StageId = stage.Id,
        PriorityId = priority.Id,
        CategoryId = req.CategoryId,
        AssigneeId = isClient ? null : req.AssigneeId,
        ReportedByUserId = GetUserId(u),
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
    if (IsClient(u)) return Results.Forbid();
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var changes = new List<string>();
    if (t.StageId != req.StageId)
    {
        var st = await db.BoardStages.FirstOrDefaultAsync(s => s.Id == req.StageId);
        if (st != null)
        {
            t.StageId = st.Id;
            t.ResolvedAtUtc = st.IsClosedStage ? DateTimeOffset.UtcNow : null;
            changes.Add($"memindahkan ke {st.Name}");
        }
    }
    if (t.AssigneeId != req.AssigneeId)
    {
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
    if (IsClient(u)) return Results.Forbid();
    var t = await db.Tickets.FirstOrDefaultAsync(x => x.Id == id);
    if (t == null) return Results.NotFound();

    var st = await db.BoardStages.FirstOrDefaultAsync(s => s.Id == req.StageId);
    if (st == null) return Results.BadRequest(new { message = "Kolom tujuan tidak ditemukan." });

    t.StageId = st.Id;
    t.Position = req.Position;
    t.ResolvedAtUtc = st.IsClosedStage ? DateTimeOffset.UtcNow : null;
    t.UpdatedAtUtc = DateTimeOffset.UtcNow;
    db.Activities.Add(new TicketActivity { TicketId = t.Id, ActorName = GetActorName(u), ActionText = $"memindahkan ke {st.Name}" });

    await db.SaveChangesAsync();
    return Results.Ok(t);
}).RequireAuthorization();

app.MapPost("/api/v1/tickets/{id:guid}/checklists", async (Guid id, ChecklistReq req, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (IsClient(u)) return Results.Forbid();
    if (string.IsNullOrWhiteSpace(req.Title)) return Results.BadRequest();
    var maxOrder = await db.Checklists.Where(c => c.TicketId == id).Select(c => (int?)c.SortOrder).MaxAsync() ?? 0;
    var item = new TicketChecklistItem { TicketId = id, Title = req.Title.Trim(), SortOrder = maxOrder + 1 };
    db.Checklists.Add(item);
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapPatch("/api/v1/checklists/{itemId:guid}/toggle", async (Guid itemId, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (IsClient(u)) return Results.Forbid();
    var item = await db.Checklists.FirstOrDefaultAsync(c => c.Id == itemId);
    if (item == null) return Results.NotFound();
    item.IsCompleted = !item.IsCompleted;
    await db.SaveChangesAsync();
    return Results.Ok(item);
}).RequireAuthorization();

app.MapDelete("/api/v1/checklists/{itemId:guid}", async (Guid itemId, ClaimsPrincipal u, TicketDbContext db) =>
{
    if (IsClient(u)) return Results.Forbid();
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

    var isClient = IsClient(u);
    if (isClient && GetClientId(u) != t.ClientId) return Results.Forbid();

    var comment = new TicketComment
    {
        TicketId = id,
        AuthorId = GetUserId(u),
        AuthorName = GetActorName(u),
        AuthorRole = u.FindFirstValue(ClaimTypes.Role) ?? "Support",
        IsInternalNote = !isClient && req.IsInternalNote,
        Body = req.Body.Trim()
    };
    db.Comments.Add(comment);
    await db.SaveChangesAsync();
    return Results.Ok(comment);
}).RequireAuthorization();

app.MapFallbackToFile("index.html");

app.Run();

public sealed record LoginReq(string Username, string Password);
public sealed record StageReq(string Name, string ColorHex, int SortOrder, bool IsDefaultInbox, bool IsClosedStage);
public sealed record PriorityReq(string Name, string ColorHex, int SlaHours);
public sealed record CategoryReq(string Name, string ColorHex);
public sealed record ClientReq(string Code, string Name, string ContactPerson, string ContactEmail, bool IsActive = true);
public sealed record UserReq(string Username, string Password, string FullName, string Email, string Role, Guid? ClientId);
public sealed record CreateTicketReq(Guid ClientId, Guid? StageId, Guid PriorityId, Guid? CategoryId, Guid? AssigneeId, string Title, string Description, DateTimeOffset? DueDateUtc);
public sealed record UpdateTicketReq(string Title, string Description, Guid StageId, Guid PriorityId, Guid? CategoryId, Guid? AssigneeId, DateTimeOffset? DueDateUtc);
public sealed record MoveTicketReq(Guid StageId, int Position);
public sealed record ChecklistReq(string Title);
public sealed record CommentReq(string Body, bool IsInternalNote);
