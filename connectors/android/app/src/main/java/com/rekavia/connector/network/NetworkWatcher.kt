package com.rekavia.connector.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Memantau perpindahan jaringan (Wi-Fi <-> 4G/5G) agar WebSocket konektor
 * langsung menyambung ulang tanpa menunggu TCP timeout.
 * Wajib dipanggil stop() di Service.onDestroy() untuk mencegah leak callback.
 */
class NetworkWatcher(
    context: Context,
    private val scope: CoroutineScope,
    private val onNetworkSwitch: () -> Unit
) {
    private val cm = context.applicationContext
        .getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    private var registered = false
    private var lastNetworkId: String? = null
    private var debounceJob: Job? = null

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            val id = network.toString()
            if (lastNetworkId == null) {
                lastNetworkId = id
                return
            }
            if (lastNetworkId != id) {
                lastNetworkId = id
                scheduleReconnect()
            }
        }

        override fun onLost(network: Network) {
            if (lastNetworkId == network.toString()) {
                lastNetworkId = ""
            }
        }
    }

    private fun scheduleReconnect() {
        debounceJob?.cancel()
        debounceJob = scope.launch {
            delay(1500L)
            onNetworkSwitch()
        }
    }

    fun start() {
        if (registered) return
        val req = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        cm.registerNetworkCallback(req, callback)
        registered = true
    }

    fun stop() {
        debounceJob?.cancel()
        debounceJob = null
        if (!registered) return
        runCatching { cm.unregisterNetworkCallback(callback) }
        registered = false
    }
}
