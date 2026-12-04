package com.rekavia.connector.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.rekavia.connector.security.SecureVaultPrefs

/**
 * Menyalakan ulang ConnectorForegroundService secara otomatis setelah perangkat restart
 * hanya apabila user mengaktifkan opsi auto-start dan service sebelumnya memang berjalan.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }
        val prefs = SecureVaultPrefs(context.applicationContext)
        if (prefs.isAutoStartOnBoot() && prefs.isServiceDesired()) {
            ConnectorForegroundService.start(context.applicationContext)
        }
    }
}
