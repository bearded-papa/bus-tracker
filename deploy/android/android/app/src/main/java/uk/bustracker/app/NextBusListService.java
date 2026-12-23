package uk.bustracker.app;

import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.util.ArrayList;
import java.util.List;

/** Feeds the scrollable list of the home-screen widget: for each section a label row ("Nearest to you", "Home", "Work") with its stop name, then its buses. */
public class NextBusListService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext());
    }

    private static final class Row {
        boolean head;
        String a = "", b = "";
    }

    private static final class Factory implements RemoteViewsFactory {
        private final Context c;
        private final List<Row> rows = new ArrayList<>();

        Factory(Context c) { this.c = c; }

        @Override public void onCreate() { }
        @Override public void onDestroy() { rows.clear(); }

        @Override
        public void onDataSetChanged() {
            NextBusData.All r = NextBusData.lastAll;
            if (r == null) { r = NextBusData.fetchAll(c); NextBusData.lastAll = r; }   // the process was restarted: ask once here (this call may block)
            List<Row> out = new ArrayList<>();
            for (NextBusData.Section s : r.sections) {
                Row h = new Row();
                h.head = true;
                h.a = s.label;
                h.b = s.stop;
                out.add(h);
                if (s.buses.isEmpty()) {
                    Row n = new Row();
                    n.a = s.note.isEmpty() ? "No buses." : s.note;
                    out.add(n);
                }
                for (NextBusData.Bus b : s.buses) {
                    Row x = new Row();
                    x.a = b.line + (b.to.isEmpty() ? "" : " to " + b.to);
                    x.b = b.time + "  (" + NextBusData.in(r, b) + (b.late >= 2 ? ", +" + b.late : "") + ")";
                    out.add(x);
                }
            }
            rows.clear();
            rows.addAll(out);
        }

        @Override public int getCount() { return rows.size(); }

        @Override
        public RemoteViews getViewAt(int i) {
            if (i < 0 || i >= rows.size()) return null;
            Row r = rows.get(i);
            RemoteViews v = new RemoteViews(c.getPackageName(), r.head ? R.layout.widget_row_head : R.layout.widget_row_bus);
            if (r.head) {
                v.setTextViewText(R.id.rh_label, r.a);
                v.setTextViewText(R.id.rh_stop, r.b);
            } else {
                v.setTextViewText(R.id.rb_to, r.a);
                v.setTextViewText(R.id.rb_time, r.b);
            }
            v.setOnClickFillInIntent(r.head ? R.id.rh_root : R.id.rb_root, new Intent());
            return v;
        }

        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 2; }
        @Override public long getItemId(int i) { return i; }
        @Override public boolean hasStableIds() { return false; }
    }
}
