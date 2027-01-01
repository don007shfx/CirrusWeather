package com.cirrus.weather;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import org.json.JSONObject;

/** Saves the place the app is showing and keeps the last Open-Meteo answer for the widget. */
final class WeatherRepo {
    private static final String PREFS = "cirrus_widget";

    private WeatherRepo() {}

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void savePlace(Context c, String name, double lat, double lon, String units) {
        prefs(c).edit()
            .putString("name", name)
            .putString("lat", String.valueOf(lat))
            .putString("lon", String.valueOf(lon))
            .putString("units", units)
            .apply();
    }

    static boolean hasPlace(Context c) {
        return prefs(c).getString("lat", null) != null;
    }

    static String placeName(Context c) {
        return prefs(c).getString("name", "");
    }

    /** 2.2.5: a widget can show its own city instead of the app's place. */
    static boolean hasOwnPlace(Context c, int widgetId) {
        return prefs(c).getString("wlat_" + widgetId, null) != null;
    }

    static void saveWidgetPlace(Context c, int widgetId, String name, double lat, double lon) {
        prefs(c).edit()
            .putString("wname_" + widgetId, name)
            .putString("wlat_" + widgetId, String.valueOf(lat))
            .putString("wlon_" + widgetId, String.valueOf(lon))
            .remove("json_" + widgetId)
            .apply();
    }

    static void clearWidgetPlace(Context c, int widgetId) {
        prefs(c).edit().remove("wname_" + widgetId).remove("wlat_" + widgetId)
            .remove("wlon_" + widgetId).remove("json_" + widgetId).apply();
    }

    static String placeName(Context c, int widgetId) {
        return hasOwnPlace(c, widgetId) ? prefs(c).getString("wname_" + widgetId, "") : placeName(c);
    }

    static JSONObject cached(Context c, int widgetId) {
        if (!hasOwnPlace(c, widgetId)) return cached(c);
        String raw = prefs(c).getString("json_" + widgetId, null);
        if (raw == null) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    /** Downloads a fresh forecast for one widget that has its own city. Call off the main thread. */
    static boolean fetchWidget(Context c, int widgetId) {
        SharedPreferences p = prefs(c);
        String lat = p.getString("wlat_" + widgetId, null);
        String lon = p.getString("wlon_" + widgetId, null);
        if (lat == null || lon == null) return false;
        String body = download(lat, lon, imperial(c));
        if (body == null) return false;
        p.edit().putString("json_" + widgetId, body).apply();
        return true;
    }

    static JSONObject cached(Context c) {
        String raw = prefs(c).getString("json", null);
        if (raw == null) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    /** Downloads a fresh forecast. Call off the main thread. Returns true when the cache was updated. */
    static boolean fetch(Context c) {
        SharedPreferences p = prefs(c);
        String lat = p.getString("lat", null);
        String lon = p.getString("lon", null);
        if (lat == null || lon == null) return false;
        boolean imperial = "imperial".equals(p.getString("units", "metric"));
        String body = download(lat, lon, imperial);
        if (body == null) return false;
        p.edit().putString("json", body).putLong("fetched", System.currentTimeMillis()).apply();
        return true;
    }

    /** Returns the Open-Meteo answer for a place, or null. Call off the main thread. */
    static String download(String lat, String lon, boolean imperial) {
        String url = "https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lon
            + "&current=temperature_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m"
            + "&hourly=temperature_2m,weather_code,precipitation_probability,precipitation,snowfall,wind_speed_10m,is_day"
            + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max"
            + "&forecast_days=14&timezone=auto"
            + (imperial ? "&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch" : "");
        String body = get(url);
        if (body == null) return null;
        try {
            JSONObject json = new JSONObject(body);
            if (!json.has("current") || !json.has("hourly") || !json.has("daily")) return null;
            return body;
        } catch (Exception e) {
            return null;
        }
    }

    /** Plain HTTP GET; returns the body on 200, else null. Call off the main thread. */
    static String get(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            if (conn.getResponseCode() != 200) return null;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
            }
            return sb.toString();
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    static String mode(Context c, int widgetId) {
        return prefs(c).getString("mode_" + widgetId, "hourly");
    }

    static void setMode(Context c, int widgetId, String mode) {
        prefs(c).edit().putString("mode_" + widgetId, mode).apply();
    }

    static int offset(Context c, int widgetId) {
        return prefs(c).getInt("off_" + widgetId, 0);
    }

    static void setOffset(Context c, int widgetId, int off) {
        prefs(c).edit().putInt("off_" + widgetId, Math.max(0, off)).apply();
    }

    static void clearMode(Context c, int widgetId) {
        prefs(c).edit().remove("mode_" + widgetId).remove("off_" + widgetId).apply();
        clearWidgetPlace(c, widgetId);
    }

    static String temp(double v) {
        return String.format(Locale.US, "%d°", Math.round(v));
    }

    static String amount(Context c, double v) {
        return imperial(c) ? String.format(Locale.US, "%.2f in", v) : String.format(Locale.US, "%.1f mm", v);
    }

    /** Wind with its unit, e.g. "💨 12 km/h". */
    static String windText(Context c, double v) {
        return "💨 " + Math.round(v) + (imperial(c) ? " mph" : " km/h");
    }

    /** Snow if any fell (cm or in), otherwise rain (mm or in); empty when nothing fell. */
    static String accum(Context c, double rain, double snow) {
        if (snow > 0) return "❄️ " + String.format(Locale.US, "%.1f", snow) + (imperial(c) ? " in" : " cm");
        if (rain > 0) return "🌧 " + amount(c, rain);
        return "";
    }

    static String compass(double deg) {
        String[] d = {"N", "NE", "E", "SE", "S", "SW", "W", "NW"};
        return d[(int) Math.round(((deg % 360) + 360) % 360 / 45.0) % 8];
    }

    static boolean imperial(Context c) {
        return "imperial".equals(prefs(c).getString("units", "metric"));
    }

    static String emoji(int code, boolean day) {
        if (code == 0 || code == 1) return day ? (code == 0 ? "☀️" : "🌤️") : "🌙";
        if (code == 2) return day ? "⛅" : "☁️";
        if (code == 3) return "☁️";
        if (code == 45 || code == 48) return "🌫️";
        if (code >= 51 && code <= 57) return "🌦️";
        if (code >= 61 && code <= 67) return "🌧️";
        if (code >= 71 && code <= 77) return "🌨️";
        if (code >= 80 && code <= 82) return "🌦️";
        if (code == 85 || code == 86) return "🌨️";
        if (code >= 95) return "⛈️";
        return "☁️";
    }

    static String label(int code) {
        switch (code) {
            case 0: return "Clear sky";
            case 1: return "Mainly clear";
            case 2: return "Partly cloudy";
            case 3: return "Overcast";
            case 45: case 48: return "Fog";
            case 51: return "Light drizzle";
            case 53: return "Drizzle";
            case 55: return "Heavy drizzle";
            case 56: case 57: return "Freezing drizzle";
            case 61: return "Light rain";
            case 63: return "Moderate rain";
            case 65: return "Heavy rain";
            case 66: case 67: return "Freezing rain";
            case 71: return "Light snow";
            case 73: return "Moderate snow";
            case 75: return "Heavy snow";
            case 77: return "Snow grains";
            case 80: return "Light showers";
            case 81: return "Showers";
            case 82: return "Violent showers";
            case 85: return "Snow showers";
            case 86: return "Heavy snow showers";
            case 95: return "Thunderstorm";
            case 96: case 99: return "Thunderstorm, hail";
            default: return "Unsettled";
        }
    }
}
