package uk.bustracker.app;

import android.content.Context;
import android.webkit.CookieManager;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Asks the person's server for the next buses at their Home or Work stop (/api/next), using the sign-in the app already holds. Used by the widget and the ongoing notification. */
final class NextBusData {
    static final class Bus { String line = "", to = "", time = ""; int mins; }

    static final class Result {
        String stop = "";
        String error = null;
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
            JSONArray a = o.optJSONArray("buses");
            if (a != null) for (int i = 0; i < a.length(); i++) {
                JSONObject b = a.getJSONObject(i);
                Bus x = new Bus();
                x.line = b.optString("line");
                x.to = b.optString("to");
                x.time = b.optString("time");
                x.mins = b.optInt("mins");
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
}
