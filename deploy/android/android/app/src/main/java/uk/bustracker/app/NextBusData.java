package uk.bustracker.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.webkit.CookieManager;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Asks the person's server for the nearest stop and its next buses (/api/next/near), using the sign-in the app already holds. Used by the widget. */
final class NextBusData {
    static final class Bus {
        String line = "", to = "", time = "", veh = "";
        int mins, late, away = -1;
        boolean live, soon;
    }

    static final class Near {
        String error = null;
        String label = "", stop = "", note = "";
        int walk = -1;                 // minutes on foot to the stop, -1 when the phone's position is not known
        String leave = "", rain = "";
        boolean other = false;         // there is a stop across the road, so the arrows show
        int leaveMins = -1;
        long fetchedAt = System.currentTimeMillis();
        boolean offline = false;       // true when this is the last saved answer, shown because the phone could not reach the server
        final List<String> warns = new ArrayList<>();
        final List<Bus> buses = new ArrayList<>();
    }

    private NextBusData() {}

    static final String PREFS = "bt_widget";

    /** Which side of the road the widget shows: false = the nearest stop, true = the one across the road. Flipped by the arrows. */
    static boolean side(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("side", false); }

    static void flip(Context c) { c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("side", !side(c)).apply(); }

    /** The phone's last known position if location is allowed and it is under 30 minutes old, else null. Never asks for a new fix: the widget must stay cheap. */
    static Location where(Context c) {
        try {
            if (c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED
                && c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null;
            LocationManager lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
            Location best = null;
            for (String p : lm.getProviders(true)) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
            return best != null && System.currentTimeMillis() - best.getTime() <= 30L * 60000L ? best : null;
        } catch (Exception e) {
            return null;
        }
    }

    static Near fetch(Context c) {
        Near r = new Near();
        String url = ServerAddressPlugin.saved(c);
        if (url.isEmpty()) { r.error = "Open Bus Tracker and set the server address."; return r; }
        HttpURLConnection h = null;
        try {
            String base = url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
            Location w = where(c);
            String q = "/api/next/near?n=3" + (side(c) ? "&side=1" : "") + (w == null ? "" : String.format(Locale.US, "&lat=%.5f&lon=%.5f", w.getLatitude(), w.getLongitude()));
            h = (HttpURLConnection) new URL(base + q).openConnection();
            h.setConnectTimeout(8000);
            h.setReadTimeout(12000);
            h.setInstanceFollowRedirects(false);          // a redirect means the sign-in page is in the way
            h.setRequestProperty("Accept", "application/json");
            String cookie = null;
            try { cookie = CookieManager.getInstance().getCookie(base); } catch (Exception ignored) { }
            if (cookie != null) h.setRequestProperty("Cookie", cookie);
            int code = h.getResponseCode();
            if (code == 401 || code == 403 || (code >= 300 && code < 400)) { r.error = "Signed out. Open Bus Tracker to sign in."; return r; }
            if (code != 200) { r.error = "The server answered " + code + "."; return r; }
            InputStream in = h.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            String text = out.toString("UTF-8");
            parse(r, text);
            c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("last" + (side(c) ? 1 : 0), text).putLong("lastAt" + (side(c) ? 1 : 0), r.fetchedAt).apply();     // kept for when the phone has no signal
        } catch (Exception e) {
            Near old = lastAnswer(c);
            if (old != null) return old;
            r.error = "No connection.";
        } finally {
            if (h != null) h.disconnect();
        }
        return r;
    }

    /** Reads the server's /api/next/near answer into r. */
    private static void parse(Near r, String text) throws org.json.JSONException {
        JSONObject o = new JSONObject(text);
        r.label = o.optString("label");
        JSONObject st = o.optJSONObject("stop");
        if (st != null) r.stop = st.optString("name", "");
        r.note = o.optString("note", "");
        r.walk = o.optInt("walk", -1);
        JSONObject lv = o.optJSONObject("leave");
        if (lv != null) { r.leaveMins = lv.optInt("mins", -1); r.leave = lv.optString("name"); }
        r.rain = o.optString("rain", "");
        r.other = o.optBoolean("other", false);
        JSONArray ws = o.optJSONArray("warns");
        if (ws != null) for (int i = 0; i < ws.length(); i++) r.warns.add(ws.optString(i));
        JSONArray a = o.optJSONArray("buses");
        if (a != null) for (int i = 0; i < a.length(); i++) {
            JSONObject b = a.getJSONObject(i);
            Bus x = new Bus();
            x.line = b.optString("line");
            x.to = b.optString("to");
            x.veh = b.optString("veh", "");
            x.time = b.optString("time");
            x.mins = b.optInt("mins");
            x.late = b.optInt("late", 0);
            x.away = b.optInt("away", -1);
            x.live = b.optBoolean("live", false);
            x.soon = b.optBoolean("soon", false);
            r.buses.add(x);
        }
        if (r.buses.isEmpty() && r.note.isEmpty()) r.note = "No more buses today at " + (r.stop.isEmpty() ? "this stop" : r.stop) + ".";
    }

    /** The last good answer for the side now showing, marked offline, if it is under 3 hours old and still has a bus to come; else null. */
    private static Near lastAnswer(Context c) {
        try {
            String k = side(c) ? "1" : "0";
            android.content.SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String text = p.getString("last" + k, null);
            long at = p.getLong("lastAt" + k, 0);
            if (text == null || System.currentTimeMillis() - at > 3L * 3600000L) return null;
            Near r = new Near();
            parse(r, text);
            r.fetchedAt = at;
            r.offline = true;
            r.warns.clear();
            for (int i = r.buses.size() - 1; i >= 0; i--) if (left(r, r.buses.get(i)) < 0) r.buses.remove(i);      // gone by now
            return r.buses.isEmpty() ? null : r;
        } catch (Exception e) {
            return null;
        }
    }

    /** Minutes still to go for a bus, counted down from when the answer arrived. */
    static int left(Near r, Bus b) {
        return b.mins - (int) ((System.currentTimeMillis() - r.fetchedAt) / 60000L);
    }

    /** "16 min" or "now". */
    static String in(Near r, Bus b) {
        int l = left(r, b);
        return l <= 0 ? "now" : l + " min";
    }

    /** The small tag after a bus's minutes: "live · 2 stops", "+4 late" (a live bus behind its time) or "sched" (no live position). */
    static String tag(Bus b) {
        if (!b.live) return "sched";
        if (b.late >= 2) return "+" + b.late + " late";
        if (b.away >= 0) return "live · " + (b.away == 0 ? "here" : b.away + (b.away == 1 ? " stop" : " stops"));
        return "live";
    }

    /** The leave-in and rain line: "Leave in 7 min for Work · Rain now, 8°C. Take a coat." Empty when there is nothing to say. */
    static String extra(Near r) {
        StringBuilder t = new StringBuilder();
        if (r.leaveMins >= 0) {
            int left = r.leaveMins - (int) ((System.currentTimeMillis() - r.fetchedAt) / 60000L);
            t.append(left <= 0 ? "Leave now" : "Leave in " + left + " min").append(r.leave.isEmpty() ? "" : " for " + r.leave);
        }
        if (!r.rain.isEmpty()) t.append(t.length() > 0 ? " · " : "").append(r.rain);
        return t.toString();
    }
}
