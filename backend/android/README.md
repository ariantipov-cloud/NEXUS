# NEXUS Android shell

The Android application is a small native container for the NEXUS installable web experience. The opportunity feed, evidence details and authenticated API remain served by the configured NEXUS HTTPS origin.

## Build

From the repository root:

```bash
gradle -p backend :android:app:testDebugUnitTest :android:app:assembleDebug
```

The debug APK is written to:

`backend/android/app/build/outputs/apk/debug/app-debug.apk`

GitHub Actions builds the same APK and publishes it as the `nexus-android-debug` workflow artifact for 14 days.

## First launch

1. Install the debug APK.
2. Enter the HTTPS origin of the deployed NEXUS server, for example `https://nexus.example.com`.
3. Connect. The NEXUS PWA opens inside the app.
4. Paste the user's valid JWT into the NEXUS connection screen.

The app does not hard-code a production server or embed credentials. The server origin is stored locally so the user does not need to enter it on every launch. Use the in-app **Сервер** control to change it.

## Security boundaries

- Only HTTPS origins are accepted.
- URL paths, query strings, fragments and embedded credentials are rejected.
- Cleartext traffic is disabled.
- WebView file/content access and mixed content are disabled.
- SSL certificate errors are rejected, never bypassed.
- Same-origin navigation remains in the app; external links open in the browser.
