package uk.bustracker.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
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
        super.onCreate(savedInstanceState);
        getBridge().setWebViewClient(new AppClient(getBridge()));
        // The website shows its "This app" row only when it sees this word in the browser name.
        WebSettings ws = getBridge().getWebView().getSettings();
        ws.setUserAgentString(ws.getUserAgentString() + " BusTrackerApp/1");
        route(getIntent());
    }

    /** Tells the set-up screens the app is back in front (after an Android prompt or settings screen), so they re-read the settings at once. */
    @Override
    public void onResume() {
        super.onResume();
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
        String now = getBridge().getWebView().getUrl();
        if (now == null || now.startsWith(getBridge().getLocalUrl())) getBridge().getWebView().loadUrl(url);
    }

    /** A page of the server that cannot load (no connection, wrong address) shows the setup screen with the reason, so the address can be fixed. */
    private static class AppClient extends BridgeWebViewClient {
        private final Bridge bridge;
        AppClient(Bridge bridge) { super(bridge); this.bridge = bridge; }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && !request.getUrl().toString().startsWith(bridge.getLocalUrl())) {
                String why = "Could not open your server (" + error.getDescription() + "). Check the address and your connection.";
                view.loadUrl(bridge.getLocalUrl() + "/?err=" + Uri.encode(why));
                return;
            }
            super.onReceivedError(view, request, error);
        }
    }
}
