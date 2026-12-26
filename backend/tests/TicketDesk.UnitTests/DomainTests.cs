using TicketDesk.Domain;
using Xunit;

namespace TicketDesk.UnitTests;

public sealed class DomainTests
{
    [Fact]
    public void Ticket_InitializesWithUtcTimestamp()
    {
        var t = new Ticket { Title = "Test issue" };
        Assert.Equal(TimeSpan.Zero, t.CreatedAtUtc.Offset);
    }
}
