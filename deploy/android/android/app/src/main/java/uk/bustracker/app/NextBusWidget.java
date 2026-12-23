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
        NextBusData.Result r = NextBusData.fetch(c);
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, NextBusWidget.class))) m.updateAppWidget(id, views(c, r));
    }

    private static RemoteViews views(Context c, NextBusData.Result r) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_next_bus);
        v.setTextViewText(R.id.nb_title, r.stop.isEmpty() ? "Next bus" : r.stop);
        int[] ids = { R.id.nb_l1, R.id.nb_l2, R.id.nb_l3 };
        for (int k = 0; k < ids.length; k++) {
            String t = "";
            if (k < r.buses.size()) {
                NextBusData.Bus b = r.buses.get(k);
                t = b.line + (b.to.isEmpty() ? "" : " to " + b.to) + "   " + b.time + "  (" + NextBusData.in(r, b) + (b.late >= 2 ? ", +" + b.late : "") + ")";
            } else if (k == 0 && r.error != null) {
                t = r.error;
            }
            v.setTextViewText(ids[k], t);
        }
        v.setTextViewText(R.id.nb_x, NextBusData.extra(r));
        Intent open = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "near");
        v.setOnClickPendingIntent(R.id.nb_root, PendingIntent.getActivity(c, 11, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent re = new Intent(c, NextBusWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.nb_refresh, PendingIntent.getBroadcast(c, 12, re, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return v;
    }
}
