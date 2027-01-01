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

/** Resizable home-screen widget: 1x1 temperature, 1x4 summary, 2x4 scrollable hourly or 14-day forecast. */
public class WeatherWidgetProvider extends AppWidgetProvider {
    static final String ACTION_TOGGLE = "com.cirrus.weather.WIDGET_TOGGLE";
    static final String ACTION_SHIFT = "com.cirrus.weather.WIDGET_SHIFT";

    /** 0 = scroll list, 1 = days across, 2 = hours across. */
    private static int kindOf(AppWidgetManager mgr, int id) {
        android.appwidget.AppWidgetProviderInfo info = mgr.getAppWidgetInfo(id);
        String n = info == null ? "" : info.provider.getClassName();
        if (n.endsWith("WeatherDaysWidgetProvider")) return 1;
        if (n.endsWith("WeatherHoursWidgetProvider")) return 2;
        return 0;
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
        renderAll(context, mgr, ids);
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                WeatherRepo.fetch(context);
                for (int id : ids) if (WeatherRepo.hasOwnPlace(context, id)) WeatherRepo.fetchWidget(context, id);
                renderAll(context, mgr, ids);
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
        if (ACTION_SHIFT.equals(intent.getAction())) {
            int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (id != AppWidgetManager.INVALID_APPWIDGET_ID) {
                AppWidgetManager mgr = AppWidgetManager.getInstance(context);
                int w = mgr.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
                int n = WeatherColumns.count(w);
                int dir = intent.getIntExtra("dir", 1);
                WeatherRepo.setOffset(context, id, WeatherRepo.offset(context, id) + dir * n);
                render(context, mgr, id);
            }
            return;
        }
        super.onReceive(context, intent);
    }

    /** Re-reads the forecast from the network and redraws every widget. Call off the main thread. */
    static void refreshAll(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int[] a = mgr.getAppWidgetIds(new ComponentName(context, WeatherWidgetProvider.class));
        int[] b = mgr.getAppWidgetIds(new ComponentName(context, WeatherDaysWidgetProvider.class));
        int[] c = mgr.getAppWidgetIds(new ComponentName(context, WeatherHoursWidgetProvider.class));
        int[] ids = new int[a.length + b.length + c.length];
        System.arraycopy(a, 0, ids, 0, a.length);
        System.arraycopy(b, 0, ids, a.length, b.length);
        System.arraycopy(c, 0, ids, a.length + b.length, c.length);
        if (ids.length == 0) return;
        WeatherRepo.fetch(context);
        for (int id : ids) if (WeatherRepo.hasOwnPlace(context, id)) WeatherRepo.fetchWidget(context, id);
        renderAll(context, mgr, ids);
    }

