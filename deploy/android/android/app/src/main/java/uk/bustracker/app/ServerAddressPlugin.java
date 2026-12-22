package uk.bustracker.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Keeps the address of the person's own Bus Tracker server on this phone and opens it. Used by the setup screen (www/setup.js). */
@CapacitorPlugin(name = "ServerAddress")
public class ServerAddressPlugin extends Plugin {
    static final String PREFS = "bustracker";
    static final String KEY = "server";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    /** The saved address, or an empty string. */
    static String saved(Context c) { return prefs(c).getString(KEY, ""); }

    /** Only a plain https address is accepted: no spaces, nothing but the site's own address. */
    static boolean valid(String url) {
        return url != null && url.matches("https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?");
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject o = new JSObject();
        o.put("url", saved(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String url = call.getString("url", "");
        if (!valid(url)) { call.reject("That is not a valid https address."); return; }
        prefs(getContext()).edit().putString(KEY, url).apply();
        call.resolve();
        if (Boolean.FALSE.equals(call.getBoolean("open", true))) return;      // the setup guide saves first and opens the site when it ends
        final String target = url;
        getActivity().runOnUiThread(() -> getBridge().getWebView().loadUrl(target));
    }
}
