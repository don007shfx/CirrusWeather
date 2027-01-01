package com.cirrus.weather;

import android.content.Context;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Fills the left-to-right day or hour columns of the 2x4 "days across" and "hours across" widgets. */
final class WeatherColumns {
    static final int MAX = 8;
    private static final int[] COL = {R.id.c0, R.id.c1, R.id.c2, R.id.c3, R.id.c4, R.id.c5, R.id.c6, R.id.c7};
    private static final int[] DAY = {R.id.c0_day, R.id.c1_day, R.id.c2_day, R.id.c3_day, R.id.c4_day, R.id.c5_day, R.id.c6_day, R.id.c7_day};
    private static final int[] LABEL = {R.id.c0_label, R.id.c1_label, R.id.c2_label, R.id.c3_label, R.id.c4_label, R.id.c5_label, R.id.c6_label, R.id.c7_label};
    private static final int[] ICON = {R.id.c0_icon, R.id.c1_icon, R.id.c2_icon, R.id.c3_icon, R.id.c4_icon, R.id.c5_icon, R.id.c6_icon, R.id.c7_icon};
    private static final int[] TEMP = {R.id.c0_temp, R.id.c1_temp, R.id.c2_temp, R.id.c3_temp, R.id.c4_temp, R.id.c5_temp, R.id.c6_temp, R.id.c7_temp};
    private static final int[] LO = {R.id.c0_lo, R.id.c1_lo, R.id.c2_lo, R.id.c3_lo, R.id.c4_lo, R.id.c5_lo, R.id.c6_lo, R.id.c7_lo};
    private static final int[] POP = {R.id.c0_pop, R.id.c1_pop, R.id.c2_pop, R.id.c3_pop, R.id.c4_pop, R.id.c5_pop, R.id.c6_pop, R.id.c7_pop};
    private static final int[] AMT = {R.id.c0_amt, R.id.c1_amt, R.id.c2_amt, R.id.c3_amt, R.id.c4_amt, R.id.c5_amt, R.id.c6_amt, R.id.c7_amt};
    private static final int[] WIND = {R.id.c0_wind, R.id.c1_wind, R.id.c2_wind, R.id.c3_wind, R.id.c4_wind, R.id.c5_wind, R.id.c6_wind, R.id.c7_wind};

    private WeatherColumns() {}

    /** How many columns fit in a widget this wide (dp). */
    static int count(int widthDp) {
        return Math.max(3, Math.min(MAX, (widthDp - 20) / 50));
    }

    /** Number of columns of data available. */
    static int total(JSONObject json, boolean days) {
        try {
            if (days) return Math.min(14, json.getJSONObject("daily").getJSONArray("time").length());
            return 48;
        } catch (Exception e) {
            return 0;
        }
    }

    /** Fills the columns; returns how many columns of data exist in total (0 when there is no data). */
    static int fill(Context c, RemoteViews v, JSONObject json, boolean days, int offset, int n, boolean tall) {
        for (int i = 0; i < MAX; i += 1) v.setViewVisibility(COL[i], i < n ? View.VISIBLE : View.GONE);
        if (json == null) return 0;
        try {
            for (int i = 0; i < MAX; i += 1) v.setViewVisibility(DAY[i], days ? View.GONE : View.INVISIBLE);
            if (days) return fillDays(c, v, json, offset, n, tall);
            return fillHours(c, v, json, offset, n, tall);
        } catch (Exception e) {
            return 0;
        }
    }

    private static void set(RemoteViews v, int i, String label, String icon, String temp, String lo, String pop, String amt, String wind, boolean tall) {
        v.setTextViewText(LABEL[i], label);
        v.setTextViewText(ICON[i], icon);
        v.setTextViewText(TEMP[i], temp);
        v.setTextViewText(LO[i], lo);
        v.setViewVisibility(LO[i], lo.isEmpty() ? View.GONE : View.VISIBLE);
        v.setTextViewText(POP[i], pop);
        v.setTextViewText(AMT[i], amt);
        v.setViewVisibility(AMT[i], tall && !amt.isEmpty() ? View.VISIBLE : View.GONE);
        v.setTextViewText(WIND[i], wind);
    }

