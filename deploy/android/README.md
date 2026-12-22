# Bus Tracker for Android (wrapper)

A thin Android app (Capacitor) that shows your own Bus Tracker server full screen. It is sideloaded: no Play Store.

- `www/` the setup screen (asks for the server address, checks it answers, saves it).
- `android/` the Android project. `ServerAddressPlugin.java` keeps the address; `MainActivity.java` opens it, and shows the setup screen when
  there is no address or the server cannot be reached. Long-press the app icon for "Change server".
- Built by `.github/workflows/android.yml`: pull requests that touch this folder build a debug APK (kept as a run artifact); running the workflow by hand
  on main publishes it to the `android-latest` pre-release for download on the phone.
- No keys or passwords live here. The APK is a debug build signed with the standard debug key.

Build by hand (needs Node 22, Java 21 and the Android SDK): `npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`.
