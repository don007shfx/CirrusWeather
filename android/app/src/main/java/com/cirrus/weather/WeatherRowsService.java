package com.cirrus.weather;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.text.format.DateFormat;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Feeds the scrollable hourly / daily rows in the large widget. */
public class WeatherRowsService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        return new Factory(getApplicationContext(), id);
    }

    private static final class Row {
        String label;
        String icon;
        String pop;
        String temp;
        String wind;
    }

    private static final class Factory implements RemoteViewsFactory {
        private final Context context;
        private final int widgetId;
        private final List<Row> rows = new ArrayList<>();

        Factory(Context context, int widgetId) {
            this.context = context;
            this.widgetId = widgetId;
        }

        @Override public void onCreate() {}

        @Override
        public void onDataSetChanged() {
            rows.clear();
            JSONObject json = WeatherRepo.cached(context, widgetId);
            if (json == null) return;
            try {
                if ("daily".equals(WeatherRepo.mode(context, widgetId))) buildDaily(json);
                else buildHourly(json);
            } catch (Exception ignored) {
                rows.clear();
            }
        }

        private void buildHourly(JSONObject json) throws Exception {
            JSONObject hourly = json.getJSONObject("hourly");
            JSONArray time = hourly.getJSONArray("time");
            JSONArray temp = hourly.getJSONArray("temperature_2m");
            JSONArray code = hourly.getJSONArray("weather_code");
            JSONArray pop = hourly.getJSONArray("precipitation_probability");
            JSONArray day = hourly.getJSONArray("is_day");
            JSONArray prec = hourly.optJSONArray("precipitation");
            JSONArray wsp = hourly.optJSONArray("wind_speed_10m");
            JSONArray snowH = hourly.optJSONArray("snowfall");
            String now = json.getJSONObject("current").getString("time").substring(0, 13);
            int start = 0;
            for (int i = 0; i < time.length(); i++) {
                if (time.getString(i).startsWith(now)) { start = i; break; }
            }
            boolean h24 = DateFormat.is24HourFormat(context);
            for (int i = start; i < Math.min(time.length(), start + 36); i++) {
                if (temp.isNull(i)) continue;
                Row r = new Row();
                int hour = Integer.parseInt(time.getString(i).substring(11, 13));
                if (i == start) r.label = "Now";
                else if (h24) r.label = String.format(Locale.US, "%02d:00", hour);
                else r.label = (hour % 12 == 0 ? 12 : hour % 12) + (hour < 12 ? " AM" : " PM");
                r.icon = WeatherRepo.emoji(code.isNull(i) ? 3 : code.getInt(i), day.isNull(i) || day.getInt(i) == 1);
                int p = pop.isNull(i) ? 0 : pop.getInt(i);
                double a = prec == null || prec.isNull(i) ? 0 : prec.getDouble(i);
                String acc = WeatherRepo.accum(context, a, snowH == null || snowH.isNull(i) ? 0 : snowH.getDouble(i));
                r.pop = p >= 10 || a > 0 ? "💧 " + p + "%" + (acc.isEmpty() ? "" : " · " + acc) : "";
                r.wind = wsp == null || wsp.isNull(i) ? "" : WeatherRepo.windText(context, wsp.getDouble(i));
                r.temp = WeatherRepo.temp(temp.getDouble(i));
                rows.add(r);
            }
        }

        private void buildDaily(JSONObject json) throws Exception {
            JSONObject daily = json.getJSONObject("daily");
            JSONArray time = daily.getJSONArray("time");
            JSONArray hi = daily.getJSONArray("temperature_2m_max");
            JSONArray lo = daily.getJSONArray("temperature_2m_min");
            JSONArray code = daily.getJSONArray("weather_code");
            JSONArray pop = daily.getJSONArray("precipitation_probability_max");
            JSONArray sum = daily.optJSONArray("precipitation_sum");
            JSONArray wmax = daily.optJSONArray("wind_speed_10m_max");
            JSONArray snowD = daily.optJSONArray("snowfall_sum");
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            SimpleDateFormat out = new SimpleDateFormat("EEE d", Locale.getDefault());
            int days = Math.min(14, time.length());
            for (int i = 0; i < days; i++) {
                if (hi.isNull(i) || lo.isNull(i)) continue;
                Row r = new Row();
                r.label = i == 0 ? "Today" : out.format(in.parse(time.getString(i)));
                r.icon = WeatherRepo.emoji(code.isNull(i) ? 3 : code.getInt(i), true);
                int p = pop.isNull(i) ? 0 : pop.getInt(i);
                double a = sum == null || sum.isNull(i) ? 0 : sum.getDouble(i);
                String acc = WeatherRepo.accum(context, a, snowD == null || snowD.isNull(i) ? 0 : snowD.getDouble(i));
                r.pop = p >= 10 || a > 0 ? "💧 " + p + "%" + (acc.isEmpty() ? "" : " · " + acc) : "";
                r.wind = wmax == null || wmax.isNull(i) ? "" : WeatherRepo.windText(context, wmax.getDouble(i));
                r.temp = WeatherRepo.temp(hi.getDouble(i)) + " / " + WeatherRepo.temp(lo.getDouble(i));
                rows.add(r);
            }
        }

        @Override public void onDestroy() { rows.clear(); }
        @Override public int getCount() { return rows.size(); }

        @Override
        public RemoteViews getViewAt(int position) {
            RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_row);
            if (position < 0 || position >= rows.size()) return v;
            Row r = rows.get(position);
            v.setTextViewText(R.id.r_label, r.label);
            v.setTextViewText(R.id.r_icon, r.icon);
            v.setTextViewText(R.id.r_pop, r.wind.isEmpty() ? r.pop : r.pop.isEmpty() ? r.wind : r.wind + "\n" + r.pop);
            v.setTextViewText(R.id.r_temp, r.temp);
            v.setOnClickFillInIntent(R.id.r_root, new Intent());
            return v;
        }

        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 1; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return false; }
    }
}
