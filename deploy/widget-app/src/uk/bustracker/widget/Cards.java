package uk.bustracker.widget;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The server's answer (GET /api/widget, see deploy/api/widget.py) and which of its cards applies at a given moment. Times are epoch seconds. */
final class Cards {
    static final int STALE = 40 * 60;       // older than this and the widget says when it last heard
    static final int USELESS = 3 * 3600;    // older than this and it stops claiming that nothing needs you
    final long now, check;
    private final JSONArray cards;

    Cards(String json) throws JSONException {
        JSONObject o = new JSONObject(json);
        if (o.getInt("v") != 1) throw new JSONException("This app is too old for the server");
        now = o.getLong("now");
        check = Math.max(60, Math.min(3600, o.optLong("check", 900)));
        cards = o.getJSONArray("cards");
        if (cards.length() == 0) throw new JSONException("no cards");
    }

    /** The card for this moment: the timed one that covers it, or else the last one, which is the quiet one. */
    JSONObject at(long t) {
        for (int i = 0; i < cards.length(); i++) {
            JSONObject c = cards.optJSONObject(i);
            if (c != null && c.optLong("from") <= t && t < c.optLong("until")) return c;
        }
        return cards.optJSONObject(cards.length() - 1);
    }

    /** The next moment the card on show changes, or 0. */
    long change(long t) {
        long best = 0;
        for (int i = 0; i < cards.length(); i++) {
            JSONObject c = cards.optJSONObject(i);
            if (c == null) continue;
            for (long x : new long[] {c.optLong("from"), c.optLong("until")}) if (x > t && (best == 0 || x < best)) best = x;
        }
        return best;
    }
}
