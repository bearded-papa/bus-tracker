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

/** Asks the person's server for the next buses at their Home or Work stop (/api/next), using the sign-in the app already holds. Used by the widget and the ongoing notification. */
final class NextBusData {
    static final class Bus { String line = "", to = "", time = ""; int mins; int late; }

    static final class Result {
        String stop = "";
        String error = null;
        String leave = "";      // "Leave in 7 min" for the next daily leave-at journey, empty when none
        int leaveMins = -1;
        String rain = "";       // a rain / ice / wind line for the next hour, empty when nothing is worth saying
        long fetchedAt = System.currentTimeMillis();
        final List<Bus> buses = new ArrayList<>();
    }

    private NextBusData() {}

    static Result fetch(Context c) {
        Result r = new Result();
        String url = ServerAddressPlugin.saved(c);
        if (url.isEmpty()) { r.error = "Open Bus Tracker and set the server address."; return r; }
        HttpURLConnection h = null;
        try {
            String base = url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
            h = (HttpURLConnection) new URL(base + "/api/next?n=3").openConnection();
            h.setConnectTimeout(8000);
            h.setReadTimeout(8000);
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
            JSONObject o = new JSONObject(out.toString("UTF-8"));
            JSONObject st = o.optJSONObject("stop");
            if (st != null) r.stop = st.optString("name", "");
            if (o.optString("note").length() > 0) r.error = "Save a Home or Work pin or stop in Bus Tracker first.";
            JSONObject lv = o.optJSONObject("leave");
            if (lv != null) { r.leaveMins = lv.optInt("mins", -1); r.leave = lv.optString("name"); }
            r.rain = o.optString("rain", "");
            JSONArray a = o.optJSONArray("buses");
            if (a != null) for (int i = 0; i < a.length(); i++) {
                JSONObject b = a.getJSONObject(i);
                Bus x = new Bus();
                x.line = b.optString("line");
                x.to = b.optString("to");
                x.time = b.optString("time");
                x.mins = b.optInt("mins");
                x.late = b.optInt("late", 0);
                r.buses.add(x);
            }
            if (r.error == null && r.buses.isEmpty()) r.error = "No more buses today at " + (r.stop.isEmpty() ? "your stop" : r.stop) + ".";
        } catch (Exception e) {
            r.error = "No connection.";
        } finally {
            if (h != null) h.disconnect();
        }
        return r;
    }

    /** "5 min" or "now" for the minutes still to go, counted down from when the answer arrived. */
    static String in(Result r, Bus b) {
        int left = b.mins - (int) ((System.currentTimeMillis() - r.fetchedAt) / 60000L);
        return left <= 0 ? "now" : left + " min";
    }

    /** The one quiet extra line under the buses: "Leave in 7 min for Work · rain around 07:00. Take a coat." Empty when there is nothing to say. */
    static String extra(Result r) {
        StringBuilder t = new StringBuilder();
        if (r.leaveMins >= 0) {
            int left = r.leaveMins - (int) ((System.currentTimeMillis() - r.fetchedAt) / 60000L);
            t.append(left <= 0 ? "Leave now" : "Leave in " + left + " min").append(r.leave.isEmpty() ? "" : " for " + r.leave);
        }
        if (!r.rain.isEmpty()) t.append(t.length() > 0 ? " · " : "").append(r.rain);
        return t.toString();
    }

    // ---- the scrollable widget: Nearest to you, Home and Work, each with its stop and buses (/api/next/all) ----
    static final class Section { String label = "", stop = "", note = ""; final List<Bus> buses = new ArrayList<>(); }

    static final class All {
        String error = null;
        String leave = "", rain = "";
        int leaveMins = -1;
        long fetchedAt = System.currentTimeMillis();
        final List<Section> sections = new ArrayList<>();
    }

    /** The newest answer, kept so the widget's list can draw it without asking again. */
    static volatile All lastAll = null;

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

    static All fetchAll(Context c) {
        All r = new All();
        String url = ServerAddressPlugin.saved(c);
        if (url.isEmpty()) { r.error = "Open Bus Tracker and set the server address."; return r; }
        HttpURLConnection h = null;
        try {
            String base = url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
            Location w = where(c);
            String q = "/api/next/all?n=3" + (w == null ? "" : String.format(Locale.US, "&lat=%.5f&lon=%.5f", w.getLatitude(), w.getLongitude()));
            h = (HttpURLConnection) new URL(base + q).openConnection();
            h.setConnectTimeout(8000);
            h.setReadTimeout(8000);
            h.setInstanceFollowRedirects(false);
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
            JSONObject o = new JSONObject(out.toString("UTF-8"));
            JSONObject lv = o.optJSONObject("leave");
            if (lv != null) { r.leaveMins = lv.optInt("mins", -1); r.leave = lv.optString("name"); }
            r.rain = o.optString("rain", "");
            JSONArray ss = o.optJSONArray("sections");
            if (ss != null) for (int i = 0; i < ss.length(); i++) {
                JSONObject so = ss.getJSONObject(i);
                Section s = new Section();
                s.label = so.optString("label");
                JSONObject st = so.optJSONObject("stop");
                if (st != null) s.stop = st.optString("name", "");
                s.note = so.optString("note", "");
                JSONArray a = so.optJSONArray("buses");
                if (a != null) for (int k = 0; k < a.length(); k++) {
                    JSONObject b = a.getJSONObject(k);
                    Bus x = new Bus();
                    x.line = b.optString("line");
                    x.to = b.optString("to");
                    x.time = b.optString("time");
                    x.mins = b.optInt("mins");
                    x.late = b.optInt("late", 0);
                    s.buses.add(x);
                }
                if (s.buses.isEmpty() && s.note.isEmpty() && !s.stop.isEmpty()) s.note = "No more buses today.";
                r.sections.add(s);
            }
        } catch (Exception e) {
            r.error = "No connection.";
        } finally {
            if (h != null) h.disconnect();
        }
        return r;
    }

    /** "5 min" or "now" for a bus of the scrollable widget, counted down from when the answer arrived. */
    static String in(All r, Bus b) {
        int left = b.mins - (int) ((System.currentTimeMillis() - r.fetchedAt) / 60000L);
        return left <= 0 ? "now" : left + " min";
    }

    /** The quiet extra line for the scrollable widget: "Leave in 7 min for Work · rain around 07:00". Empty when there is nothing to say. */
    static String extra(All r) {
        StringBuilder t = new StringBuilder();
        if (r.leaveMins >= 0) {
            int left = r.leaveMins - (int) ((System.currentTimeMillis() - r.fetchedAt) / 60000L);
            t.append(left <= 0 ? "Leave now" : "Leave in " + left + " min").append(r.leave.isEmpty() ? "" : " for " + r.leave);
        }
        if (!r.rain.isEmpty()) t.append(t.length() > 0 ? " · " : "").append(r.rain);
        return t.toString();
    }
}
