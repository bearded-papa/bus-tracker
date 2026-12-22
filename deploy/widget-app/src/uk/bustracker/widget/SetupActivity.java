package uk.bustracker.widget;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** The only screen: paste the set-up code, check it works, put the widget on the home screen. */
public class SetupActivity extends Activity {
    private EditText code;
    private TextView say;
    private Button save, add, forget;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        int g = dp(24);
        l.setPadding(g, dp(12), g, g);
        text(l, getString(R.string.intro), 17, false);
        code = new EditText(this);
        code.setId(R.id.name);
        code.setHint(R.string.code);
        code.setSingleLine();
        code.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        code.setSaveEnabled(false);
        l.addView(code, row());
        save = button(l, R.string.save, v -> save());
        say = text(l, "", 17, true);
        add = button(l, R.string.add, v -> pin());
        forget = button(l, R.string.forget, v -> { Store.of(this).edit().clear().commit(); Widget.draw(this); show("Forgotten. Turn it off in Bus Tracker too if you no longer need it."); });
        text(l, getString(R.string.sleep), 15, false);
        ScrollView s = new ScrollView(this);
        s.addView(l);
        setContentView(s);
        String err = Store.of(this).getString("err", "");
        show(ready() ? err.isEmpty() ? "Connected to " + Store.of(this).getString("url", "") : err + "." : "");
    }

    private boolean ready() { return !Store.of(this).getString("url", "").isEmpty(); }

    private void save() {
        final String[] got = Store.parse(code.getText().toString());
        if (got == null) { show("That isn't a set-up code. It starts with https:// and has #btw_ in it."); return; }
        Store.of(this).edit().clear().putString("url", got[0]).putString("key", got[1]).commit();
        code.setText("");
        save.setEnabled(false);
        show("Checking…");
        new Thread(() -> {
            final String err = Net.fetch(getApplicationContext());
            Widget.draw(getApplicationContext());
            Widget.plan(getApplicationContext());
            runOnUiThread(() -> { save.setEnabled(true); show(err.isEmpty() ? "It works. Now put the widget on your home screen." : err + "."); });
        }).start();
    }

    private void pin() {
        AppWidgetManager m = getSystemService(AppWidgetManager.class);
        if (!m.isRequestPinAppWidgetSupported() || !m.requestPinAppWidget(new ComponentName(this, Widget.class), null, null))
            show("Hold a finger on an empty part of your home screen, tap Widgets, and find Bus Tracker widget.");
    }

    private void show(String t) {
        say.setText(t);
        say.setVisibility(t.isEmpty() ? View.GONE : View.VISIBLE);
        add.setVisibility(ready() ? View.VISIBLE : View.GONE);
        forget.setVisibility(ready() ? View.VISIBLE : View.GONE);
    }

    private TextView text(LinearLayout l, String t, int sp, boolean bold) {
        TextView v = new TextView(this);
        v.setText(t);
        v.setTextSize(sp);
        if (bold) v.setTypeface(Typeface.DEFAULT_BOLD);
        l.addView(v, row());
        return v;
    }

    private Button button(LinearLayout l, int t, View.OnClickListener f) {
        Button v = new Button(this);
        v.setText(t);
        v.setAllCaps(false);
        v.setTextSize(17);
        v.setMinHeight(dp(52));
        v.setOnClickListener(f);
        l.addView(v, row());
        return v;
    }

    private LinearLayout.LayoutParams row() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(12);
        return p;
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
}
