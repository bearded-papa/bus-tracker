package uk.bustracker.widget;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What the app remembers: the address, the key and the last answer. Private to the app and left out of backups. */
final class Store {
    private static final Pattern CODE = Pattern.compile("(https://[^/#?@\\s]+)/?#(btw_[A-Za-z0-9_-]{43})");

    static SharedPreferences of(Context c) { return c.getSharedPreferences("widget", Context.MODE_PRIVATE); }

    /** {address, key} from a pasted set-up code, or null when it is not one. */
    static String[] parse(String code) {
        Matcher m = CODE.matcher(code == null ? "" : code.trim());
        return m.matches() ? new String[] {m.group(1), m.group(2)} : null;
    }
}