    private static int fillDays(Context c, RemoteViews v, JSONObject json, int offset, int n, boolean tall) throws Exception {
        JSONObject d = json.getJSONObject("daily");
        JSONArray time = d.getJSONArray("time");
        JSONArray hi = d.getJSONArray("temperature_2m_max");
        JSONArray lo = d.getJSONArray("temperature_2m_min");
        JSONArray code = d.getJSONArray("weather_code");
        JSONArray pop = d.getJSONArray("precipitation_probability_max");
        JSONArray sum = d.optJSONArray("precipitation_sum");
        JSONArray wmax = d.optJSONArray("wind_speed_10m_max");
        JSONArray snowD = d.optJSONArray("snowfall_sum");
        SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        SimpleDateFormat out = new SimpleDateFormat("EEE", Locale.getDefault());
        int total = Math.min(14, time.length());
        for (int i = 0; i < n; i += 1) {
            int k = offset + i;
            if (k >= total || hi.isNull(k) || lo.isNull(k)) {
                v.setViewVisibility(COL[i], View.INVISIBLE);
                continue;
            }
            v.setViewVisibility(COL[i], View.VISIBLE);
            int p = pop.isNull(k) ? 0 : pop.getInt(k);
            double a = sum == null || sum.isNull(k) ? 0 : sum.getDouble(k);
            set(v, i, k == 0 ? "Today" : out.format(in.parse(time.getString(k))),
                WeatherRepo.emoji(code.isNull(k) ? 3 : code.getInt(k), true),
                WeatherRepo.temp(hi.getDouble(k)), WeatherRepo.temp(lo.getDouble(k)),
                p >= 10 || a > 0 ? "💧 " + p + "%" : "",
                WeatherRepo.accum(c, a, snowD == null || snowD.isNull(k) ? 0 : snowD.getDouble(k)),
                wmax == null || wmax.isNull(k) ? "" : WeatherRepo.windText(c, wmax.getDouble(k)), tall);
        }
        return total;
    }

    private static int fillHours(Context c, RemoteViews v, JSONObject json, int offset, int n, boolean tall) throws Exception {
        JSONObject h = json.getJSONObject("hourly");
        JSONArray time = h.getJSONArray("time");
        JSONArray temp = h.getJSONArray("temperature_2m");
        JSONArray code = h.getJSONArray("weather_code");
        JSONArray pop = h.getJSONArray("precipitation_probability");
        JSONArray day = h.getJSONArray("is_day");
        JSONArray prec = h.optJSONArray("precipitation");
        JSONArray wsp = h.optJSONArray("wind_speed_10m");
        JSONArray snowH = h.optJSONArray("snowfall");
        String now = json.getJSONObject("current").getString("time").substring(0, 13);
        int start = 0;
        for (int i = 0; i < time.length(); i++) {
            if (time.getString(i).startsWith(now)) { start = i; break; }
        }
        int total = Math.min(48, time.length() - start);
        boolean h24 = DateFormat.is24HourFormat(c);
        SimpleDateFormat din = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        SimpleDateFormat dout = new SimpleDateFormat("EEE", Locale.getDefault());
        for (int i = 0; i < n; i += 1) {
            int k = start + offset + i;
            if (offset + i >= total || k >= time.length() || temp.isNull(k)) {
                v.setViewVisibility(COL[i], View.INVISIBLE);
                continue;
            }
            v.setViewVisibility(COL[i], View.VISIBLE);
            int hour = Integer.parseInt(time.getString(k).substring(11, 13));
            if (i == 0 || hour == 0) {
                v.setTextViewText(DAY[i], dout.format(din.parse(time.getString(k).substring(0, 10))));
                v.setViewVisibility(DAY[i], View.VISIBLE);
            }
            String label = offset + i == 0 ? "Now" : h24 ? String.format(Locale.US, "%02d:00", hour)
                : (hour % 12 == 0 ? 12 : hour % 12) + (hour < 12 ? " AM" : " PM");
            int p = pop.isNull(k) ? 0 : pop.getInt(k);
            double a = prec == null || prec.isNull(k) ? 0 : prec.getDouble(k);
            set(v, i, label,
                WeatherRepo.emoji(code.isNull(k) ? 3 : code.getInt(k), day.isNull(k) || day.getInt(k) == 1),
                WeatherRepo.temp(temp.getDouble(k)), "",
                p >= 10 || a > 0 ? "💧 " + p + "%" : "",
                WeatherRepo.accum(c, a, snowH == null || snowH.isNull(k) ? 0 : snowH.getDouble(k)),
                wsp == null || wsp.isNull(k) ? "" : WeatherRepo.windText(c, wsp.getDouble(k)), tall);
        }
        return total;
    }
}
