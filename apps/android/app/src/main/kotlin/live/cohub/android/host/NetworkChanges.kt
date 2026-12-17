package live.cohub.android.host

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities

class NetworkChanges(context: Context, private val changed: (usable: Boolean) -> Unit) {
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private var callback: ConnectivityManager.NetworkCallback? = null

    fun start() {
        if (callback != null) return
        val initial = connectivity.activeNetwork
        val watch = object : ConnectivityManager.NetworkCallback() {
            private var current: Network? = initial
            private var validated = initial?.let { isValidated(it) } ?: false

            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                val nowValidated = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                val replaced = network != current
                val becameValid = nowValidated && !validated
                current = network
                validated = nowValidated
                if (replaced || becameValid) changed(nowValidated)
            }

            override fun onLost(network: Network) {
                if (network != current) return
                current = null
                validated = false
                changed(false)
            }
        }
        connectivity.registerDefaultNetworkCallback(watch)
        callback = watch
    }

    fun stop() {
        callback?.let { connectivity.unregisterNetworkCallback(it) }
        callback = null
    }

    private fun isValidated(network: Network): Boolean =
        connectivity.getNetworkCapabilities(network)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
}
