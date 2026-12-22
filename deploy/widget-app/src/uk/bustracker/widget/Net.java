package uk.bustracker.widget;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Asks the server for the cards. Never call it on the main thread. */
final class Net {
    /** Fetches and keeps a new answer. Returns "" when it worked, otherwise what went wrong in plain words. The last good answer is kept. */
    static String fetch(Context c) {
        SharedPreferences p = Store.of(c);
        String url = p.getString("url", ""), key = p.getString("key", "");
        if (url.isEmpty()) return "Not set up yet";
        String err;
        try {
            String body = get(url + "/api/widget", key);
            new Cards(body);   // only keep an answer that can be read
            p.edit().putString("json", body).putLong("at", System.currentTimeMillis() / 1000).putString("err", "").commit();
            return "";
        } catch (Problem e) { err = e.getMessage();
        } catch (org.json.JSONException e) { err = "Bus Tracker sent something this app can't read";
        } catch (IOException e) { err = "Can't reach Bus Tracker";
        }
        p.edit().putString("err", err).commit();
        return err;
    }

    static final class Problem extends IOException { Problem(String m) { super(m); } }

    static String get(String url, String key) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setConnectTimeout(6000);
            h.setReadTimeout(12000);   // the server may wait 6 seconds for the live bus feed
            h.setInstanceFollowRedirects(false);   // a redirect is a sign-in page: the key must not follow it
            h.setUseCaches(false);
            h.setRequestProperty("X-Widget-Key", key);
            h.setRequestProperty("Accept", "application/json");
            int code = h.getResponseCode();
            String type = h.getContentType() == null ? "" : h.getContentType();
            if (code == 401 && type.contains("json")) throw new Problem("The code was turned off or replaced. Make a new one in Bus Tracker");
            if (code >= 300 && code < 400 || code == 401 || code == 403 || code == 200 && !type.contains("json")) throw new Problem("A sign-in page is in the way. Let /api/widget through in Pangolin");
            if (code == 404) throw new Problem("Bus Tracker needs updating first");
            if (code != 200) throw new Problem("Bus Tracker answered with error " + code);
            try (InputStream in = h.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] b = new byte[4096];
                for (int n; (n = in.read(b)) > 0; ) { out.write(b, 0, n); if (out.size() > 65536) throw new Problem("Bus Tracker's answer was too long"); }
                return out.toString("UTF-8");
            }
        } finally { h.disconnect(); }
    }
}
