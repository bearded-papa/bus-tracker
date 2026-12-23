package uk.bustracker.app;

import android.Manifest;
import android.content.pm.PackageManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The page tells the app when a trip is being followed: set({on:true}) starts the "Following your trip" service, set({on:false}) stops it.
 * The page only calls this when "Follow in your pocket" is switched on. Android only lets a foreground service start while the app is on screen,
 * so a refusal is reported back (ok:false) and the page tries again the next time the app is in front.
 */
@CapacitorPlugin(name = "TripTracking")
public class TripTrackingPlugin extends Plugin {

    @PluginMethod
    public void set(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        JSObject r = new JSObject();
        try {
            if (!on) {
                TripTrackingService.stop(getContext());
                r.put("ok", true);
            } else if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
                    && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                r.put("ok", false);
                r.put("why", "no location permission");
            } else {
                boolean stopped = getContext().getSharedPreferences("bt_track", android.content.Context.MODE_PRIVATE).getBoolean("stopped", false);
                if (!stopped && !TripTrackingService.running) TripTrackingService.start(getContext());
                r.put("ok", !stopped);
                if (stopped) r.put("why", "stopped from the notification");
            }
        } catch (Exception e) {   // for example Android 12+ refusing to start a service while the app is in the background
            r.put("ok", false);
            r.put("why", String.valueOf(e.getMessage()));
        }
        call.resolve(r);
    }

    /** The Stop button on the notification is remembered until the trip is no longer followed, so the page does not start it again at once. */
    @PluginMethod
    public void reset(PluginCall call) {
        getContext().getSharedPreferences("bt_track", android.content.Context.MODE_PRIVATE).edit().putBoolean("stopped", false).apply();
        TripTrackingService.stop(getContext());
        call.resolve();
    }
}
