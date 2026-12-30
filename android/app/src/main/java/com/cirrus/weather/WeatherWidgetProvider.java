package com.cirrus.weather;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.widget.RemoteViews;
import org.json.JSONObject;

/** Resizable home-screen widget: 1x1 temperature, 1x4 summary, 2x4 scrollable forecast. */
public class WeatherWidgetProvider extends AppWidgetProvider {
    static final String ACTION_TOGGLE = "com.cirrus.weather.WIDGET_TOGGLE";

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
        renderAll(context, mgr, ids);
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                if (WeatherRepo.fetch(context)) renderAll(context, mgr, ids);
            } finally {
                pending.finish();
            }
        }).start();
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager mgr, int id, Bundle newOptions) {
        render(context, mgr, id);
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        for (int id : ids) WeatherRepo.clearMode(context, id);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_TOGGLE.equals(intent.getAction())) {
            int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (id != AppWidgetManager.INVALID_APPWIDGET_ID) {
                String next = "hourly".equals(WeatherRepo.mode(context, id)) ? "daily" : "hourly";
                WeatherRepo.setMode(context, id, next);
                AppWidgetManager mgr = AppWidgetManager.getInstance(context);
                render(context, mgr, id);
            }
            return;
        }
        super.onReceive(context, intent);
    }

    /** Re-reads the forecast from the network and redraws every widget. Call off the main thread. */
    static void refreshAll(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, WeatherWidgetProvider.class));
        if (ids.length == 0) return;
        WeatherRepo.fetch(context);
        renderAll(context, mgr, ids);
    }

    private static void renderAll(Context context, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) render(context, mgr, id);
    }

    private static PendingIntent openApp(Context context) {
        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void render(Context context, AppWidgetManager mgr, int id) {
        Bundle opts = mgr.getAppWidgetOptions(id);
        int w = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        int h = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 60);
        boolean forecast = w >= 180 && h >= 110;
        boolean wide = !forecast && w >= 180;
        int layout = forecast ? R.layout.widget_forecast : wide ? R.layout.widget_wide : R.layout.widget_compact;
        RemoteViews v = new RemoteViews(context.getPackageName(), layout);

        JSONObject json = WeatherRepo.cached(context);
        boolean day = true;
        String temp = "--°";
        String hilo = "";
        String cond = WeatherRepo.hasPlace(context) ? "Loading…" : "Open Cirrus once to set a place";
        String icon = "☁️";
        String wind = "";
        String rain = "";
        try {
            if (json != null) {
                JSONObject cur = json.getJSONObject("current");
                JSONObject daily = json.getJSONObject("daily");
                int code = cur.getInt("weather_code");
                day = cur.optInt("is_day", 1) == 1;
                temp = WeatherRepo.temp(cur.getDouble("temperature_2m"));
                hilo = "H " + WeatherRepo.temp(daily.getJSONArray("temperature_2m_max").getDouble(0))
                    + "  L " + WeatherRepo.temp(daily.getJSONArray("temperature_2m_min").getDouble(0));
                cond = WeatherRepo.label(code);
                icon = WeatherRepo.emoji(code, day);
                boolean imp = WeatherRepo.imperial(context);
                if (cur.has("wind_speed_10m")) {
                    wind = "💨 " + Math.round(cur.getDouble("wind_speed_10m")) + (imp ? " mph " : " km/h ")
                        + WeatherRepo.compass(cur.optDouble("wind_direction_10m", 0));
                }
                int pop = (int) Math.round(daily.optJSONArray("precipitation_probability_max") != null
                    ? daily.getJSONArray("precipitation_probability_max").optDouble(0, 0) : 0);
                double amt = daily.optJSONArray("precipitation_sum") != null
                    ? daily.getJSONArray("precipitation_sum").optDouble(0, 0) : 0;
                rain = "💧 " + pop + "% · " + (imp ? String.format(java.util.Locale.US, "%.2f in", amt)
                    : String.format(java.util.Locale.US, "%.1f mm", amt));
            }
        } catch (Exception ignored) {
            // Keep the placeholder text.
        }

        v.setInt(R.id.widget_root, "setBackgroundResource", day ? R.drawable.widget_bg_day : R.drawable.widget_bg_night);
        v.setTextViewText(R.id.w_temp, temp);
        v.setTextViewText(R.id.w_hilo, hilo);
        if (layout == R.layout.widget_compact) {
            float size = Math.max(20f, Math.min(46f, Math.min(w, h) * 0.5f));
            v.setTextViewTextSize(R.id.w_temp, TypedValue.COMPLEX_UNIT_SP, size);
            v.setTextViewTextSize(R.id.w_hilo, TypedValue.COMPLEX_UNIT_SP, size > 32f ? 13f : 11f);
        } else {
            v.setTextViewText(R.id.w_icon, icon);
            v.setTextViewText(R.id.w_cond, cond);
            v.setTextViewText(R.id.w_place, WeatherRepo.placeName(context));
            if (layout == R.layout.widget_wide) {
                v.setTextViewText(R.id.w_wind, wind);
                v.setTextViewText(R.id.w_rain, rain);
            }
        }

        PendingIntent open = openApp(context);
        if (forecast) {
            v.setOnClickPendingIntent(R.id.w_header, open);
            String mode = WeatherRepo.mode(context, id);
            v.setTextViewText(R.id.w_toggle, "daily".equals(mode) ? "7 days" : "Hourly");
            Intent toggle = new Intent(context, WeatherWidgetProvider.class)
                .setAction(ACTION_TOGGLE)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                .setData(Uri.parse("cirrus://widget/" + id));
            v.setOnClickPendingIntent(R.id.w_toggle,
                PendingIntent.getBroadcast(context, id, toggle, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            Intent svc = new Intent(context, WeatherRowsService.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            svc.setData(Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME)));
            v.setRemoteAdapter(R.id.w_list, svc);
            Intent tmpl = new Intent(context, MainActivity.class);
            tmpl.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            v.setPendingIntentTemplate(R.id.w_list,
                PendingIntent.getActivity(context, 1, tmpl, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE));
        } else {
            v.setOnClickPendingIntent(R.id.widget_root, open);
        }
        mgr.updateAppWidget(id, v);
        if (forecast) mgr.notifyAppWidgetViewDataChanged(id, R.id.w_list);
    }
}
