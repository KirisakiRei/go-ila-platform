package com.rekavia.connector.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.rekavia.connector.MainActivity
import com.rekavia.connector.R
import com.rekavia.connector.network.NetworkWatcher
import com.rekavia.connector.security.SecureVaultPrefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import mobilecore.Mobilecore
import java.io.File

/**
 * Service latar belakang murni (ZERO referensi Activity/WebView).
 * Menjalankan Go core WebSocket langsung ke server Rekavia + broker API dari IP perangkat,
 * tanpa Firebase dan dengan lifecycle bersih agar bebas memory leak.
 */
class ConnectorForegroundService : Service() {

    private val serviceJob = SupervisorJob()
    private val serviceScope = CoroutineScope(serviceJob + Dispatchers.IO)

    private lateinit var prefs: SecureVaultPrefs
    private var networkWatcher: NetworkWatcher? = null

    override fun onCreate() {
        super.onCreate()
        prefs = SecureVaultPrefs(applicationContext)
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                prefs.setServiceDesired(false)
                stopEngineAndSelf()
                return START_NOT_STICKY
            }
            ACTION_TOGGLE_PAUSE -> {
                val nextPaused = !Mobilecore.isPaused()
                Mobilecore.setPaused(nextPaused)
                updateNotification(
                    if (nextPaused) "Dijeda sementara"
                    else "Aktif - auto eksekusi dari connector"
                )
                return START_STICKY
            }
        }

        prefs.setServiceDesired(true)
        startInForeground("Menghubungkan ke ILA Platform...")

        serviceScope.launch {
            try {
                val dataDir = File(applicationContext.filesDir, "rekavia_connector").absolutePath
                val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                val keyHex = prefs.getOrCreateVaultMasterKeyHex()
                val serverUrl = prefs.getServerUrl()

                Mobilecore.start(dataDir, serverUrl, deviceName, keyHex)

                if (networkWatcher == null) {
                    networkWatcher = NetworkWatcher(applicationContext, serviceScope) {
                        if (Mobilecore.isRunning()) {
                            Mobilecore.onNetworkChanged()
                        }
                    }.also { it.start() }
                }

                val statusText = if (Mobilecore.isPaused()) {
                    "Dijeda sementara"
                } else {
                    "Aktif - auto eksekusi dari connector"
                }
                updateNotification(statusText)
            } catch (e: Exception) {
                updateNotification("Koneksi terputus, mencoba ulang...")
            }
        }

        return START_STICKY
    }

    private fun stopEngineAndSelf() {
        networkWatcher?.stop()
        networkWatcher = null
        serviceScope.launch {
            runCatching { Mobilecore.stop() }
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        networkWatcher?.stop()
        networkWatcher = null
        runCatching { Mobilecore.stop() }
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startInForeground(contentText: String) {
        val notification = buildNotification(contentText)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun updateNotification(contentText: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, buildNotification(contentText))
    }

    private fun buildNotification(contentText: String): Notification {
        val openIntent = Intent(applicationContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            applicationContext,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val pauseIntent = Intent(applicationContext, ConnectorForegroundService::class.java).apply {
            action = ACTION_TOGGLE_PAUSE
        }
        val pausePending = PendingIntent.getService(
            applicationContext,
            1,
            pauseIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(applicationContext, ConnectorForegroundService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            applicationContext,
            2,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val pauseLabel = if (Mobilecore.isPaused()) "Lanjutkan" else "Jeda"
        val largeIcon = runCatching {
            BitmapFactory.decodeResource(resources, R.mipmap.ic_launcher)
        }.getOrNull()

        return NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_ila)
            .setLargeIcon(largeIcon)
            .setContentTitle("ILA Platform Connector")
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPending)
            .addAction(0, pauseLabel, pausePending)
            .addAction(0, "Matikan", stopPending)
            .build()
    }

    private fun ensureNotificationChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notif_channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.notif_channel_desc)
            setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
    }

    companion object {
        private const val CHANNEL_ID = "rekavia_connector_channel"
        private const val NOTIFICATION_ID = 4102

        const val ACTION_START = "com.rekavia.connector.action.START"
        const val ACTION_STOP = "com.rekavia.connector.action.STOP"
        const val ACTION_TOGGLE_PAUSE = "com.rekavia.connector.action.TOGGLE_PAUSE"

        fun start(context: Context) {
            val intent = Intent(context.applicationContext, ConnectorForegroundService::class.java).apply {
                action = ACTION_START
            }
            ContextCompat.startForegroundService(context.applicationContext, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context.applicationContext, ConnectorForegroundService::class.java).apply {
                action = ACTION_STOP
            }
            context.applicationContext.startService(intent)
        }
    }
}
