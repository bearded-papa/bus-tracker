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

    @Override
    public void onReceive(final Context c, final Intent i) {
        String a = i.getAction();
        if (!(AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(a) || AppWidgetManager.ACTION_APPWIDGET_ENABLED.equals(a) || ACTION_REFRESH.equals(a))) {
            super.onReceive(c, i);
            return;
        }
        final BroadcastReceiver.PendingResult pr = goAsync();      // keeps the process alive while the answer comes back
        new Thread(() -> {
            try { refresh(c); } finally { pr.finish(); }
        }).start();
    }

    /** Fetches and redraws every widget. Call from a background thread. */
    static void refresh(Context c) {
        NextBusData.Near r = NextBusData.fetch(c);
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, NextBusWidget.class))) m.updateAppWidget(id, views(c, r));
    }

    private static RemoteViews views(Context c, NextBusData.Near r) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_next_bus);
        v.setTextViewText(R.id.nb_label, r.label.isEmpty() ? "NEAREST TO YOU" : "\uD83D\uDCCD " + r.label.toUpperCase());
        v.setTextViewText(R.id.nb_stop, r.error != null ? r.error : r.stop.isEmpty() ? r.note : r.stop);
        v.setTextViewText(R.id.nb_walk, r.error == null && r.walk >= 0 && !r.stop.isEmpty() ? "\uD83D\uDEB6 " + r.walk + " min walk" : "");
        int[] left = { R.id.nb_b1, R.id.nb_b2, R.id.nb_b3 };
        int[] right = { R.id.nb_t1, R.id.nb_t2, R.id.nb_t3 };
        for (int k = 0; k < left.length; k++) {
            String a = "", b = "";
            int colour = 0xFFE8EAED;
            if (r.error == null && k < r.buses.size()) {
                NextBusData.Bus x = r.buses.get(k);
                a = x.line + (x.to.isEmpty() ? "" : "  " + x.to);
                b = (x.soon ? "too soon" : NextBusData.in(r, x)) + "\n" + NextBusData.detail(x);
                if (x.soon) colour = 0x66E8EAED;
            }
            v.setTextViewText(left[k], a);
            v.setTextViewText(right[k], b);
            v.setTextColor(left[k], colour);
            v.setTextColor(right[k], b.isEmpty() ? 0xFFFFFFFF : colour == 0xFFE8EAED ? 0xFFFFFFFF : 0x66FFFFFF);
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
