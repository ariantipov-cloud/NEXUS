package com.nexus.app

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private val preferences by lazy { getSharedPreferences("nexus.app", MODE_PRIVATE) }
    private var webView: WebView? = null
    private lateinit var root: FrameLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(11, 16, 23)
        window.navigationBarColor = Color.rgb(11, 16, 23)
        root = FrameLayout(this)
        setContentView(root)

        val saved = preferences.getString(KEY_SERVER, null)
        if (saved != null && ServerUrlValidator.normalize(saved) != null) {
            openWorkspace(saved)
        } else {
            showServerSetup()
        }
    }

    private fun showServerSetup(message: String? = null) {
        webView?.let { (it.parent as? ViewGroup)?.removeView(it); it.destroy() }
        webView = null

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(28), dp(30), dp(28), dp(30))
            setBackgroundColor(Color.rgb(11, 16, 23))
        }
        val brand = TextView(this).apply {
            text = "NEXUS"
            textSize = 30f
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            letterSpacing = .16f
            setTextColor(Color.rgb(143, 227, 193))
        }
        val heading = TextView(this).apply {
            text = "Подключи рабочее пространство"
            textSize = 21f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            setPadding(0, dp(18), 0, dp(8))
        }
        val description = TextView(this).apply {
            text = "Введи HTTPS-адрес сервера NEXUS. Адрес можно изменить позже."
            textSize = 14f
            setTextColor(Color.rgb(165, 181, 198))
            setPadding(0, 0, 0, dp(22))
        }
        val input = EditText(this).apply {
            hint = "https://nexus.example.com"
            setSingleLine(true)
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            setTextColor(Color.WHITE)
            setHintTextColor(Color.rgb(116, 133, 152))
            setPadding(dp(14), dp(13), dp(14), dp(13))
            setBackgroundColor(Color.rgb(24, 35, 49))
            setText(preferences.getString(KEY_SERVER, "") ?: "")
        }
        val status = TextView(this).apply {
            text = message.orEmpty()
            textSize = 12f
            setTextColor(Color.rgb(255, 157, 157))
            setPadding(0, dp(12), 0, dp(8))
        }
        val connect = Button(this).apply {
            text = "Подключиться"
            isAllCaps = false
            setOnClickListener {
                val normalized = ServerUrlValidator.normalize(input.text.toString())
                if (normalized == null) {
                    status.text = "Нужен корректный HTTPS-адрес без логина, пароля и дополнительных путей."
                } else {
                    preferences.edit().putString(KEY_SERVER, normalized).apply()
                    openWorkspace(normalized)
                }
            }
        }
        content.addView(brand)
        content.addView(heading)
        content.addView(description)
        content.addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)))
        content.addView(status)
        content.addView(connect, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)))
        root.removeAllViews()
        root.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun openWorkspace(rawOrigin: String) {
        val origin = ServerUrlValidator.normalize(rawOrigin) ?: run {
            showServerSetup("Сохранённый адрес недействителен.")
            return
        }
        root.removeAllViews()

        val shell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(11, 16, 23))
        }
        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(4), dp(10), dp(4))
            setBackgroundColor(Color.rgb(16, 23, 33))
        }
        val title = TextView(this).apply {
            text = "NEXUS"
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = .12f
            setTextColor(Color.rgb(143, 227, 193))
        }
        val spacer = View(this)
        val changeServer = Button(this).apply {
            text = "Сервер"
            isAllCaps = false
            setOnClickListener { showServerSetup() }
        }
        toolbar.addView(title)
        toolbar.addView(spacer, LinearLayout.LayoutParams(0, 1, 1f))
        toolbar.addView(changeServer)

        val browser = WebView(this)
        webView = browser
        browser.setBackgroundColor(Color.rgb(11, 16, 23))
        browser.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        browser.webChromeClient = WebChromeClient()
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url
                val baseUri = Uri.parse(origin)
                val basePort = if (baseUri.port > 0) baseUri.port else 443
                val targetPort = if (target.port > 0) target.port else 443
                if (target.scheme == "https" && target.host.equals(baseUri.host, ignoreCase = true) && targetPort == basePort) return false
                return openExternal(target)
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                Toast.makeText(this@MainActivity, "Защищённое соединение не прошло проверку сертификата.", Toast.LENGTH_LONG).show()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    Toast.makeText(this@MainActivity, "Не удалось загрузить NEXUS. Проверь адрес и подключение.", Toast.LENGTH_LONG).show()
                }
            }
        }

        shell.addView(toolbar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)))
        shell.addView(browser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(shell, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        browser.loadUrl(origin)
    }

    private fun openExternal(uri: Uri): Boolean {
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
            true
        } catch (_: Exception) {
            true
        }
    }

    @Deprecated("Deprecated in Android API 33; retained for broad device compatibility")
    override fun onBackPressed() {
        val browser = webView
        if (browser != null && browser.canGoBack()) browser.goBack() else super.onBackPressed()
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
    }

    override fun onPause() {
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        webView?.let {
            (it.parent as? ViewGroup)?.removeView(it)
            it.stopLoading()
            it.destroy()
        }
        webView = null
        super.onDestroy()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val KEY_SERVER = "server_origin"
    }
}
