package uk.bustracker.app;

import android.content.Context;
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

/** Asks the person's server when to leave for the next repeats and planned trips (/api/next/leave), using the sign-in the app already holds. Used by the leave-by widget. */
final class LeaveData {
    static final class Item {
        String name = "", line = "", stop = "", kind = "";
        int leave, bus = -1;     // seconds of the day
    }

    static final class Answer {
        String error = null;
        boolean offline = false;
        long fetchedAt = System.currentTimeMillis();
        final List<Item> items = new ArrayList<>();
    }

    private LeaveData() {}

    private static final String PREFS = "bt_leave";

    static Answer fetch(Context c) {
        Answer r = new Answer();
        String url = ServerAddressPlugin.saved(c);
        if (url.isEmpty()) { r.error = "Open Bus Tracker and set the server address."; return r; }
        HttpURLConnection h = null;
        try {
            String base = url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
            h = (HttpURLConnection) new URL(base + "/api/next/leave?n=2").openConnection();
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
            c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("last", text).putLong("lastAt", r.fetchedAt).apply();     // kept for when the phone has no signal
        } catch (Exception e) {
            Answer old = lastAnswer(c);
            if (old != null) return old;
            r.items.clear();
            r.error = "No connection.";
        } finally {
            if (h != null) h.disconnect();
        }
        return r;
    }

    private static void parse(Answer r, String text) throws org.json.JSONException {
        JSONArray a = new JSONObject(text).optJSONArray("items");
        if (a == null) return;
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.getJSONObject(i);
            Item x = new Item();
            x.name = o.optString("name");
            x.line = o.optString("line");
            x.stop = o.optString("stop");
            x.kind = o.optString("kind");
            x.leave = o.optInt("leave");
            x.bus = o.isNull("bus") ? -1 : o.optInt("bus", -1);
            r.items.add(x);
        }
    }

    /** The last good answer, marked offline, if it is under 3 hours old; else null. Times are of the day, so one from another day is not used. */
    private static Answer lastAnswer(Context c) {
        try {
            android.content.SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String text = p.getString("last", null);
            long at = p.getLong("lastAt", 0);
            if (text == null || System.currentTimeMillis() - at > 3L * 3600000L) return null;
            java.util.Calendar a = java.util.Calendar.getInstance(), b = java.util.Calendar.getInstance();
            b.setTimeInMillis(at);
            if (a.get(java.util.Calendar.DAY_OF_YEAR) != b.get(java.util.Calendar.DAY_OF_YEAR)) return null;
            Answer r = new Answer();
            parse(r, text);
            r.fetchedAt = at;
            r.offline = true;
            return r;
        } catch (Exception e) {
            return null;
        }
    }

    /** "06:56" from a second of the day. */
    static String hm(int secs) {
        return String.format(Locale.UK, "%02d:%02d", (secs / 3600) % 24, (secs / 60) % 60);
    }

    /** The second line of an item: "328 at 06:59 · Chestnut Centre", or a plain word when no bus is known. */
    static String bus(Item x) {
        if (x.line.isEmpty() || x.bus < 0) return x.kind.equals("usual") ? "usual bus not found" : "no bus found";
        return x.line + " at " + hm(x.bus) + (x.stop.isEmpty() ? "" : " · " + x.stop);
    }

    /** "usual" before the exact bus is worked out, "planned" for a Last bus reminder, "" otherwise. */
    static String tag(Item x) {
        return x.kind.equals("usual") ? "usual" : x.kind.equals("planned") ? "planned" : "";
    }
}
