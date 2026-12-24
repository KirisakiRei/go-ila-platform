package com.rekavia.connector.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.rekavia.connector.BuildConfig
import java.security.SecureRandom

/**
 * Menyimpan master key vault Go (32-byte acak) dan preferensi konektor
 * di Android Keystore melalui EncryptedSharedPreferences (AES-256-GCM).
 * Selalu menggunakan applicationContext agar tidak pernah membocorkan Activity.
 */
class SecureVaultPrefs(context: Context) {
    private val appContext = context.applicationContext

    private val prefs: SharedPreferences by lazy {
        val masterKey = MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            appContext,
            PREFS_FILE,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    /** Menghasilkan sekali lalu mengembalikan hex 32-byte untuk enkripsi vault.enc di Go core. */
    fun getOrCreateVaultMasterKeyHex(): String {
        val existing = prefs.getString(KEY_VAULT_MASTER, null)
        if (!existing.isNullOrBlank() && existing.length >= 64) {
            return existing
        }
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        val hex = bytes.joinToString("") { "%02x".format(it) }
        prefs.edit().putString(KEY_VAULT_MASTER, hex).apply()
        return hex
    }

    fun getServerUrl(): String {
        val raw = prefs.getString(KEY_SERVER_URL, BuildConfig.DEFAULT_SERVER_URL)
            ?.trim()
            ?.trimEnd('/')
        if (raw.isNullOrBlank() ||
            raw.equals("https://rekavia.com", ignoreCase = true) ||
            raw.equals("https://www.rekavia.com", ignoreCase = true) ||
            raw.equals("https://ilatrading.com", ignoreCase = true) ||
            raw.equals("https://www.ilatrading.com", ignoreCase = true)
        ) {
            if (!raw.isNullOrBlank()) {
                prefs.edit().putString(KEY_SERVER_URL, BuildConfig.DEFAULT_SERVER_URL).apply()
            }
            return BuildConfig.DEFAULT_SERVER_URL
        }
        return raw
    }

    fun setServerUrl(url: String) {
        val cleaned = url.trim().trimEnd('/')
        if (cleaned.startsWith("https://") || (BuildConfig.DEBUG && cleaned.startsWith("http://"))) {
            prefs.edit().putString(KEY_SERVER_URL, cleaned).apply()
        }
    }

    fun isAutoStartOnBoot(): Boolean = prefs.getBoolean(KEY_AUTO_START_BOOT, false)

    fun setAutoStartOnBoot(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_START_BOOT, enabled).apply()
    }

    fun isServiceDesired(): Boolean = prefs.getBoolean(KEY_SERVICE_DESIRED, false)

    fun setServiceDesired(desired: Boolean) {
        prefs.edit().putBoolean(KEY_SERVICE_DESIRED, desired).apply()
    }

    fun isNotifEnabled(): Boolean = prefs.getBoolean(KEY_NOTIF_ENABLED, true)
    fun isNotifSignals(): Boolean = prefs.getBoolean(KEY_NOTIF_SIGNALS, true)
    fun isNotifPositions(): Boolean = prefs.getBoolean(KEY_NOTIF_POSITIONS, true)
    fun isNotifConnection(): Boolean = prefs.getBoolean(KEY_NOTIF_CONNECTION, true)
    fun isNotifSound(): Boolean = prefs.getBoolean(KEY_NOTIF_SOUND, true)

    fun setNotificationPrefs(
        enabled: Boolean,
        signals: Boolean,
        positions: Boolean,
        connection: Boolean,
        sound: Boolean
    ) {
        prefs.edit()
            .putBoolean(KEY_NOTIF_ENABLED, enabled)
            .putBoolean(KEY_NOTIF_SIGNALS, signals)
            .putBoolean(KEY_NOTIF_POSITIONS, positions)
            .putBoolean(KEY_NOTIF_CONNECTION, connection)
            .putBoolean(KEY_NOTIF_SOUND, sound)
            .apply()
    }

    fun shouldShowAlert(tag: String, urlPath: String): Boolean {
        if (!isNotifEnabled()) return false
        val t = tag.trim().lowercase()
        val u = urlPath.trim().lowercase()
        if (t.startsWith("test:") || t.startsWith("update:")) return true
        if (t.startsWith("conn:") || t.startsWith("mt5:") || t.startsWith("connector:")) {
            return isNotifConnection()
        }
        if (t.startsWith("ila-pos-") || t.startsWith("pos-") || u.contains("/posisi") || u.contains("/jurnal")) {
            return isNotifPositions()
        }
        return isNotifSignals()
    }

    companion object {
        private const val PREFS_FILE = "rekavia_connector_keystore"
        private const val KEY_VAULT_MASTER = "vault_master_key_hex"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_AUTO_START_BOOT = "auto_start_boot"
        private const val KEY_SERVICE_DESIRED = "service_desired"
        private const val KEY_NOTIF_ENABLED = "notif_enabled"
        private const val KEY_NOTIF_SIGNALS = "notif_signals"
        private const val KEY_NOTIF_POSITIONS = "notif_positions"
        private const val KEY_NOTIF_CONNECTION = "notif_connection"
        private const val KEY_NOTIF_SOUND = "notif_sound"
    }
}
