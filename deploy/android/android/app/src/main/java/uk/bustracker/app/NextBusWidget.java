package uk.bustracker.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** The home-screen widget: the next buses at the Home stop (before midday) or the Work stop (after). Refreshes about every 30 minutes, whenever it is tapped on the arrow, and when the app opens. */
public class NextBusWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "uk.bustracker.app.WIDGET_REFRESH";
    static final String ACTION_FLIP = "uk.bustracker.app.WIDGET_FLIP";

    @Override
    public void onReceive(final Context c, final Intent i) {
        String a = i.getAction();
        if (!(AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(a) || AppWidgetManager.ACTION_APPWIDGET_ENABLED.equals(a) || ACTION_REFRESH.equals(a) || ACTION_FLIP.equals(a))) {
            super.onReceive(c, i);
            return;
        }
        final BroadcastReceiver.PendingResult pr = goAsync();      // keeps the process alive while the answer comes back
        new Thread(() -> {
            try { if (ACTION_FLIP.equals(a)) NextBusData.flip(c); refresh(c); } finally { pr.finish(); }
        }).start();
    }

    /** Fetches and redraws every widget. Call from a background thread. */
    static void refresh(Context c) {
        NextBusData.Near r = NextBusData.fetch(c);
        if (r.error == null && !r.other && NextBusData.side(c)) NextBusData.flip(c);     // no stop across the road here any more: back to the nearest
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, NextBusWidget.class))) m.updateAppWidget(id, views(c, r));
    }

    // {light, dark} text colours for the few set by code (the rest come from res/values and res/values-night). Same palette as colors_widget.xml.
    private static final int[] BUS = { 0xFF303134, 0xFFE8EAED }, BUS_DIM = { 0x66303134, 0x66E8EAED };
    private static final int[] MIN = { 0xFF000000, 0xFFFFFFFF }, MIN_DIM = { 0x66000000, 0x66FFFFFF };
    private static final int[] TAG = { 0xFF5F6368, 0xFF9AA0A6 }, TAG_DIM = { 0x665F6368, 0x669AA0A6 };
    private static final int[] LATE = { 0xFFB25E00, 0xFFFFB74D }, LIVE = { 0xFF1E7B34, 0xFF81C784 };

    /** Sets a text colour that follows the phone's theme: Android 12+ lets the widget keep both and pick by itself (so it flips the moment the theme does);
     *  older versions get the colour for the theme at the time of the update (a tap on ↻ or the next refresh). */
    private static void tint(Context c, RemoteViews v, int id, int[] col) {
        if (android.os.Build.VERSION.SDK_INT >= 31) v.setColorInt(id, "setTextColor", col[0], col[1]);
        else v.setTextColor(id, dark(c) ? col[1] : col[0]);
    }

    private static boolean dark(Context c) {
        return (c.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
    }

    private static RemoteViews views(Context c, NextBusData.Near r) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_next_bus);
        v.setTextViewText(R.id.nb_label, r.label.isEmpty() ? "NEAREST TO YOU" : "\uD83D\uDCCD " + r.label.toUpperCase());
        int arrows = r.error == null && r.other ? android.view.View.VISIBLE : android.view.View.GONE;
        v.setViewVisibility(R.id.nb_prev, arrows);
        v.setViewVisibility(R.id.nb_next, arrows);
        Intent fl = new Intent(c, NextBusWidget.class).setAction(ACTION_FLIP);
        v.setOnClickPendingIntent(R.id.nb_prev, PendingIntent.getBroadcast(c, 13, fl, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        v.setOnClickPendingIntent(R.id.nb_next, PendingIntent.getBroadcast(c, 14, fl, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        v.setTextViewText(R.id.nb_stop, r.error != null ? r.error : r.stop.isEmpty() ? r.note : r.stop + (r.walk >= 0 ? "   \uD83D\uDEB6 " + r.walk + " min" : "") + (r.offline ? "   \u00B7 offline, from " + new java.text.SimpleDateFormat("HH:mm", java.util.Locale.UK).format(new java.util.Date(r.fetchedAt)) : ""));
        int[] left = { R.id.nb_b1, R.id.nb_b2, R.id.nb_b3 };
        int[] mins = { R.id.nb_t1, R.id.nb_t2, R.id.nb_t3 };
        int[] tags = { R.id.nb_g1, R.id.nb_g2, R.id.nb_g3 };
        int[] rows = { R.id.nb_r1, R.id.nb_r2, R.id.nb_r3 };
        for (int k = 0; k < left.length; k++) {
            String a = "", m = "", g = "";
            int[] ink = BUS, minInk = MIN, tagInk = TAG;
            if (r.error == null && k < r.buses.size()) {
                NextBusData.Bus x = r.buses.get(k);
                a = x.line + "  " + x.to;
                m = NextBusData.in(r, x);
                g = NextBusData.tag(x);
                if (x.soon) { g = "too soon"; ink = BUS_DIM; minInk = MIN_DIM; tagInk = TAG_DIM; }
                else if (x.late >= 2) tagInk = LATE;
                else if (x.live) tagInk = LIVE;
            }
            if (r.error == null && k < r.buses.size()) {
                NextBusData.Bus y = r.buses.get(k);       // tap a bus: its live position on the map, or (not live) its route
                Intent tap = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "bus").putExtra("route", y.line).putExtra("follow", y.veh);
                v.setOnClickPendingIntent(rows[k], PendingIntent.getActivity(c, 20 + k, tap, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            }
            v.setTextViewText(left[k], a);
            v.setTextViewText(mins[k], m);
            v.setTextViewText(tags[k], g);
            tint(c, v, left[k], ink);
            tint(c, v, mins[k], minInk);
            tint(c, v, tags[k], tagInk);
        }
        StringBuilder w = new StringBuilder();
        if (r.error == null) for (String t : r.warns) w.append(w.length() > 0 ? "\n" : "").append(t);
        String x = r.error == null ? NextBusData.extra(r) : "";
        v.setTextViewText(R.id.nb_w, w.toString());
        v.setTextViewText(R.id.nb_x, x);
        v.setViewVisibility(R.id.nb_w, w.length() > 0 ? android.view.View.VISIBLE : android.view.View.GONE);     // an empty line still takes a line of height
        v.setViewVisibility(R.id.nb_x, x.isEmpty() ? android.view.View.GONE : android.view.View.VISIBLE);
        Intent open = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "near");
        PendingIntent po = PendingIntent.getActivity(c, 11, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        v.setOnClickPendingIntent(R.id.nb_root, po);
        Intent re = new Intent(c, NextBusWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.nb_refresh, PendingIntent.getBroadcast(c, 12, re, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return v;
    }
}
