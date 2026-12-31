package com.cirrus.weather;

import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CirrusWidgetPlugin.class);
        registerPlugin(CirrusUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Debug builds allow Chrome DevTools inspection; release builds stay locked.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        hideNativeIslandsOverlay();
    }

    @Override
    public void onResume() {
        super.onResume();
        hideNativeIslandsOverlay();
    }

    /**
     * The Geolocation plugin adds Native Islands overlay views for its optional native location
     * button. This app does not use that button. Without an Ionic web runtime to drive it, the
     * overlay can stay on top of the WebView and show a stale launch snapshot, so keep it hidden.
     */
    private void hideNativeIslandsOverlay() {
        View content = findViewById(android.R.id.content);
        if (!(content instanceof ViewGroup) || ((ViewGroup) content).getChildCount() == 0) return;
        View root = ((ViewGroup) content).getChildAt(0);
        if (!(root instanceof ViewGroup)) return;
        ViewGroup group = (ViewGroup) root;
        for (int i = 0; i < group.getChildCount(); i++) {
            View child = group.getChildAt(i);
            if (child.getClass().getName().startsWith("io.ionic.libs.ionnativeislandslib.")) {
                child.setVisibility(View.GONE);
            }
        }
    }
}
