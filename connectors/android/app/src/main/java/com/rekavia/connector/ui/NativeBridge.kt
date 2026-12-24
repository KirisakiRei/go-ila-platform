package com.rekavia.connector.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.browser.customtabs.CustomTabsIntent
import com.rekavia.connector.BuildConfig
import com.rekavia.connector.security.SecureVaultPrefs
import com.rekavia.connector.service.ConnectorForegroundService
import com.rekavia.connector.updater.AppUpdater
import mobilecore.Mobilecore
import org.json.JSONObject
import java.io.File

/**
 * Bridge aman antara dashboard web Rekavia (WebView) dan ConnectorForegroundService native.
 * Seluruh operasi sensitif memeriksa origin halaman aktif agar situs pihak ketiga
 * tidak pernah bisa memanggil kontrol konektor.
 */
class NativeBridge(
    context: Context,
    private val currentOriginProvider: () -> String?,
    private val onRequestStartService: () -> Unit
) {
    private val appContext = context.applicationContext
    private val prefs = SecureVaultPrefs(appContext)

    private fun isTrustedOrigin(): Boolean {
        val current = currentOriginProvider()?.trim() ?: return false
        val parsed = runCatching { Uri.parse(current) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase() ?: return false
        if (scheme != "https" && !(BuildConfig.DEBUG && scheme == "http")) {
            return false
        }
        val trusted = runCatching { Uri.parse(prefs.getServerUrl()).host?.lowercase() }.getOrNull()
            ?: return false
        val currentHost = parsed.host?.lowercase() ?: return false
        return currentHost == trusted || currentHost == "app.ilatrading.com" || currentHost == "api.ilatrading.com" || currentHost == "ilatrading.com" || currentHost == "rekavia.com"
    }

    private fun jsonError(msg: String): String =
        JSONObject().put("ok", false).put("error", msg).toString()

    @JavascriptInterface
    fun isAndroidApp(): Boolean = true

    @JavascriptInterface
    fun getStatusJson(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        return runCatching { Mobilecore.statusJSON() }
            .getOrElse { jsonError(it.message ?: "status error") }
    }

    @JavascriptInterface
    fun startService(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        onRequestStartService()
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun stopService(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        ConnectorForegroundService.stop(appContext)
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun setPaused(paused: Boolean): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        Mobilecore.setPaused(paused)
        return JSONObject().put("ok", true).put("paused", Mobilecore.isPaused()).toString()
    }

    @JavascriptInterface
    fun upsertAccountJson(rawJson: String): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        return runCatching {
            if (!Mobilecore.isRunning()) {
                val dataDir = File(appContext.filesDir, "rekavia_connector").absolutePath
                val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                Mobilecore.start(
                    dataDir,
                    prefs.getServerUrl(),
                    deviceName,
                    prefs.getOrCreateVaultMasterKeyHex()
                )
            }
            val saved = Mobilecore.upsertAccountJSON(rawJson)
            onRequestStartService()
            JSONObject().put("ok", true).put("account", JSONObject(saved)).toString()
        }.getOrElse { jsonError(it.message ?: "gagal menyimpan akun") }
    }

    @JavascriptInterface
    fun deleteAccount(id: String): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        return runCatching {
            Mobilecore.deleteAccount(id)
            JSONObject().put("ok", true).toString()
        }.getOrElse { jsonError(it.message ?: "gagal menghapus akun") }
    }

    @JavascriptInterface
    fun isBatteryOptimizationIgnored(): Boolean {
        val pm = appContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(appContext.packageName)
    }

    @SuppressLint("BatteryLife")
    @JavascriptInterface
    fun requestIgnoreBatteryOptimization(): Boolean {
        if (!isTrustedOrigin()) return false
        if (isBatteryOptimizationIgnored()) return true
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:${appContext.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return runCatching {
            appContext.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    @JavascriptInterface
    fun isAutoStartOnBoot(): Boolean =
        if (isTrustedOrigin()) prefs.isAutoStartOnBoot() else false

    @JavascriptInterface
    fun setAutoStartOnBoot(enabled: Boolean): Boolean {
        if (!isTrustedOrigin()) return false
        prefs.setAutoStartOnBoot(enabled)
        return true
    }

    @JavascriptInterface
    fun getUpdateStateJson(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        return AppUpdater.getStateJson()
    }

    @JavascriptInterface
    fun checkForUpdates(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        AppUpdater.checkAsync(appContext, prefs.getServerUrl())
        return AppUpdater.getStateJson()
    }

    @JavascriptInterface
    fun downloadAndInstallUpdate(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        AppUpdater.downloadAndInstallAsync(appContext, prefs.getServerUrl())
        return AppUpdater.getStateJson()
    }

    @JavascriptInterface
    fun getNotificationPrefsJson(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        return JSONObject()
            .put("enabled", prefs.isNotifEnabled())
            .put("signals", prefs.isNotifSignals())
            .put("positions", prefs.isNotifPositions())
            .put("connection", prefs.isNotifConnection())
            .put("sound", prefs.isNotifSound())
            .toString()
    }

    @JavascriptInterface
    fun setNotificationPrefsJson(rawJson: String): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        return runCatching {
            val obj = JSONObject(rawJson)
            val enabled = obj.optBoolean("enabled", prefs.isNotifEnabled())
            val signals = obj.optBoolean("signals", prefs.isNotifSignals())
            val positions = obj.optBoolean("positions", prefs.isNotifPositions())
            val connection = obj.optBoolean("connection", prefs.isNotifConnection())
            val sound = obj.optBoolean("sound", prefs.isNotifSound())
            prefs.setNotificationPrefs(enabled, signals, positions, connection, sound)
            JSONObject()
                .put("ok", true)
                .put(
                    "prefs",
                    JSONObject()
                        .put("enabled", enabled)
                        .put("signals", signals)
                        .put("positions", positions)
                        .put("connection", connection)
                        .put("sound", sound)
                )
                .toString()
        }.getOrElse { jsonError(it.message ?: "gagal menyimpan pengaturan notifikasi") }
    }

    @JavascriptInterface
    fun sendTestNotification(): String {
        if (!isTrustedOrigin()) return jsonError("untrusted origin")
        return runCatching {
            ConnectorForegroundService.showTestAlert(appContext)
            JSONObject().put("ok", true).toString()
        }.getOrElse { jsonError(it.message ?: "gagal mengirim notifikasi uji") }
    }

    @JavascriptInterface
    fun openNotificationSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        ConnectorForegroundService.ensureAlertChannel(appContext)
        val intent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, appContext.packageName)
            putExtra(Settings.EXTRA_CHANNEL_ID, ConnectorForegroundService.ALERT_CHANNEL_ID)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return runCatching {
            appContext.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    @JavascriptInterface
    fun openExternalUrl(url: String): Boolean {
        if (!isTrustedOrigin()) return false
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        if (uri.scheme != "https") return false
        return runCatching {
            val customTabs = CustomTabsIntent.Builder().build()
            customTabs.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            customTabs.launchUrl(appContext, uri)
            true
        }.getOrDefault(false)
    }
}