    /** Redraws one widget now, then again once its forecast has downloaded. */
    static void refreshOne(Context context, int id) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        render(context, mgr, id);
        new Thread(() -> {
            boolean ok = WeatherRepo.hasOwnPlace(context, id) ? WeatherRepo.fetchWidget(context, id) : WeatherRepo.fetch(context);
            if (ok) {
                render(context, mgr, id);
                if (kindOf(mgr, id) == 0) mgr.notifyAppWidgetViewDataChanged(id, R.id.w_list);
            }
        }).start();
    }

    private static PendingIntent pickPlace(Context context, int id) {
        Intent i = new Intent(context, WidgetPlaceActivity.class)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .setData(Uri.parse("cirrus://place/" + id))
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        return PendingIntent.getActivity(context, 1000 + id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Shortens text with … so it fits in maxDp at sizeSp. */
    private static CharSequence fit(Context c, CharSequence text, float sizeSp, boolean bold, float maxDp) {
        if (maxDp <= 0) return "";
        android.text.TextPaint tp = new android.text.TextPaint();
        tp.setTextSize(sizeSp * c.getResources().getConfiguration().fontScale);
        tp.setFakeBoldText(false);
        tp.setTypeface(bold ? android.graphics.Typeface.DEFAULT_BOLD : android.graphics.Typeface.DEFAULT);
        return android.text.TextUtils.ellipsize(text, tp, maxDp, android.text.TextUtils.TruncateAt.END);
    }

    private static String wrap(Context c, String text, float sizeSp, float maxDp, int maxLines) {
        if (widthDp(c, text, sizeSp, true) <= maxDp) return text;
        String[] words = text.split(" ");
        StringBuilder out = new StringBuilder();
        String line = "";
        int lines = 1;
        for (int i = 0; i < words.length; i++) {
            String t = line.isEmpty() ? words[i] : line + " " + words[i];
            if (line.isEmpty() || widthDp(c, t, sizeSp, true) <= maxDp) line = t;
            else if (lines < maxLines) { out.append(fit(c, line, sizeSp, true, maxDp)).append('\n'); line = words[i]; lines++; }
            else { StringBuilder r = new StringBuilder(line); for (int j = i; j < words.length; j++) r.append(' ').append(words[j]); line = r.toString(); break; }
        }
        return out.append(fit(c, line, sizeSp, true, maxDp)).toString();
    }

    private static float widthDp(Context c, CharSequence text, float sizeSp, boolean bold) {
        android.text.TextPaint tp = new android.text.TextPaint();
        tp.setTextSize(sizeSp * c.getResources().getConfiguration().fontScale);
        tp.setTypeface(bold ? android.graphics.Typeface.DEFAULT_BOLD : android.graphics.Typeface.DEFAULT);
        return tp.measureText(text.toString());
    }

    private static void renderAll(Context context, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) render(context, mgr, id);
    }

    private static int cellCount(int spanDp) {
        return Math.max(1, Math.round((spanDp + 30f) / 70f));
    }

    /** One launcher cell, in dp, from a widget span. A 1x1 tile is one cell. */
    private static float cellDp(int spanDp) {
        return spanDp / (float) cellCount(spanDp);
    }

    /**
     * Temperature text size of the 1x1 tile. A 1x1 uses its own span.
     * A wider or taller widget uses that same cell, so the number does not grow or shrink.
     */
    static float oneByOneTempSp(int widthDp, int heightDp) {
        int across = cellCount(widthDp);
        int down = cellCount(heightDp);
        float cell = across == 1 && down == 1
            ? Math.min(widthDp, heightDp)
            : (across >= down ? cellDp(widthDp) : cellDp(heightDp));
        return Math.max(20f, Math.min(46f, cell * 0.5f));
    }

    private static PendingIntent openApp(Context context) {
        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent shift(Context context, int id, int dir) {
        Intent i = new Intent(context, WeatherWidgetProvider.class)
            .setAction(ACTION_SHIFT)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .putExtra("dir", dir)
            .setData(Uri.parse("cirrus://shift/" + id + "/" + dir));
        return PendingIntent.getBroadcast(context, id * 2 + (dir > 0 ? 1 : 0), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void render(Context context, AppWidgetManager mgr, int id) {
        Bundle opts = mgr.getAppWidgetOptions(id);
        int w = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        int h = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 60);
        boolean forecast = w >= 180 && h >= 110;
        boolean wide = !forecast && w >= 180;
        int kind = kindOf(mgr, id);
        int layout = forecast && kind != 0 ? R.layout.widget_columns : forecast ? R.layout.widget_forecast : wide ? R.layout.widget_wide : R.layout.widget_compact;
        RemoteViews v = new RemoteViews(context.getPackageName(), layout);

        JSONObject json = WeatherRepo.cached(context, id);
        boolean day = true;
        String temp = "--°";
        String hilo = "";
        String cond = WeatherRepo.hasPlace(context) || WeatherRepo.hasOwnPlace(context, id) ? "Loading…" : "Open Cirrus once to set a place";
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
                    wind = WeatherRepo.windText(context, cur.getDouble("wind_speed_10m")) + " "
                        + WeatherRepo.compass(cur.optDouble("wind_direction_10m", 0));
                }
                int pop = (int) Math.round(daily.optJSONArray("precipitation_probability_max") != null
                    ? daily.getJSONArray("precipitation_probability_max").optDouble(0, 0) : 0);
                double amt = daily.optJSONArray("precipitation_sum") != null
                    ? daily.getJSONArray("precipitation_sum").optDouble(0, 0) : 0;
                double snow = daily.optJSONArray("snowfall_sum") != null
                    ? daily.getJSONArray("snowfall_sum").optDouble(0, 0) : 0;
                String acc = WeatherRepo.accum(context, amt, snow);
                rain = "💧 " + pop + "%" + (acc.isEmpty() ? "" : " · " + acc);
            }
        } catch (Exception ignored) {
            // Keep the placeholder text.
        }

        v.setInt(R.id.widget_root, "setBackgroundResource", day ? R.drawable.widget_bg_day : R.drawable.widget_bg_night);
        v.setTextViewText(R.id.w_temp, temp);
        v.setTextViewText(R.id.w_hilo, hilo);
        float tempSp = oneByOneTempSp(w, h);
        v.setTextViewTextSize(R.id.w_temp, TypedValue.COMPLEX_UNIT_SP, tempSp);
        v.setTextViewTextSize(R.id.w_hilo, TypedValue.COMPLEX_UNIT_SP, tempSp > 32f ? 13f : 11f);
        if (layout != R.layout.widget_compact) {
            v.setTextViewText(R.id.w_icon, icon);
            v.setTextViewText(R.id.w_cond, cond);
            v.setTextViewText(R.id.w_place, WeatherRepo.placeName(context, id));
            v.setTextViewTextSize(R.id.w_cond, TypedValue.COMPLEX_UNIT_SP, 14f);
            v.setTextViewTextSize(R.id.w_place, TypedValue.COMPLEX_UNIT_SP, 12f);
            v.setTextViewTextSize(R.id.w_icon, TypedValue.COMPLEX_UNIT_SP, Math.max(22f, tempSp * 0.85f));
            if (layout == R.layout.widget_wide) {
                v.setTextViewText(R.id.w_wind, wind);
                v.setTextViewText(R.id.w_rain, rain);
            }
        }

        PendingIntent open = openApp(context);
        if (forecast) {
            // 2.2.5: the place sits in the header, evenly spaced between the conditions and the buttons.
            boolean cols = kind != 0;
            float tSp = cols ? tempSp * 1.5f : tempSp;
            float cSp = cols ? 21f : 14f;
            float iconSp = Math.max(22f, tempSp * 0.85f);
            String fullPlace = WeatherRepo.placeName(context, id);
            String place = fullPlace.contains(",") ? fullPlace.substring(0, fullPlace.indexOf(',')) : fullPlace;
            float room = w - 20f - iconSp * 1.25f - 6f - widthDp(context, temp, tSp, true) - 10f
                - (cols ? 94f : 70f) - 16f;
            float placeW = cols ? 0f : Math.min(widthDp(context, place, 13f, true), Math.max(40f, room * 0.4f));
            float condRoom = room - placeW;
            v.setTextViewText(R.id.w_cond, fit(context, cond, cSp, false, condRoom));
            v.setTextViewText(R.id.w_hilo, fit(context, hilo, tempSp > 32f ? 13f : 11f, false, condRoom));
            if (cols) {
                // 2.2.8: full "City, Region" on its own line above the temperature; its left edge is at the icon's middle.
                float half = iconSp * 1.25f / 2f;
                v.setTextViewText(R.id.w_place, fit(context, fullPlace, 16.25f, true, w - 20f - half));
                v.setTextViewTextSize(R.id.w_place, TypedValue.COMPLEX_UNIT_SP, 16.25f);
                v.setViewPadding(R.id.w_place, Math.round(half * context.getResources().getDisplayMetrics().density), 0, 0, 0);
            } else {
                v.setTextViewText(R.id.w_place, fit(context, place, 13f, true, placeW));
                v.setTextViewTextSize(R.id.w_place, TypedValue.COMPLEX_UNIT_SP, 13f);
            }
            v.setOnClickPendingIntent(R.id.w_place, pickPlace(context, id));
        }
        if (forecast && kind != 0) {
            v.setTextViewText(R.id.w_temp, temp);
            // 2.2.4: Days across and Hours across show the temperature and conditions 50% larger.
            v.setTextViewTextSize(R.id.w_temp, TypedValue.COMPLEX_UNIT_SP, tempSp * 1.5f);
            v.setTextViewTextSize(R.id.w_cond, TypedValue.COMPLEX_UNIT_SP, 21f);
            v.setOnClickPendingIntent(R.id.w_header, open);
            int n = WeatherColumns.count(w);
            JSONObject data = WeatherRepo.cached(context, id);
            int total = WeatherColumns.total(data == null ? new JSONObject() : data, kind == 1);
            int off = Math.max(0, Math.min(WeatherRepo.offset(context, id), Math.max(0, total - n)));
            WeatherRepo.setOffset(context, id, off);
            WeatherColumns.fill(context, v, data, kind == 1, off, n, h >= 150);
            v.setViewVisibility(R.id.w_prev, off > 0 ? android.view.View.VISIBLE : android.view.View.INVISIBLE);
            v.setViewVisibility(R.id.w_next, off + n < total ? android.view.View.VISIBLE : android.view.View.INVISIBLE);
            v.setOnClickPendingIntent(R.id.w_prev, shift(context, id, -1));
            v.setOnClickPendingIntent(R.id.w_next, shift(context, id, 1));
            v.setOnClickPendingIntent(R.id.w_cols, open);
        } else if (forecast) {
            v.setOnClickPendingIntent(R.id.w_header, open);
            String mode = WeatherRepo.mode(context, id);
            v.setTextViewText(R.id.w_toggle, "daily".equals(mode) ? "14 days" : "Hourly");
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
        if (forecast && kind == 0) mgr.notifyAppWidgetViewDataChanged(id, R.id.w_list);
    }
}
