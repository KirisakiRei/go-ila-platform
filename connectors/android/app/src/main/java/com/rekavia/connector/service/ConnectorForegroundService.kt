package com.rekavia.connector.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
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
import mobilecore.AlertListener
import mobilecore.Mobilecore
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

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
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var powerReceiverRegistered = false
    @Volatile
    private var lastRecoverAtMs: Long = 0L

    private val powerStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            if (action != PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED && action != Intent.ACTION_SCREEN_ON) {
                return
            }
            val now = System.currentTimeMillis()
            if (now - lastRecoverAtMs < 5_000L) return
            serviceScope.launch {
                if (!Mobilecore.isRunning() || Mobilecore.isPaused()) return@launch
                if (hasDisconnectedAccount()) {
                    lastRecoverAtMs = System.currentTimeMillis()
                    runCatching { Mobilecore.onNetworkChanged() }
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = SecureVaultPrefs(applicationContext)
        ensureNotificationChannel()
        ensureAlertNotificationChannel()
        registerPowerReceiver()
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
                if (nextPaused) {
                    releaseLocks()
                } else {
                    acquireLocks()
                }
                updateNotification(
                    if (nextPaused) "Dijeda sementara"
                    else "Aktif - auto eksekusi dari connector"
                )
                return START_STICKY
            }
        }

        prefs.setServiceDesired(true)
        startInForeground("Menghubungkan ke ILA Platform...")
        if (!Mobilecore.isPaused()) {
            acquireLocks()
        }

        serviceScope.launch {
            try {
                val dataDir = File(applicationContext.filesDir, "rekavia_connector").absolutePath
                val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                val keyHex = prefs.getOrCreateVaultMasterKeyHex()
                val serverUrl = prefs.getServerUrl()

                Mobilecore.start(dataDir, serverUrl, deviceName, keyHex)
                Mobilecore.setAlertListener(object : AlertListener {
                    override fun onAlert(payloadJSON: String) {
                        showAlertNotification(payloadJSON)
                    }
                })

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
        releaseLocks()
        runCatching { Mobilecore.setAlertListener(null) }
        networkWatcher?.stop()
        networkWatcher = null
        serviceScope.launch {
            runCatching { Mobilecore.stop() }
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        unregisterPowerReceiver()
        releaseLocks()
        runCatching { Mobilecore.setAlertListener(null) }
        networkWatcher?.stop()
        networkWatcher = null
        runCatching { Mobilecore.stop() }
        serviceScope.cancel()
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    private fun acquireLocks() {
        runCatching {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ila:connector_wakelock").apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire()
            }
        }
        runCatching {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm.createWifiLock(mode, "ila:connector_wifilock").apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        }
    }

    private fun releaseLocks() {
        runCatching {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        }
        runCatching {
            if (wifiLock?.isHeld == true) {
                wifiLock?.release()
            }
        }
    }

    private fun registerPowerReceiver() {
        if (powerReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED)
            addAction(Intent.ACTION_SCREEN_ON)
        }
        runCatching {
            ContextCompat.registerReceiver(
                this,
                powerStateReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            powerReceiverRegistered = true
        }
    }

    private fun unregisterPowerReceiver() {
        if (!powerReceiverRegistered) return
        runCatching { unregisterReceiver(powerStateReceiver) }
        powerReceiverRegistered = false
    }

    private fun hasDisconnectedAccount(): Boolean {
        return runCatching {
            val root = JSONObject(Mobilecore.statusJSON())
            val arr = root.optJSONArray("accounts") ?: return false
            for (i in 0 until arr.length()) {
                val acc = arr.optJSONObject(i) ?: continue
                if (!acc.optBoolean("enabled", true)) continue
                if (!acc.optBoolean("server_connected", false) || !acc.optBoolean("broker_connected", false)) {
                    return true
                }
            }
            false
        }.getOrDefault(false)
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

    private fun ensureAlertNotificationChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(ALERT_CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            ALERT_CHANNEL_ID,
            "Notifikasi Trading & Konektor",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Peringatan sinyal trading, eksekusi order, dan status koneksi broker."
            enableVibration(true)
            setShowBadge(true)
        }
        nm.createNotificationChannel(channel)
    }

    private fun showAlertNotification(payloadJSON: String) {
        runCatching {
            val obj = JSONObject(payloadJSON)
            val title = obj.optString("title", "ILA Platform").trim().ifEmpty { "ILA Platform" }
            val body = obj.optString("body", "").trim()
            val tag = obj.optString("tag", "").trim()
            val urlPath = obj.optString("url", "").trim()
            if (body.isEmpty() && title == "ILA Platform") return
            if (!prefs.shouldShowAlert(tag, urlPath)) return
            dispatchAlertNotification(applicationContext, title, body, tag, prefs.isNotifSound())
        }
    }

    companion object {
        private const val CHANNEL_ID = "rekavia_connector_channel"
        const val ALERT_CHANNEL_ID = "ila_alerts_channel"
        private const val NOTIFICATION_ID = 4102
        private const val ALERT_ID_BASE = 5000
        private val alertSeq = AtomicInteger(0)

        fun ensureAlertChannel(context: Context) {
            val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(ALERT_CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                ALERT_CHANNEL_ID,
                "Notifikasi Trading & Konektor",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Peringatan sinyal trading, eksekusi order, dan status koneksi broker."
                enableVibration(true)
                setShowBadge(true)
            }
            nm.createNotificationChannel(channel)
        }

        fun dispatchAlertNotification(
            context: Context,
            title: String,
            body: String,
            tag: String,
            withSound: Boolean
        ) {
            val appCtx = context.applicationContext
            ensureAlertChannel(appCtx)
            val openIntent = Intent(appCtx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val notifId = if (tag.isNotEmpty()) {
                ALERT_ID_BASE + (tag.hashCode() and 0x7fff)
            } else {
                ALERT_ID_BASE + (alertSeq.incrementAndGet() % 1000)
            }
            val openPending = PendingIntent.getActivity(
                appCtx,
                notifId,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val largeIcon = runCatching {
                BitmapFactory.decodeResource(appCtx.resources, R.mipmap.ic_launcher)
            }.getOrNull()

            val builder = NotificationCompat.Builder(appCtx, ALERT_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_ila)
                .setLargeIcon(largeIcon)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(openPending)
            if (withSound) {
                builder.setDefaults(NotificationCompat.DEFAULT_ALL)
            } else {
                builder.setSilent(true)
            }

            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(notifId, builder.build())
        }

        fun showTestAlert(context: Context) {
            val prefs = SecureVaultPrefs(context.applicationContext)
            dispatchAlertNotification(
                context = context.applicationContext,
                title = "Tes Notifikasi Android",
                body = "Notifikasi ILA Platform aktif dan siap menerima alert trading serta status broker.",
                tag = "test:android",
                withSound = prefs.isNotifSound()
            )
        }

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
