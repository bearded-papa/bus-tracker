package uk.bustracker.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The widget. It draws the last answer straight away, asks the server for a new one, and sets an alarm for the next card change or check.
 * The alarms do not wake the phone: a late one fires as soon as the screen comes on, which is when somebody can see the widget.
 */
public class Widget extends AppWidgetProvider {
    static final String TICK = "uk.bustracker.widget.TICK";

    @Override public void onReceive(final Context c, Intent i) {
        super.onReceive(c, i);
        String a = i.getAction();
        if (AppWidgetManager.ACTION_APPWIDGET_DISABLED.equals(a)) { alarms(c).cancel(tick(c)); return; }
        if (AppWidgetManager.ACTION_APPWIDGET_DELETED.equals(a) || AppWidgetManager.ACTION_APPWIDGET_ENABLED.equals(a)) return;
        final Context app = c.getApplicationContext();
        if (ids(app).length == 0) return;
        draw(app);
        if (AppWidgetManager.ACTION_APPWIDGET_OPTIONS_CHANGED.equals(a)) return;   // only resized
        final PendingResult hold = goAsync();
        new Thread(() -> {
            try { Net.fetch(app); draw(app); plan(app); } finally { if (hold != null) hold.finish(); }
        }).start();
    }

    static int[] ids(Context c) { return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, Widget.class)); }
    private static AlarmManager alarms(Context c) { return c.getSystemService(AlarmManager.class); }
    private static PendingIntent tick(Context c) {
        return PendingIntent.getBroadcast(c, 1, new Intent(c, Widget.class).setAction(TICK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void plan(Context c) {
        SharedPreferences p = Store.of(c);
        if (p.getString("url", "").isEmpty()) return;
        long now = System.currentTimeMillis() / 1000;
        long at = nextTick(p.getString("json", ""), now) * 1000;
        AlarmManager am = alarms(c);
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExact(AlarmManager.RTC, at, tick(c));
        else am.set(AlarmManager.RTC, at, tick(c));
    }

    /** When to look again: at the server's say so, or when the card on show changes if that is sooner. */
    static long nextTick(String json, long now) {
        try {
            Cards k = new Cards(json);
            long change = k.change(now), check = now + k.check;
            return change > 0 && change < check ? change + 1 : check;
        } catch (JSONException e) { return now + 900; }
    }

    static void draw(Context c) {
        int[] ids = ids(c);
        if (ids.length > 0) AppWidgetManager.getInstance(c).updateAppWidget(ids, views(c, System.currentTimeMillis()));
    }

    /** Two shapes: a short widget drops the top line, the second line of text and the rain note so nothing is cut in half. */
    static RemoteViews views(Context c, long ms) {
        if (Build.VERSION.SDK_INT < 31) return one(c, ms, false);
        Map<SizeF, RemoteViews> m = new LinkedHashMap<>();
        m.put(new SizeF(150, 60), one(c, ms, true));
        m.put(new SizeF(150, 118), one(c, ms, false));
        return new RemoteViews(m);
    }

    static RemoteViews one(Context c, long ms, boolean small) {
        SharedPreferences p = Store.of(c);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        String url = p.getString("url", ""), err = p.getString("err", ""), link = "", kind = "", name = "", title, text, note = "";
        long now = ms / 1000, at = p.getLong("at", 0), count = 0, age = now - at;
        JSONObject k = null;
        try { if (!url.isEmpty() && at > 0) k = new Cards(p.getString("json", "")).at(now); } catch (JSONException e) { /* shown as no answer below */ }
        boolean timed = k != null && !"quiet".equals(k.optString("kind"));
        if (url.isEmpty()) { title = "Set me up"; text = "Tap here and paste the set-up code from Bus Tracker."; }
        else if (k == null || !timed && age > Cards.USELESS) { title = "No news"; text = err.isEmpty() ? "Waiting for Bus Tracker." : err + "."; }
        else {
            kind = k.optString("kind"); name = k.optString("name"); title = k.optString("title"); text = k.optString("text"); note = k.optString("note"); link = k.optString("link"); count = k.optLong("count");
        }
        boolean old = at > 0 && age > Cards.STALE;
        v.setTextViewText(R.id.name, name.isEmpty() ? "Bus Tracker" : name);
        v.setTextViewText(R.id.when, at == 0 ? "" : (old ? "Last heard " : "Updated ") + clock(c, at));
        v.setTextColor(R.id.when, c.getColor(old ? R.color.warm : R.color.soft));
        v.setTextViewText(R.id.title, title);
        if (small && old) text = "Last heard " + clock(c, at) + ". " + text;   // the top line is hidden, and old news must never look new
        v.setTextViewText(R.id.text, text);
        v.setInt(R.id.text, "setMaxLines", small ? 1 : 2);
        v.setTextViewText(R.id.note, note);
        v.setViewVisibility(R.id.note, note.isEmpty() || small ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.top, small ? View.GONE : View.VISIBLE);
        v.setInt(R.id.root, "setBackgroundResource", kind.equals("bus") ? R.drawable.card_now : R.drawable.card);
        if (count > 0) {
            v.setChronometerCountDown(R.id.count, true);
            v.setChronometer(R.id.count, SystemClock.elapsedRealtime() + count * 1000 - ms, null, true);
            v.setViewVisibility(R.id.count, View.VISIBLE);
        } else {
            v.setChronometer(R.id.count, SystemClock.elapsedRealtime(), null, false);
            v.setViewVisibility(R.id.count, View.GONE);
        }
        Intent open = url.isEmpty() || k == null ? new Intent(c, SetupActivity.class)
            : new Intent(Intent.ACTION_VIEW, Uri.parse(url + (link.startsWith("/") ? link : "/")));
        v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(c, 2, open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        v.setOnClickPendingIntent(R.id.when, tick(c));   // tap the time to ask again now
        return v;
    }

    private static String clock(Context c, long s) { return DateFormat.format("HH:mm", new Date(s * 1000)).toString(); }
}
