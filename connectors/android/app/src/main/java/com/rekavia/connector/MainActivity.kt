package com.rekavia.connector

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import com.rekavia.connector.security.SecureVaultPrefs
import com.rekavia.connector.service.ConnectorForegroundService
import com.rekavia.connector.ui.NativeBridge
import com.rekavia.connector.updater.AppUpdater

/**
 * UI tipis berbasis WebView yang memuat dashboard web Rekavia (/app) dan
 * terpisah penuh dari ConnectorForegroundService agar tidak pernah memicu memory leak
 * saat layar mati atau aplikasi ditutup.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var prefs: SecureVaultPrefs
    private var webView: WebView? = null

    @Volatile
    private var currentUrl: String? = null

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        // Tetap jalankan Foreground Service meskipun izin notifikasi ditolak;
        // notifikasi hanya akan tersembunyi di Android 13+.
        ConnectorForegroundService.start(applicationContext)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = SecureVaultPrefs(applicationContext)

        val wv = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mediaPlaybackRequiresUserGesture = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false

            val bridge = NativeBridge(
                context = applicationContext,
                currentOriginProvider = { currentUrl },
                onRequestStartService = { startConnectorWithPermissionCheck() }
            )
            addJavascriptInterface(bridge, "ILANative")
            addJavascriptInterface(bridge, "RekaviaNative")

            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    currentUrl = url
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    currentUrl = url
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase().orEmpty()
                    if (scheme != "https" && !(BuildConfig.DEBUG && scheme == "http")) {
                        return true
                    }
                    val host = uri.host?.lowercase().orEmpty()
                    val trustedHost = runCatching { Uri.parse(prefs.getServerUrl()).host?.lowercase() }
                        .getOrNull().orEmpty()
                    // Seluruh halaman pihak ketiga (termasuk OAuth cTrader/Spotware) dibuka di
                    // Chrome Custom Tabs agar WebView yang membawa NativeBridge tidak pernah
                    // memuat origin eksternal.
                    if (host != trustedHost && host != "app.ilatrading.com" && host != "api.ilatrading.com" && host != "ilatrading.com" && host != "rekavia.com") {
                        openInCustomTab(uri)
                        return true
                    }
                    return false
                }
            }
        }

        webView = wv
        setContentView(wv)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val active = webView
                if (active != null && active.canGoBack()) {
                    active.goBack()
                } else {
                    finish()
                }
            }
        })

        // Jika service sebelumnya aktif, pastikan tetap menyala saat app dibuka
        if (prefs.isServiceDesired()) {
            startConnectorWithPermissionCheck()
        }

        val deepLinkUrl = resolveDeepLinkTarget(intent)
        val initialUrl = deepLinkUrl ?: resolveAppRoute("/")
        currentUrl = initialUrl
        wv.loadUrl(initialUrl)

        // Cek pembaruan APK di latar belakang saat aplikasi dibuka.
        AppUpdater.checkAsync(applicationContext, prefs.getServerUrl())
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val target = resolveDeepLinkTarget(intent)
        if (target != null) {
            currentUrl = target
            webView?.loadUrl(target)
        }
    }

    private fun resolveAppRoute(path: String): String {
        val base = prefs.getServerUrl().trimEnd('/')
        val host = runCatching { Uri.parse(base).host?.lowercase() }.getOrNull().orEmpty()
        val cleanPath = if (path.startsWith("/")) path else "/$path"
        return if (host.startsWith("app.")) "$base$cleanPath" else "$base/app$cleanPath"
    }

    private fun resolveDeepLinkTarget(intent: Intent?): String? {
        val data = intent?.data ?: return null
        if (data.scheme == "rekavia" && data.host == "oauth" && data.path?.startsWith("/ctrader") == true) {
            val code = data.getQueryParameter("code")
            if (!code.isNullOrBlank()) {
                return resolveAppRoute("/akun?code=${Uri.encode(code)}")
            }
        }
        return null
    }

    private fun startConnectorWithPermissionCheck() {
        runOnUiThread {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
                if (!granted) {
                    notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                    return@runOnUiThread
                }
            }
            ConnectorForegroundService.start(applicationContext)
        }
    }

    private fun openInCustomTab(uri: Uri) {
        runCatching {
            CustomTabsIntent.Builder().build().launchUrl(this, uri)
        }
    }

    override fun onPause() {
        runCatching { CookieManager.getInstance().flush() }
        super.onPause()
    }

    override fun onDestroy() {
        // Pembersihan total WebView agar tidak menyisakan referensi Activity di RAM
        webView?.let { wv ->
            (wv.parent as? ViewGroup)?.removeView(wv)
            wv.stopLoading()
            wv.removeJavascriptInterface("ILANative")
            wv.removeJavascriptInterface("RekaviaNative")
            wv.webViewClient = WebViewClient()
            wv.loadUrl("about:blank")
            wv.clearHistory()
            wv.removeAllViews()
            wv.destroy()
        }
        webView = null
        super.onDestroy()
    }
}
