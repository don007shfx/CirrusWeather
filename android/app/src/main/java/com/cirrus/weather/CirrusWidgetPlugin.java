package com.cirrus.weather;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets the web app hand its place and units to the home-screen widget. */
@CapacitorPlugin(name = "CirrusWidget")
public class CirrusWidgetPlugin extends Plugin {
    @PluginMethod
    public void setPlace(PluginCall call) {
        Double lat = call.getDouble("latitude");
        Double lon = call.getDouble("longitude");
        if (lat == null || lon == null) {
            call.reject("latitude and longitude are required");
            return;
        }
        final Context ctx = getContext().getApplicationContext();
        String name = PlaceNames.label(call.getString("name", ""), call.getString("admin1", ""), call.getString("countryCode", ""));
        String units = "imperial".equals(call.getString("units")) ? "imperial" : "metric";
        android.content.SharedPreferences p = WeatherRepo.prefs(ctx);
        boolean same = String.valueOf(lat).equals(p.getString("lat", null))
            && String.valueOf(lon).equals(p.getString("lon", null))
            && units.equals(p.getString("units", null))
            && name.equals(p.getString("name", null))
            && System.currentTimeMillis() - p.getLong("fetched", 0) < 15 * 60 * 1000L;
        WeatherRepo.savePlace(ctx, name, lat, lon, units);
        if (!same) new Thread(() -> WeatherWidgetProvider.refreshAll(ctx)).start();
        call.resolve(new JSObject());
    }
}
