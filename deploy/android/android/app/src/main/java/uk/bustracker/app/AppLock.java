package uk.bustracker.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;

/** The optional fingerprint / screen-lock check when the app opens. Uses the phone's own prompt, so no fingerprint data is ever seen by the app. */
final class AppLock {
    static final String KEY = "lock";

    private AppLock() {}

    static boolean enabled(Context c) { return ServerAddressPlugin.prefs(c).getBoolean(KEY, false); }

    static void set(Context c, boolean on) { ServerAddressPlugin.prefs(c).edit().putBoolean(KEY, on).apply(); }

    /** True when this phone can ask for a fingerprint or screen lock (Android 9 and later, with a lock set up). */
    static boolean available(Context c) {
        if (Build.VERSION.SDK_INT < 28) return false;
        if (Build.VERSION.SDK_INT >= 30) {
            BiometricManager bm = c.getSystemService(BiometricManager.class);
            return bm != null && bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS;
        }
        KeyguardManager km = (KeyguardManager) c.getSystemService(Context.KEYGUARD_SERVICE);
        return km != null && km.isDeviceSecure();
    }

    /** Shows the phone's prompt. ok runs on success; fail runs when it is cancelled or fails. Both run on the main thread. */
    static void prompt(final Activity a, final Runnable ok, final Runnable fail) {
        if (!available(a)) { fail.run(); return; }
        BiometricPrompt.Builder b = new BiometricPrompt.Builder(a).setTitle("Bus Tracker").setSubtitle("Unlock to open the app");
        if (Build.VERSION.SDK_INT >= 30) {
            b.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        } else {
            b.setNegativeButton("Cancel", a.getMainExecutor(), (d, w) -> fail.run());
        }
        b.build().authenticate(new CancellationSignal(), a.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) { ok.run(); }
            @Override public void onAuthenticationError(int code, CharSequence msg) { fail.run(); }
        });
    }
}
