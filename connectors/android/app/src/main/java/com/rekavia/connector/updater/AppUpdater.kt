package com.rekavia.connector.updater

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.CookieManager
import androidx.core.content.FileProvider
import com.rekavia.connector.BuildConfig
import mobilecore.Mobilecore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Auto-updater dalam aplikasi untuk APK Android (tanpa Play Store & tanpa Firebase).
 * Mengunduh APK dari server resmi ILA Platform, memverifikasi SHA-256 secara ketat,
 * lalu membuka installer sistem Android lewat FileProvider.
 */
object AppUpdater {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Any()

    private var status: String = "idle" // idle | checking | available | downloading | ready | up_to_date | error
    private var latestVersion: String = ""
    private var latestVersionCode: Int = 0
    private var notes: String = ""
    private var downloadUrl: String = ""
    private var expectedSha256: String = ""
    private var expectedSize: Long = 0L
    private var progress: Int = 0
    private var errorMsg: String = ""
    private var readyFilePath: String = ""
    private var busy: Boolean = false

    fun getStateJson(): String = synchronized(lock) {
        JSONObject()
            .put("current_version", BuildConfig.VERSION_NAME)
            .put("current_version_code", BuildConfig.VERSION_CODE)
            .put("latest_version", latestVersion)
            .put("latest_version_code", latestVersionCode)
            .put("notes", notes)
            .put("status", status)
            .put("progress", progress)
            .put("error", errorMsg)
            .toString()
    }

    fun checkAsync(context: Context, serverUrl: String) {
        val appCtx = context.applicationContext
        synchronized(lock) {
            if (busy) return
            busy = true
            if (status != "ready") {
                status = "checking"
                errorMsg = ""
                progress = 0
            }
        }
        scope.launch {
            try {
                checkBlocking(appCtx, serverUrl)
            } finally {
                synchronized(lock) { busy = false }
            }
        }
    }

