using Windows.Networking.Connectivity;

namespace Cohub;

internal sealed class Network : IDisposable
{
    private readonly NetworkStatusChangedEventHandler handler;

    public Network(Action changed)
    {
        handler = _ => changed();
        NetworkInformation.NetworkStatusChanged += handler;
    }

    public static bool Online
    {
        get
        {
            try { return NetworkInformation.GetInternetConnectionProfile()?.GetNetworkConnectivityLevel() is { } level && level != NetworkConnectivityLevel.None; }
            catch (Exception error) when (error is System.Runtime.InteropServices.COMException or InvalidOperationException) { return true; }
        }
    }

    public void Dispose() => NetworkInformation.NetworkStatusChanged -= handler;
}
