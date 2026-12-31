package com.cirrus.weather;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 2.2.5: city search for one widget. Opens from the widget's long-press edit button
 * (or by tapping the place name). Picking a city saves it for that widget only and closes.
 */
public class WidgetPlaceActivity extends Activity {
    private int widgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final List<double[]> coords = new ArrayList<>();
    private final List<String> names = new ArrayList<>();
    private final List<String> shorts = new ArrayList<>();
    private ArrayAdapter<String> adapter;
    private TextView status;
    private Runnable pending;
    private int seq = 0;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Bundle ex = getIntent().getExtras();
        if (ex != null) widgetId = ex.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return; }
        // Adding the widget without choosing keeps it on the app's place.
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId));

        int pad = dp(16);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#FF0F1B2D"));
        root.setFitsSystemWindows(true);
        root.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Widget location");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        root.addView(title);

        TextView now = new TextView(this);
        String current = WeatherRepo.placeName(this, widgetId);
        now.setText(WeatherRepo.hasOwnPlace(this, widgetId)
            ? "Now showing: " + current
            : "Now showing the app's place" + (current.isEmpty() ? "" : " (" + current + ")"));
        now.setTextColor(Color.parseColor("#B3FFFFFF"));
        now.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        now.setPadding(0, dp(4), 0, dp(12));
        root.addView(now);

        EditText search = new EditText(this);
        search.setHint("Search for a city");
        search.setSingleLine(true);
        search.setTextColor(Color.WHITE);
        search.setHintTextColor(Color.parseColor("#80FFFFFF"));
        search.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        root.addView(search, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        status = new TextView(this);
        status.setTextColor(Color.parseColor("#B3FFFFFF"));
        status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        status.setPadding(0, dp(6), 0, dp(6));
        root.addView(status);

        ListView list = new ListView(this);
        adapter = new ArrayAdapter<String>(this, android.R.layout.simple_list_item_1, names) {
            @Override
            public View getView(int position, View convertView, ViewGroup parent) {
                TextView t = (TextView) super.getView(position, convertView, parent);
                t.setTextColor(Color.WHITE);
                t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
                return t;
            }
        };
        list.setAdapter(adapter);
        list.setOnItemClickListener((parent, view, position, id) -> choose(position));
        root.addView(list, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        LinearLayout buttons = new LinearLayout(this);
        buttons.setGravity(Gravity.END);
        Button useApp = new Button(this);
        useApp.setText("Use app's place");
        useApp.setOnClickListener(v -> {
            WeatherRepo.clearWidgetPlace(this, widgetId);
            done();
        });
        Button cancel = new Button(this);
        cancel.setText("Close");
        cancel.setOnClickListener(v -> finish());
        buttons.addView(useApp);
        buttons.addView(cancel);
        root.addView(buttons);

        setContentView(root);

        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(Editable s) {
                if (pending != null) ui.removeCallbacks(pending);
                String q = s.toString().trim();
                pending = () -> lookUp(q);
                ui.postDelayed(pending, 350);
            }
        });
        search.requestFocus();
        ui.postDelayed(() -> {
            InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null) imm.showSoftInput(search, InputMethodManager.SHOW_IMPLICIT);
        }, 250);
    }

    private void lookUp(String q) {
        final int mine = ++seq;
        if (q.length() < 2) {
            names.clear(); shorts.clear(); coords.clear(); adapter.notifyDataSetChanged(); status.setText("");
            return;
        }
        status.setText("Searching…");
        new Thread(() -> {
            List<String> n = new ArrayList<>();
            List<String> sh = new ArrayList<>();
            List<double[]> c = new ArrayList<>();
            String err = null;
            try {
                String body = WeatherRepo.get("https://geocoding-api.open-meteo.com/v1/search?count=15&language=en&format=json&name="
                    + URLEncoder.encode(q, "UTF-8"));
                if (body == null) err = "Search failed. Check the connection.";
                else {
                    JSONArray r = new JSONObject(body).optJSONArray("results");
                    for (int i = 0; r != null && i < r.length(); i++) {
                        JSONObject o = r.getJSONObject(i);
                        StringBuilder label = new StringBuilder(o.optString("name"));
                        String a1 = o.optString("admin1", "");
                        String co = o.optString("country", "");
                        if (!a1.isEmpty() && !a1.equals(o.optString("name"))) label.append(", ").append(a1);
                        if (!co.isEmpty()) label.append(", ").append(co);
                        n.add(label.toString());
                        String cc = o.optString("country_code", "").toUpperCase();
                        String reg = (cc.equals("CA") || cc.equals("US") || cc.equals("IN")) && !a1.isEmpty() ? a1 : co.isEmpty() ? a1 : co;
                        sh.add(reg.isEmpty() || reg.equals(o.optString("name")) ? o.optString("name") : o.optString("name") + ", " + reg);
                        c.add(new double[] {o.getDouble("latitude"), o.getDouble("longitude")});
                    }
                }
            } catch (Exception e) {
                err = "Search failed.";
            }
            final String msg = err;
            ui.post(() -> {
                if (mine != seq) return;
                names.clear(); names.addAll(n);
                shorts.clear(); shorts.addAll(sh);
                coords.clear(); coords.addAll(c);
                adapter.notifyDataSetChanged();
                status.setText(msg != null ? msg : n.isEmpty() ? "No places found" : "");
            });
        }).start();
    }

    private void choose(int position) {
        if (position < 0 || position >= coords.size()) return;
        String full = names.get(position);
        String shortName = position < shorts.size() ? shorts.get(position) : full;
        double[] ll = coords.get(position);
        WeatherRepo.saveWidgetPlace(this, widgetId, shortName, ll[0], ll[1]);
        WeatherRepo.setOffset(this, widgetId, 0);
        done();
    }

    private void done() {
        WeatherWidgetProvider.refreshOne(getApplicationContext(), widgetId);
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId));
        finish();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