    fun downloadAndInstallAsync(context: Context, serverUrl: String) {
        val appCtx = context.applicationContext
        val existingReady = synchronized(lock) {
            if (status == "ready" && readyFilePath.isNotBlank()) File(readyFilePath) else null
        }
        if (existingReady != null && existingReady.exists() && fileMatchesSha256(existingReady, expectedSha256)) {
            launchInstaller(appCtx, existingReady)
            return
        }

        synchronized(lock) {
            if (busy) return
            busy = true
            status = "downloading"
            progress = 0
            errorMsg = ""
        }

        scope.launch {
            try {
                val needManifest = synchronized(lock) {
                    downloadUrl.isBlank() || expectedSha256.length != 64 || latestVersionCode <= BuildConfig.VERSION_CODE
                }
                if (needManifest) {
                    checkBlocking(appCtx, serverUrl)
                }

                val (urlStr, sha, verCode, sizeHint) = synchronized(lock) {
                    Quad(downloadUrl, expectedSha256, latestVersionCode, expectedSize)
                }
                if (verCode <= BuildConfig.VERSION_CODE || urlStr.isBlank() || sha.length != 64) {
                    return@launch
                }

                val updatesDir = File(appCtx.cacheDir, "updates").apply { mkdirs() }
                val targetFile = File(updatesDir, "ILAPlatform-$verCode.apk")
                if (targetFile.exists() && fileMatchesSha256(targetFile, sha)) {
                    synchronized(lock) {
                        readyFilePath = targetFile.absolutePath
                        status = "ready"
                        progress = 100
                        errorMsg = ""
                    }
                    launchInstaller(appCtx, targetFile)
                    return@launch
                }

                synchronized(lock) {
                    status = "downloading"
                    progress = 0
                    errorMsg = ""
                }

                val partFile = File(updatesDir, "ILAPlatform-$verCode.apk.part")
                if (partFile.exists()) partFile.delete()

                val conn = openAuthorizedDownload(urlStr)
                try {
                    val code = conn.responseCode
                    if (code == HttpURLConnection.HTTP_UNAUTHORIZED) {
                        setError("Unduhan APK gagal (HTTP 401): masuk ulang atau unduh dari halaman Akun")
                        return@launch
                    }
                    if (code != HttpURLConnection.HTTP_OK) {
                        setError("Unduhan APK gagal (HTTP $code)")
                        return@launch
                    }
                    val total = conn.contentLengthLong.takeIf { it > 0L } ?: sizeHint
                    val digest = MessageDigest.getInstance("SHA-256")
                    val buf = ByteArray(64 * 1024)
                    var written = 0L

                    conn.inputStream.use { input ->
                        FileOutputStream(partFile).use { output ->
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                output.write(buf, 0, read)
                                digest.update(buf, 0, read)
                                written += read
                                if (total > 0L) {
                                    val pct = ((written * 100L) / total).toInt().coerceIn(0, 99)
                                    synchronized(lock) { progress = pct }
                                }
                            }
                        }
                    }

                    val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
                    if (!actualSha.equals(sha, ignoreCase = true)) {
                        partFile.delete()
                        setError("Verifikasi SHA-256 APK tidak cocok")
                        return@launch
                    }
                    if (targetFile.exists()) targetFile.delete()
                    if (!partFile.renameTo(targetFile)) {
                        partFile.delete()
                        setError("Gagal menyiapkan berkas APK")
                        return@launch
                    }
                    cleanupOldApks(appCtx, targetFile.name)

                    synchronized(lock) {
                        readyFilePath = targetFile.absolutePath
                        status = "ready"
                        progress = 100
                        errorMsg = ""
                    }
                    launchInstaller(appCtx, targetFile)
                } finally {
                    conn.disconnect()
                }
            } catch (e: Exception) {
                setError(e.message ?: "Gagal mengunduh pembaruan")
            } finally {
                synchronized(lock) { busy = false }
            }
        }
    }

    private fun openAuthorizedDownload(urlStr: String): HttpURLConnection {
        val bearer = runCatching { Mobilecore.connectorAuthToken() }.getOrDefault("").trim()
        val cookie = runCatching { CookieManager.getInstance().getCookie(urlStr) }.getOrNull()?.trim().orEmpty()

        fun openWith(authHeader: String?, cookieHeader: String?): HttpURLConnection {
            return (URL(urlStr).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000
                readTimeout = 60_000
                instanceFollowRedirects = true
                if (!authHeader.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $authHeader")
                }
                if (!cookieHeader.isNullOrBlank()) {
                    setRequestProperty("Cookie", cookieHeader)
                }
            }
        }

        // Prioritaskan Bearer token konektor (bekerja walau sesi WebView kedaluwarsa),
        // lalu jatuh ke cookie sesi WebView bila token belum ada atau sudah dicabut.
        if (bearer.isNotBlank()) {
            val first = openWith(bearer, null)
            if (first.responseCode != HttpURLConnection.HTTP_UNAUTHORIZED || cookie.isBlank()) {
                return first
            }
            first.disconnect()
        }
        return openWith(null, cookie)
    }

    private fun checkBlocking(appCtx: Context, serverUrl: String) {
        val base = serverUrl.trim().trimEnd('/')
        val conn = (URL("$base/api/v1/connectors/latest").openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 10_000
        }
        try {
            if (conn.responseCode != HttpURLConnection.HTTP_OK) {
                setError("Gagal cek pembaruan (HTTP ${conn.responseCode})")
                return
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val root = JSONObject(body)
            val data = root.optJSONObject("data") ?: JSONObject()
            val apk = data.optJSONObject("android_apk")
            if (apk == null) {
                setUpToDate()
                return
            }
            val ver = apk.optString("version", "").trim()
            val verCode = apk.optInt("version_code", 0)
            val sha = apk.optString("sha256", "").trim().lowercase()
            val rawUrl = apk.optString("download_url", "/api/v1/connectors/downloads/android-apk").trim()
            val resolvedUrl = if (rawUrl.startsWith("/")) "$base$rawUrl" else rawUrl
            val noteText = apk.optString("notes", "").trim()
            val sizeBytes = apk.optLong("size_bytes", 0L)

            if (verCode <= BuildConfig.VERSION_CODE || ver.isBlank()) {
                cleanupOldApks(appCtx, null)
                setUpToDate()
                return
            }
            if (sha.length != 64) {
                setError("Checksum pembaruan tidak valid")
                return
            }
            if (!resolvedUrl.startsWith("https://") && !BuildConfig.DEBUG) {
                setError("Unduhan pembaruan wajib memakai HTTPS")
                return
            }

            val cached = File(File(appCtx.cacheDir, "updates"), "ILAPlatform-$verCode.apk")
            cleanupOldApks(appCtx, cached.name)
            val alreadyReady = cached.exists() && fileMatchesSha256(cached, sha)

            synchronized(lock) {
                latestVersion = ver
                latestVersionCode = verCode
                notes = noteText
                downloadUrl = resolvedUrl
                expectedSha256 = sha
                expectedSize = sizeBytes
                errorMsg = ""
                if (alreadyReady) {
                    readyFilePath = cached.absolutePath
                    status = "ready"
                    progress = 100
                } else {
                    status = "available"
                    progress = 0
                }
            }
        } catch (e: Exception) {
            setError("Tidak dapat mengecek pembaruan")
        } finally {
            conn.disconnect()
        }
    }

    /** Menghapus berkas APK unduhan versi lama atau .part di cache agar tidak menumpuk. */
    private fun cleanupOldApks(appCtx: Context, keepFileName: String?) {
        runCatching {
            val updatesDir = File(appCtx.cacheDir, "updates")
            if (!updatesDir.exists() || !updatesDir.isDirectory) return
            updatesDir.listFiles()?.forEach { f ->
                if (!f.isFile) return@forEach
                if (keepFileName != null && f.name == keepFileName) return@forEach
                f.delete()
            }
        }
    }

    private fun launchInstaller(appCtx: Context, apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appCtx.packageManager.canRequestPackageInstalls()) {
            val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${appCtx.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            runCatching { appCtx.startActivity(settingsIntent) }
            synchronized(lock) {
                errorMsg = "Izinkan pemasangan aplikasi dari ILA Platform, lalu ketuk Pasang Update."
            }
            return
        }

        val apkUri = FileProvider.getUriForFile(
            appCtx,
            "${appCtx.packageName}.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching {
            appCtx.startActivity(installIntent)
        }.onFailure {
            setError("Gagal membuka pemasang Android: ${it.message ?: "unknown"}")
        }
    }

    private fun setUpToDate() {
        synchronized(lock) {
            if (status != "ready") {
                status = "up_to_date"
                progress = 0
                errorMsg = ""
            }
        }
    }

    private fun setError(msg: String) {
        synchronized(lock) {
            if (status != "ready") {
                status = "error"
            }
            errorMsg = msg
        }
    }

    private fun fileMatchesSha256(file: File, expected: String): Boolean {
        if (expected.length != 64 || !file.exists()) return false
        return runCatching {
            val digest = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(64 * 1024)
            FileInputStream(file).use { input ->
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    digest.update(buf, 0, n)
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            actual.equals(expected, ignoreCase = true)
        }.getOrDefault(false)
    }

    private data class Quad(
        val url: String,
        val sha: String,
        val verCode: Int,
        val size: Long
    )
}
