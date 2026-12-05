package com.nexus.app

import java.net.URI

object ServerUrlValidator {
    fun normalize(raw: String): String? {
        val value = raw.trim()
        if (value.isEmpty()) return null
        val uri = try { URI(value) } catch (_: Exception) { return null }
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (uri.host.isNullOrBlank() || uri.rawUserInfo != null) return null
        if (!uri.rawPath.isNullOrEmpty() && uri.rawPath != "/") return null
        if (uri.rawQuery != null || uri.rawFragment != null) return null
        val port = if (uri.port > 0 && uri.port != 443) ":" + uri.port else ""
        return "https://" + uri.host.lowercase() + port
    }
}
