package uk.bustracker.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * The ongoing notification: the next bus at the Home or Work stop, kept in the notification shade while the switch in "This app" is on. The countdown is
 * redrawn every 30 seconds from the last answer; a new answer is asked for every 2 minutes. It stops when the switch is turned off, and is started again
 * whenever the app is opened (it does not restart by itself after the phone restarts).
 */
public class NextBusService extends Service {
    static final String PREF = "ongoing";
    private static final String CHANNEL = "nextbus";
    private static final int ID = 7001;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private volatile NextBusData.Result last = null;
    private long askedAt = 0;
    private boolean asking = false;

    static boolean enabled(Context c) { return ServerAddressPlugin.prefs(c).getBoolean(PREF, false); }

    static void set(Context c, boolean on) {
        ServerAddressPlugin.prefs(c).edit().putBoolean(PREF, on).apply();
        Intent i = new Intent(c, NextBusService.class);
        if (on) {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } else {
            c.stopService(i);
        }
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (System.currentTimeMillis() - askedAt > 120000 && !asking) ask();
            show();
            handler.postDelayed(this, 30000);
        }
    };

    private void ask() {
        asking = true;
        askedAt = System.currentTimeMillis();
        new Thread(() -> {
            NextBusData.Result r = NextBusData.fetch(getApplicationContext());
            last = r;
            handler.post(() -> { asking = false; show(); });
        }).start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Next bus", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("The next bus at your Home or Work stop");
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Notification n = build("Next bus", "Loading…");
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(ID, n);
        handler.removeCallbacks(tick);
        askedAt = 0;
        handler.post(tick);
        return START_STICKY;
    }

    private void show() {
        NextBusData.Result r = last;
        String title = "Next bus", text = "Loading…";
        if (r != null) {
            // leave out buses whose time has gone since the answer arrived
            NextBusData.Bus first = null, second = null;
            for (NextBusData.Bus b : r.buses) {
                int left = b.mins - (int) ((System.currentTimeMillis() - r.fetchedAt) / 60000L);
                if (left < 0) continue;
                if (first == null) first = b; else if (second == null) second = b;
            }
            if (first != null) {
                title = first.line + (first.to.isEmpty() ? "" : " to " + first.to) + " in " + NextBusData.in(r, first);
                text = (r.stop.isEmpty() ? "" : r.stop + " · ") + first.time + (first.late >= 2 ? " (+" + first.late + ")" : "") + (second != null ? ", then " + second.line + " " + second.time : "");
                String more = NextBusData.extra(r);
                if (!more.isEmpty()) text += "\n" + more;
            } else {
                text = r.error != null ? r.error : "No more buses today.";
            }
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        try { nm.notify(ID, build(title, text)); } catch (Exception ignored) { }
    }

    private Notification build(String title, String text) {
        Intent open = new Intent(this, MainActivity.class).setAction(MainActivity.ACTION_OPEN).putExtra("open", "near");
        PendingIntent pi = PendingIntent.getActivity(this, 13, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return b.setSmallIcon(R.drawable.ic_tile).setContentTitle(title).setContentText(text).setOngoing(true).setOnlyAlertOnce(true)
            .setStyle(new Notification.BigTextStyle().bigText(text)).setShowWhen(false).setContentIntent(pi).build();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(tick);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
