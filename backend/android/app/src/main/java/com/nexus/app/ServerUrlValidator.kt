package com.nexus.app

import android.net.Uri

object ServerUrlValidator {
    fun normalize(raw: String): String? {
        val value = raw.trim()
        if (value.isEmpty()) return null
        val uri = try { Uri.parse(value) } catch (_: Exception) { return null }
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (uri.host.isNullOrBlank() || uri.userInfo != null) return null
        if (!uri.path.isNullOrEmpty() && uri.path != "/") return null
        if (!uri.query.isNullOrEmpty() || !uri.fragment.isNullOrEmpty()) return null
        val port = if (uri.port > 0 && uri.port != 443) ":\u0024{uri.port}" else ""
        return "https://\u0024{uri.host.lowercase()}\u0024port"
    }
}
