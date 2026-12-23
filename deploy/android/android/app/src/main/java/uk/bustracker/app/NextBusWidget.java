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

    private static RemoteViews views(Context c, NextBusData.Near r) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_next_bus);
        v.setTextViewText(R.id.nb_label, r.label.isEmpty() ? "NEAREST TO YOU" : "\uD83D\uDCCD " + r.label.toUpperCase());
        int arrows = r.error == null && r.other ? android.view.View.VISIBLE : android.view.View.GONE;
        v.setViewVisibility(R.id.nb_prev, arrows);
        v.setViewVisibility(R.id.nb_next, arrows);
        Intent fl = new Intent(c, NextBusWidget.class).setAction(ACTION_FLIP);
        v.setOnClickPendingIntent(R.id.nb_prev, PendingIntent.getBroadcast(c, 13, fl, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        v.setOnClickPendingIntent(R.id.nb_next, PendingIntent.getBroadcast(c, 14, fl, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        v.setTextViewText(R.id.nb_stop, r.error != null ? r.error : r.stop.isEmpty() ? r.note : r.stop + (r.walk >= 0 ? "   \uD83D\uDEB6 " + r.walk + " min" : ""));
        int[] left = { R.id.nb_b1, R.id.nb_b2, R.id.nb_b3 };
        int[] mins = { R.id.nb_t1, R.id.nb_t2, R.id.nb_t3 };
        int[] tags = { R.id.nb_g1, R.id.nb_g2, R.id.nb_g3 };
        int[] rows = { R.id.nb_r1, R.id.nb_r2, R.id.nb_r3 };
        for (int k = 0; k < left.length; k++) {
            String a = "", m = "", g = "";
            int ink = 0xFFE8EAED, minInk = 0xFFFFFFFF, tagInk = 0xFF9AA0A6;
            if (r.error == null && k < r.buses.size()) {
                NextBusData.Bus x = r.buses.get(k);
                a = x.line + "  " + x.to;
                m = NextBusData.in(r, x);
                g = NextBusData.tag(x);
                if (x.soon) { g = "too soon"; ink = 0x66E8EAED; minInk = 0x66FFFFFF; tagInk = 0x669AA0A6; }
                else if (x.late >= 2) tagInk = 0xFFFFB74D;
                else if (x.live) tagInk = 0xFF81C784;
            }
            if (r.error == null && k < r.buses.size()) {
                NextBusData.Bus y = r.buses.get(k);       // tap a bus: its live position on the map, or (not live) its route
                Intent tap = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "bus").putExtra("route", y.line).putExtra("follow", y.veh);
                v.setOnClickPendingIntent(rows[k], PendingIntent.getActivity(c, 20 + k, tap, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            }
            v.setTextViewText(left[k], a);
            v.setTextViewText(mins[k], m);
            v.setTextViewText(tags[k], g);
            v.setTextColor(left[k], ink);
            v.setTextColor(mins[k], minInk);
            v.setTextColor(tags[k], tagInk);
        }
        StringBuilder w = new StringBuilder();
        if (r.error == null) for (String t : r.warns) w.append(w.length() > 0 ? "\n" : "").append(t);
        v.setTextViewText(R.id.nb_w, w.toString());
        v.setTextViewText(R.id.nb_x, r.error == null ? NextBusData.extra(r) : "");
        Intent open = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "near");
        PendingIntent po = PendingIntent.getActivity(c, 11, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        v.setOnClickPendingIntent(R.id.nb_root, po);
        Intent re = new Intent(c, NextBusWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.nb_refresh, PendingIntent.getBroadcast(c, 12, re, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return v;
    }
}
