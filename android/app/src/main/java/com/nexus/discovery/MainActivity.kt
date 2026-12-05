package com.nexus.discovery

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.net.http.SslError
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private val preferences by lazy { getSharedPreferences("nexus-client", MODE_PRIVATE) }
    private var webView: WebView? = null
    private var progress: ProgressBar? = null
    private var serverOrigin: Uri? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(11, 16, 23)
        window.navigationBarColor = Color.rgb(11, 16, 23)

        val savedServer = preferences.getString(KEY_SERVER_URL, null)
        if (savedServer.isNullOrBlank()) {
            showSetup()
        } else {
            openServer(savedServer)
        }
    }

    private fun showSetup(error: String? = null) {
        webView?.stopLoading()
        webView?.destroy()
        webView = null
        progress = null

        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.rgb(11, 16, 23))
            isFillViewport = true
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(28), dp(36), dp(28), dp(36))
            minimumHeight = resources.displayMetrics.heightPixels
        }
        val brand = TextView(this).apply {
            text = "NEXUS"
            textSize = 13f
            letterSpacing = .24f
            setTextColor(Color.rgb(143, 227, 193))
            setTypeface(typeface, Typeface.BOLD)
        }
        val title = TextView(this).apply {
            text = "Возможности, которые легко пропустить."
            textSize = 31f
            setTextColor(Color.rgb(238, 243, 248))
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(18), 0, dp(10))
        }
        val subtitle = TextView(this).apply {
            text = "Подключи сервер NEXUS. Адрес можно изменить позже в настройках приложения."
            textSize = 15f
            setTextColor(Color.rgb(146, 162, 181))
            setPadding(0, 0, 0, dp(26))
        }
        val label = TextView(this).apply {
            text = "АДРЕС NEXUS"
            textSize = 10f
            letterSpacing = .12f
            setTextColor(Color.rgb(143, 227, 193))
            setPadding(0, 0, 0, dp(8))
        }
        val serverInput = EditText(this).apply {
            hint = "https://nexus.example.com"
            setSingleLine(true)
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            setText(preferences.getString(KEY_SERVER_URL, ""))
            setTextColor(Color.rgb(238, 243, 248))
            setHintTextColor(Color.rgb(104, 121, 139))
            setPadding(dp(14), dp(14), dp(14), dp(14))
            setBackgroundColor(Color.rgb(18, 26, 36))
        }
        val helper = TextView(this).apply {
            text = "Нужен HTTPS-адрес веб-клиента NEXUS. Токен пользователя вводится уже внутри приложения."
            textSize = 12f
            setTextColor(Color.rgb(146, 162, 181))
            setPadding(0, dp(10), 0, dp(12))
        }
        val message = TextView(this).apply {
            text = error.orEmpty()
            textSize = 12f
            setTextColor(Color.rgb(255, 157, 157))
            setPadding(0, 0, 0, dp(12))
            visibility = if (error.isNullOrBlank()) View.GONE else View.VISIBLE
        }
        val connect = Button(this).apply {
            text = "Подключиться"
            setTextColor(Color.rgb(9, 32, 24))
            setBackgroundColor(Color.rgb(143, 227, 193))
            setOnClickListener {
                val entered = serverInput.text.toString().trim().trimEnd('/')
                val parsed = Uri.parse(entered)
                if (parsed.scheme != "https" || parsed.host.isNullOrBlank() || parsed.userInfo != null ||
                    parsed.query != null || parsed.fragment != null) {
                    showSetup("Укажи корректный HTTPS-адрес без логина, пароля или параметров.")
                    return@setOnClickListener
                }
                preferences.edit().putString(KEY_SERVER_URL, entered).apply()
                openServer(entered)
            }
        }
        content.addView(brand)
        content.addView(title)
        content.addView(subtitle)
        content.addView(label)
        content.addView(serverInput, matchWidth())
        content.addView(helper)
        content.addView(message)
        content.addView(connect, matchWidth())
        scroll.addView(content)
        setContentView(scroll)
    }

    private fun openServer(url: String) {
        val base = Uri.parse(url)
        if (base.scheme != "https" || base.host.isNullOrBlank()) {
            showSetup("Адрес сервера должен начинаться с https://")
            return
        }
        serverOrigin = base

        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(11, 16, 23))
        }
        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(4), dp(12), dp(4))
            setBackgroundColor(Color.rgb(18, 26, 36))
        }
        val brand = TextView(this).apply {
            text = "NEXUS"
            textSize = 13f
            letterSpacing = .2f
            setTextColor(Color.rgb(143, 227, 193))
            setTypeface(typeface, Typeface.BOLD)
        }
        val settings = Button(this).apply {
            text = "Сервер"
            textSize = 12f
            setOnClickListener { showSetup() }
        }
        toolbar.addView(brand, LinearLayout.LayoutParams(0, dp(48), 1f))
        toolbar.addView(settings, wrapContent())

        val loading = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            visibility = View.GONE
        }
        progress = loading

        val browser = WebView(this)
        webView = browser
        browser.setBackgroundColor(Color.rgb(11, 16, 23))
        browser.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            userAgentString = "$userAgentString NEXUS-Android/0.1"
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                loading.visibility = if (newProgress in 1..99) View.VISIBLE else View.GONE
                loading.progress = newProgress
            }
        }
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url
                val origin = serverOrigin ?: return true
                val sameOrigin = target.scheme == origin.scheme &&
                    target.host.equals(origin.host, ignoreCase = true) &&
                    effectivePort(target) == effectivePort(origin)
                if (sameOrigin) return false
                if (target.scheme == "https" || target.scheme == "http") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, target)) }
                }
                return true
            }

            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                handler?.cancel()
                Toast.makeText(this@MainActivity, "Ошибка проверки защищённого соединения", Toast.LENGTH_LONG).show()
            }
        }

        page.addView(toolbar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54)))
        page.addView(loading, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)))
        page.addView(browser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(page)
        browser.loadUrl(url)
    }

    @Deprecated("Deprecated in Android API 33; retained for older system compatibility")
    override fun onBackPressed() {
        val browser = webView
        if (browser != null && browser.canGoBack()) {
            browser.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        webView?.apply {
            stopLoading()
            webChromeClient = null
            webViewClient = WebViewClient()
            destroy()
        }
        webView = null
        super.onDestroy()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
    private fun matchWidth() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    private fun wrapContent() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)

    private fun effectivePort(uri: Uri): Int = if (uri.port >= 0) uri.port else 443

    companion object {
        private const val KEY_SERVER_URL = "server_url"
    }
}
