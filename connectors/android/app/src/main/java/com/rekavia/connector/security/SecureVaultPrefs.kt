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

    fun getServerUrl(): String =
        prefs.getString(KEY_SERVER_URL, BuildConfig.DEFAULT_SERVER_URL)
            ?.trim()
            ?.trimEnd('/')
            .takeUnless { it.isNullOrBlank() }
            ?: BuildConfig.DEFAULT_SERVER_URL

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

    companion object {
        private const val PREFS_FILE = "rekavia_connector_keystore"
        private const val KEY_VAULT_MASTER = "vault_master_key_hex"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_AUTO_START_BOOT = "auto_start_boot"
        private const val KEY_SERVICE_DESIRED = "service_desired"
    }
}
