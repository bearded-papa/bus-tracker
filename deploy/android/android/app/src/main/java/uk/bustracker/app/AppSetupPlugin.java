package uk.bustracker.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What the setup guide and the "This app" screen (www/) need from Android: whether location (all the time), notifications and the battery setting are
 * allowed, a way to ask for each, and a way to sign out. The screens ask again for the status when they come back to the front, so the calls here
 * only start the Android prompt or settings screen and return.
 */
@CapacitorPlugin(name = "AppSetup")
public class AppSetupPlugin extends Plugin {

    private boolean has(String perm) {
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    private String location() {
        boolean fine = has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (!fine) return "none";
        if (Build.VERSION.SDK_INT < 29) return "always";
        return has(Manifest.permission.ACCESS_BACKGROUND_LOCATION) ? "always" : "foreground";
    }

    private boolean notifications() {
        if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) return false;
        return androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private boolean battery() {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject o = new JSObject();
        o.put("location", location());
        o.put("notifications", notifications());
        o.put("battery", battery());
        o.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(o);
    }

    /** kind: "location", "notifications" or "battery". Starts the Android prompt (or the settings screen where Android only allows that). */
    @PluginMethod
    public void request(PluginCall call) {
        String kind = call.getString("kind", "");
        final Activity a = getActivity();
        try {
            if ("location".equals(kind)) {
                String loc = location();
                if (loc.equals("none")) {
                    ActivityCompat.requestPermissions(a, new String[] {
                        Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, 4101);
                } else if (loc.equals("foreground")) {
                    if (Build.VERSION.SDK_INT == 29) {
                        ActivityCompat.requestPermissions(a, new String[] { Manifest.permission.ACCESS_BACKGROUND_LOCATION }, 4102);
                    } else {
                        openSettings(a);          // Android 11 and later: "Allow all the time" is chosen on the app's own settings page
                    }
                }
            } else if ("notifications".equals(kind)) {
                if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) {
                    ActivityCompat.requestPermissions(a, new String[] { Manifest.permission.POST_NOTIFICATIONS }, 4103);
                } else {
                    Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
                    a.startActivity(i);
                }
            } else if ("battery".equals(kind)) {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
                try { a.startActivity(i); } catch (Exception e) { a.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
            } else {
                call.reject("Unknown setting.");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open that Android screen: " + e.getMessage());
        }
    }

    private void openSettings(Activity a) {
        a.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())));
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try { openSettings(getActivity()); call.resolve(); } catch (Exception e) { call.reject("Could not open Android settings."); }
    }

    @PluginMethod
    public void lockStatus(PluginCall call) {
        JSObject o = new JSObject();
        o.put("available", AppLock.available(getContext()));
        o.put("on", AppLock.enabled(getContext()));
        call.resolve(o);
    }

    /** on=true asks for the fingerprint (or screen lock) once to prove it works, then turns the lock on; on=false turns it off. */
    @PluginMethod
    public void lockSet(final PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        if (!on) { AppLock.set(getContext(), false); call.resolve(); return; }
        getActivity().runOnUiThread(() -> AppLock.prompt(getActivity(),
            () -> { AppLock.set(getContext(), true); call.resolve(); },
            () -> call.reject("The lock was not turned on (no fingerprint or screen lock was confirmed).")));
    }

    @PluginMethod
    public void ongoingStatus(PluginCall call) {
        JSObject o = new JSObject();
        o.put("on", NextBusService.enabled(getContext()));
        call.resolve(o);
    }

    /** Turns the ongoing "next bus" notification on or off. */
    @PluginMethod
    public void ongoingSet(PluginCall call) {
        try {
            NextBusService.set(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not start it: " + e.getMessage());
        }
    }

    /** Forgets the sign-in: removes the site's cookies and stored data from this app, then opens the server again (its sign-in page). */
    @PluginMethod
    public void signOut(PluginCall call) {
        final String url = ServerAddressPlugin.saved(getContext());
        getActivity().runOnUiThread(() -> {
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
            WebStorage.getInstance().deleteAllData();
            if (!url.isEmpty()) getBridge().getWebView().loadUrl(url);
        });
        call.resolve();
    }

    /** Opens the saved server (used when the setup guide ends). */
    @PluginMethod
    public void openServer(PluginCall call) {
        final String url = ServerAddressPlugin.saved(getContext());
        if (url.isEmpty()) { call.reject("No server address is saved yet."); return; }
        getActivity().runOnUiThread(() -> getBridge().getWebView().loadUrl(url));
        call.resolve();
    }
}
