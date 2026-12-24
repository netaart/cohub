namespace Cohub.Core;

public enum PageFailure { Offline, Unreachable }

public sealed class PageRecovery
{
    public static readonly IReadOnlyList<TimeSpan> RetryDelays =
        [TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(60)];

    public static readonly TimeSpan NetworkSettle = TimeSpan.FromSeconds(1);

    public static readonly TimeSpan RetryShownFor = TimeSpan.FromMilliseconds(600);

    private int attempts;
    private bool networkChanged;

    public PageFailure? Failure { get; private set; }
    public bool Retrying { get; private set; }

    public static PageFailure? Classify(int? status, bool online) => status switch
    {
        null => online ? PageFailure.Unreachable : PageFailure.Offline,
        502 or 503 or 504 => PageFailure.Unreachable,
        _ => null,
    };

    public void Fail(PageFailure failure)
    {
        Failure = failure;
        Retrying = false;
    }

    public bool BeginRetry()
    {
        if (Failure is null || Retrying) return false;
        Retrying = true;
        networkChanged = false;
        attempts++;
        return true;
    }

    public bool Divert()
    {
        if (!Retrying) return false;
        Retrying = false;
        return true;
    }

    public TimeSpan? NetworkChanged()
    {
        if (Failure is null) return null;
        networkChanged = true;
        return Retrying ? null : NetworkSettle;
    }

    public void Loaded()
    {
        Failure = null;
        Retrying = false;
        networkChanged = false;
        attempts = 0;
    }

    public TimeSpan? NextRetry => (Failure, Retrying, networkChanged) switch
    {
        (null, _, _) or (_, true, _) => null,
        (_, _, true) => NetworkSettle,
        (PageFailure.Unreachable, _, _) => RetryDelays[Math.Min(attempts, RetryDelays.Count - 1)],
        _ => null,
    };
}
