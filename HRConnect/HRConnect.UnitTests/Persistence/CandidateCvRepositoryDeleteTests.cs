using FluentAssertions;
using HRConnect.Domain.Entities;
using HRConnect.Infrastructure.Persistence;
using HRConnect.Infrastructure.Repositories;
using Microsoft.EntityFrameworkCore;

namespace HRConnect.UnitTests.Persistence;

public class CandidateCvRepositoryDeleteTests
{
    private static ApplicationDbContext NewContext() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    [Fact]
    public async Task Delete_RemovesTheJobSuggestionsBuiltFromThatCv_AndKeepsOthers()
    {
        await using var context = NewContext();
        var candidateId = Guid.NewGuid();
        var cv = new CandidateCv { CvId = Guid.NewGuid(), CandidateId = candidateId, Title = "CV", CreationMethod = "UPLOAD", Status = "ACTIVE" };
        var otherCvId = Guid.NewGuid();
        CandidateJobMatch Match(Guid? cvId) => new()
        {
            CandidateJobMatchId = Guid.NewGuid(), CandidateId = candidateId, JobId = Guid.NewGuid(), CvId = cvId,
            Status = "GENERATED", GeneratedAt = DateTime.UtcNow, CreatedAt = DateTime.UtcNow,
        };
        context.CandidateCvs.Add(cv);
        context.CandidateJobMatches.AddRange(Match(cv.CvId), Match(cv.CvId), Match(otherCvId));
        await context.SaveChangesAsync();

        new CandidateCvRepository(context).Delete(cv);
        await context.SaveChangesAsync();

        (await context.CandidateCvs.AnyAsync(c => c.CvId == cv.CvId)).Should().BeFalse();
        (await context.CandidateJobMatches.CountAsync(m => m.CvId == cv.CvId)).Should().Be(0);
        (await context.CandidateJobMatches.CountAsync(m => m.CvId == otherCvId)).Should().Be(1);
    }
}
