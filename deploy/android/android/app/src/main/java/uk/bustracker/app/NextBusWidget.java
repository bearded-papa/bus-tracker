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
        NextBusData.All r = NextBusData.fetchAll(c);
        NextBusData.lastAll = r;
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, NextBusWidget.class));
        for (int id : ids) m.updateAppWidget(id, views(c, r));
        m.notifyAppWidgetViewDataChanged(ids, R.id.nb_list);
    }

    private static RemoteViews views(Context c, NextBusData.All r) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_next_bus);
        v.setTextViewText(R.id.nb_title, "Next buses");
        v.setRemoteAdapter(R.id.nb_list, new Intent(c, NextBusListService.class));
        v.setEmptyView(R.id.nb_list, R.id.nb_empty);
        v.setTextViewText(R.id.nb_empty, r.error != null ? r.error : "Save a Home or Work stop or pin in Bus Tracker first.");
        v.setTextViewText(R.id.nb_x, NextBusData.extra(r));
        Intent open = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "near");
        PendingIntent po = PendingIntent.getActivity(c, 11, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        v.setOnClickPendingIntent(R.id.nb_root, po);
        v.setOnClickPendingIntent(R.id.nb_empty, po);
        v.setPendingIntentTemplate(R.id.nb_list, PendingIntent.getActivity(c, 14, open, PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent re = new Intent(c, NextBusWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.nb_refresh, PendingIntent.getBroadcast(c, 12, re, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return v;
    }
}
