# NEXUS Android client

This is the first native Android shell for the NEXUS web client.

## What it does

- Provides a native Android launcher and server-connection screen.
- Opens the NEXUS HTTPS web client inside a WebView.
- Stores the chosen server URL in app-private preferences.
- Keeps the existing NEXUS JWT sign-in flow inside the web client.
- Restricts the WebView to the configured HTTPS origin; external HTTP(S) links open in the system browser.
- Disables cleartext traffic, file access, mixed content and SSL-error bypasses.

## Build a debug APK

Requirements: JDK 17, Android SDK platform 35, Android build tools 35.0.0 and Gradle 8.9.

From the repository root:

```bash
gradle --no-daemon -p android assembleDebug
```

APK output:

`android/app/build/outputs/apk/debug/app-debug.apk`

The GitHub Actions workflow `.github/workflows/android-ci.yml` builds and uploads this APK for pull requests that change the Android project.

## First launch

1. Install the debug APK.
2. Enter the HTTPS origin where the NEXUS web client and authenticated API are served from.
3. Sign in with the user's JWT inside the NEXUS page.

The app deliberately does not point at the legacy search endpoint by default. That service does not yet expose the complete authenticated opportunity API used by the current client. A compatible API deployment must exist before the app can load a working personal feed.

## Current limitations

- This is a WebView client shell, not a fully native Compose interface.
- The backend URL is configured at first launch; no production URL is hard-coded.
- The APK build does not deploy or expose any backend service.
- Camera, location and push-notification integrations are not enabled.
