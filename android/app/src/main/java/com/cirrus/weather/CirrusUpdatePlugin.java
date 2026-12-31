package com.cirrus.weather;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Downloads a GitHub APK into the app cache and opens Android's install screen. */
@CapacitorPlugin(name = "CirrusUpdate")
public class CirrusUpdatePlugin extends Plugin {
    @PluginMethod
    public void installApk(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("The update link was not secure.");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("The app is not open.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !activity.getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            settings.setData(Uri.parse("package:" + activity.getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(settings);
            JSObject waiting = new JSObject();
            waiting.put("status", "permission");
            call.resolve(waiting);
            return;
        }
        new Thread(() -> downloadAndOpen(call, activity, url)).start();
    }

    private void downloadAndOpen(PluginCall call, Activity activity, String url) {
        HttpURLConnection conn = null;
        File dest = new File(activity.getCacheDir(), "updates/cirrus-update.apk");
        try {
            File parent = dest.getParentFile();
            if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
                call.reject("Could not save the update.");
                return;
            }
            conn = openApk(url);
            InputStream in = conn.getInputStream();
            File partial = new File(parent, "cirrus-update.part");
            FileOutputStream out = new FileOutputStream(partial);
            byte[] buf = new byte[8192];
            int n;
            long total = 0;
            boolean zip = false;
            while ((n = in.read(buf)) >= 0) {
                if (!zip) {
                    zip = n >= 2 && buf[0] == 'P' && buf[1] == 'K';
                    if (!zip) {
                        out.close();
                        in.close();
                        partial.delete();
                        call.reject("The download was not an APK.");
                        return;
                    }
                }
                out.write(buf, 0, n);
                total += n;
                if (total > 80L * 1024L * 1024L) {
                    out.close();
                    in.close();
                    partial.delete();
                    call.reject("The update file was too large.");
                    return;
                }
            }
            out.close();
            in.close();
            if (total < 1024L * 1024L) {
                partial.delete();
                call.reject("The update file was incomplete.");
                return;
            }
            if (dest.exists() && !dest.delete()) {
                partial.delete();
                call.reject("Could not replace the old update file.");
                return;
            }
            if (!partial.renameTo(dest)) {
                partial.delete();
                call.reject("Could not save the update.");
                return;
            }
            Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", dest);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(uri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(install);
                    JSObject ok = new JSObject();
                    ok.put("status", "installer");
                    call.resolve(ok);
                } catch (Exception ex) {
                    call.reject("Could not open the installer.");
                }
            });
        } catch (Exception ex) {
            call.reject("Could not download the update.");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private HttpURLConnection openApk(String urlStr) throws Exception {
        String current = urlStr;
        for (int hop = 0; hop < 5; hop++) {
            URL url = new URL(current);
            if (!"https".equals(url.getProtocol())) throw new Exception("not https");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(120000);
            conn.setRequestProperty("User-Agent", "CirrusWeather");
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) throw new Exception("no location");
                current = new URL(url, loc).toString();
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new Exception("http " + code);
            }
            return conn;
        }
        throw new Exception("too many redirects");
    }
}
