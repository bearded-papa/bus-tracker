package uk.bustracker.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

/**
 * The Bus Tracker wrapper: shows the person's own server in full screen. With no saved address (or when it cannot be reached) it shows the
 * setup screen from www/ instead. The "Change server" shortcut (long-press the icon) also opens the setup screen.
 */
public class MainActivity extends BridgeActivity {
    static final String ACTION_SETUP = "uk.bustracker.app.SETUP";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ServerAddressPlugin.class);
        registerPlugin(AppSetupPlugin.class);
        registerPlugin(TripTrackingPlugin.class);
        super.onCreate(savedInstanceState);
        getBridge().setWebViewClient(new AppClient(getBridge()));
        // The website shows its "This app" row only when it sees this word in the browser name.
        WebSettings ws = getBridge().getWebView().getSettings();
        ws.setUserAgentString(ws.getUserAgentString() + " BusTrackerApp/1 BTCode/" + versionCode());   // the code lets the website tell whether a newer app exists
        getBridge().getWebView().setDownloadListener(this::download);
        androidx.core.content.ContextCompat.registerReceiver(this, downloaded,
            new android.content.IntentFilter(android.app.DownloadManager.ACTION_DOWNLOAD_COMPLETE), androidx.core.content.ContextCompat.RECEIVER_EXPORTED);
        route(getIntent());
    }

    @Override
    public void onDestroy() {
        try { unregisterReceiver(downloaded); } catch (Exception ignored) { }
        super.onDestroy();
    }

    /** Tells the set-up screens the app is back in front (after an Android prompt or settings screen), so they re-read the settings at once. */
    private boolean unlocked = false, prompting = false;
    private long leftAt = 0;

    @Override
    public void onStop() {
        leftAt = System.currentTimeMillis();
        super.onStop();
    }

    /** With the lock on, the page stays hidden until the phone's fingerprint / screen-lock prompt succeeds; away for under 30 seconds does not ask again. */
    private void checkLock() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        if (!AppLock.enabled(this)) { unlocked = true; getBridge().getWebView().setVisibility(View.VISIBLE); return; }
        if (unlocked && System.currentTimeMillis() - leftAt < 30000) return;
        unlocked = false;
        getBridge().getWebView().setVisibility(View.INVISIBLE);
        if (prompting) return;
        prompting = true;
        AppLock.prompt(this, () -> {
            prompting = false; unlocked = true; getBridge().getWebView().setVisibility(View.VISIBLE);
        }, () -> { prompting = false; finish(); });
    }

    @Override
    public void onResume() {
        super.onResume();
        checkLock();
        sendBroadcast(new Intent(this, NextBusWidget.class).setAction(NextBusWidget.ACTION_REFRESH));
        sendBroadcast(new Intent(this, NextLeaveWidget.class).setAction(NextLeaveWidget.ACTION_REFRESH));   // keeps the widget fresh whenever the app is opened
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().evaluateJavascript("window.dispatchEvent(new Event('btresume'))", null);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        route(intent);
    }

    /** Opens the saved server, or the setup screen when there is none or the shortcut asked for it. */
    private void route(Intent intent) {
        String url = ServerAddressPlugin.saved(this);
        boolean setup = intent != null && ACTION_SETUP.equals(intent.getAction());
        if (setup) {      // the "Change server" shortcut: back to the setup screen, wherever the app is
            String cur = getBridge().getWebView().getUrl();
            if (cur != null && !cur.startsWith(getBridge().getLocalUrl())) getBridge().getWebView().loadUrl(getBridge().getLocalUrl());
            return;
        }
        if (url.isEmpty()) return;                 // the setup screen is what the bridge loads by itself
        String hash = pageHash(intent);            // an icon shortcut or text shared into the app: open the site on that page
        if (hash != null) {
            String base = url.endsWith("/") ? url : url + "/";
            getBridge().getWebView().loadUrl(base + "?app=" + System.currentTimeMillis() + hash);   // a new query so the page really reloads
            return;
        }
        String now = getBridge().getWebView().getUrl();
        if (now == null || now.startsWith(getBridge().getLocalUrl())) getBridge().getWebView().loadUrl(url);
    }

    private long versionCode() {
        try {
            android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) { return 0; }
    }

    private long downloadId = -1;
    private final android.content.BroadcastReceiver downloaded = new android.content.BroadcastReceiver() {
        @Override public void onReceive(android.content.Context c, Intent i) {
            long id = i.getLongExtra(android.app.DownloadManager.EXTRA_DOWNLOAD_ID, -1);
            if (id != downloadId || id < 0) return;
            try {
                android.app.DownloadManager dm = (android.app.DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                Uri u = dm.getUriForDownloadedFile(id);
                if (u == null) return;
                startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION));      // Android asks once to allow installs from this app
            } catch (Exception ignored) { }      // the "download finished" notification can still be tapped to install
        }
    };

    /** The server's own APK (the update notice sends the page to /app/bus-tracker-android.apk): download it with the app's sign-in, then offer to install it. */
    private void download(String url, String userAgent, String contentDisposition, String mime, long length) {
        if (!(url.contains("/app/") && url.endsWith(".apk"))) return;     // nothing else is downloaded by the app
        try {
            android.app.DownloadManager.Request rq = new android.app.DownloadManager.Request(Uri.parse(url));
            String cookie = android.webkit.CookieManager.getInstance().getCookie(url);
            if (cookie != null) rq.addRequestHeader("Cookie", cookie);
            rq.addRequestHeader("User-Agent", userAgent);
            rq.setMimeType("application/vnd.android.package-archive");
            rq.setTitle("Bus Tracker update");
            rq.setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            rq.setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, "bus-tracker-android.apk");
            downloadId = ((android.app.DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(rq);
            android.widget.Toast.makeText(this, "Downloading the update. Install it when asked.", android.widget.Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            android.widget.Toast.makeText(this, "Could not start the download.", android.widget.Toast.LENGTH_LONG).show();
        }
    }

    static final String ACTION_OPEN = "uk.bustracker.app.OPEN";

    /** "#open=plan" and so on for an icon shortcut, or "#open=share&text=..." for text shared into the app; null for an ordinary start. */
    private static String pageHash(Intent intent) {
        if (intent == null) return null;
        String act = intent.getAction();
        if (ACTION_OPEN.equals(act)) {
            String k = intent.getStringExtra("open");
            if ("plan".equals(k) || "near".equals(k) || "saved".equals(k) || "alerts".equals(k)) return "#open=" + k;
            if ("trip".equals(k) || "repeat".equals(k)) {   // a Leave by row: that saved trip or repeat on the map; its list page when there is no id
                String id = intent.getStringExtra("id");
                if (id == null || id.isEmpty()) return "#open=saved";
                return "#" + k + "=" + Uri.encode(id);
            }
            if ("bus".equals(k)) {      // a bus tapped in the widget: that vehicle followed on the map when it is live, else just its route
                String route = intent.getStringExtra("route"), veh = intent.getStringExtra("follow");
                if (route == null || route.isEmpty()) return null;
                return "#route=" + Uri.encode(route) + (veh == null || veh.isEmpty() ? "" : "&follow=" + Uri.encode(veh));
            }
        } else if (Intent.ACTION_SEND.equals(act)) {
            String t = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (t != null && !t.trim().isEmpty()) {
                if (t.length() > 300) t = t.substring(0, 300);
                return "#open=share&text=" + Uri.encode(t);
            }
        }
        return null;
    }

    /** A page of the server that cannot load (no connection, wrong address) shows the offline screen with the reason; it retries by itself when the phone is back online, and links to the setup screen. */
    private static class AppClient extends BridgeWebViewClient {
        private final Bridge bridge;
        AppClient(Bridge bridge) { super(bridge); this.bridge = bridge; }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && !request.getUrl().toString().startsWith(bridge.getLocalUrl())) {
                WebSettings ws = view.getSettings();
                if (ws.getCacheMode() != WebSettings.LOAD_CACHE_ELSE_NETWORK) {
                    // No connection: try the copy of the page this browser saved on an earlier visit before giving up (the plain address, without the reload query or page link).
                    ws.setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                    view.loadUrl(request.getUrl().toString().replaceAll("[?#].*$", ""));
                    return;
                }
                ws.setCacheMode(WebSettings.LOAD_DEFAULT);
                String why = "Could not open your server (" + error.getDescription() + ").";
                view.loadUrl(bridge.getLocalUrl() + "/offline.html?why=" + Uri.encode(why));      // "Can't reach your server" with Try again and a link to change the address
                return;
            }
            super.onReceivedError(view, request, error);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            // The page is up (from the saved copy when offline): later loads go back to the normal rules so a live connection never serves stale files.
            if (url != null && !url.startsWith(bridge.getLocalUrl()) && view.getSettings().getCacheMode() != WebSettings.LOAD_DEFAULT) {
                view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
            }
        }
    }
}
