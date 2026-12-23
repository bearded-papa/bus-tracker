package uk.bustracker.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

/** The second home-screen widget: when to leave for the next two repeats or planned trips. Refreshes about every 30 minutes, when it is tapped on the arrow, and when the app opens. */
public class NextLeaveWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "uk.bustracker.app.LEAVE_WIDGET_REFRESH";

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

    /** Fetches and redraws every leave-by widget. Call from a background thread. */
    static void refresh(Context c) {
        LeaveData.Answer r = LeaveData.fetch(c);
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, NextLeaveWidget.class))) m.updateAppWidget(id, views(c, r));
    }

    private static RemoteViews views(Context c, LeaveData.Answer r) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_next_leave);
        v.setTextViewText(R.id.ll_label, r.offline ? "LEAVE BY \u00B7 OFFLINE, FROM " + new java.text.SimpleDateFormat("HH:mm", java.util.Locale.UK).format(new java.util.Date(r.fetchedAt)) : "LEAVE BY");
        int[] rows = { R.id.ll_r1, R.id.ll_r2 }, names = { R.id.ll_n1, R.id.ll_n2 }, times = { R.id.ll_t1, R.id.ll_t2 }, buses = { R.id.ll_b1, R.id.ll_b2 }, tags = { R.id.ll_g1, R.id.ll_g2 };
        for (int k = 0; k < rows.length; k++) {
            boolean has = r.error == null && k < r.items.size();
            v.setViewVisibility(rows[k], has ? View.VISIBLE : View.GONE);
            if (!has) continue;
            LeaveData.Item x = r.items.get(k);
            v.setTextViewText(names[k], x.name);
            v.setTextViewText(times[k], LeaveData.hm(x.leave));
            v.setTextViewText(buses[k], LeaveData.bus(x));
            v.setTextViewText(tags[k], LeaveData.tag(x));
            Intent tap = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "saved");
            v.setOnClickPendingIntent(rows[k], PendingIntent.getActivity(c, 40 + k, tap, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        String msg = r.error != null ? r.error : r.items.isEmpty() ? "Nothing to leave for today." : "";
        v.setTextViewText(R.id.ll_msg, msg);
        v.setViewVisibility(R.id.ll_msg, msg.isEmpty() ? View.GONE : View.VISIBLE);
        Intent open = new Intent(c, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "saved");
        v.setOnClickPendingIntent(R.id.ll_root, PendingIntent.getActivity(c, 41, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent re = new Intent(c, NextLeaveWidget.class).setAction(ACTION_REFRESH);
        v.setOnClickPendingIntent(R.id.ll_refresh, PendingIntent.getBroadcast(c, 42, re, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return v;
    }
}
