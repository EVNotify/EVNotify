package com.evnotify.storage;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaPlugin;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/** Reads the old file-origin bucket through WebView, never through its database files. */
public final class LegacyStorage extends CordovaPlugin {
    private static final String HELPER = "file:///android_asset/www/legacy-storage-recovery.html";
    private static final int TIMEOUT_MS = 5000;
    private static final int MAX_SNAPSHOT_BYTES = 1024 * 1024;
    private final Object stateLock = new Object();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private ReadAttempt active;

    private SharedPreferences preferences() {
        return cordova.getActivity().getSharedPreferences("evnotify_legacy_storage_v1", Context.MODE_PRIVATE);
    }

    private String asset(String name) throws Exception {
        try (InputStream input = cordova.getActivity().getAssets().open("www/" + name);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private JSONArray keys() throws Exception {
        return new JSONArray(asset("legacy-storage-keys.json"));
    }

    private JSONObject validate(JSONObject snapshot) throws Exception {
        if (snapshot.toString().getBytes(StandardCharsets.UTF_8).length > MAX_SNAPSHOT_BYTES)
            throw new JSONException("Snapshot is too large");
        Set<String> allowed = new HashSet<>();
        JSONArray manifest = keys();
        for (int i = 0; i < manifest.length(); i++) allowed.add(manifest.getString(i));
        Iterator<String> names = snapshot.keys();
        while (names.hasNext()) {
            String name = names.next();
            if (!allowed.contains(name) || !(snapshot.get(name) instanceof String))
                throw new JSONException("Invalid snapshot");
        }
        return snapshot;
    }

    private boolean suppressed() {
        String state = preferences().getString("status", "new");
        return "complete".equals(state) || "suppressed".equals(state);
    }

    private JSONObject validateAuth(JSONObject auth) throws Exception {
        if (!(auth.get("loggedOut") instanceof Boolean) ||
            !(auth.get("generation") instanceof String) || !(auth.get("backend") instanceof String))
            throw new JSONException("Invalid account state");
        JSONObject state = new JSONObject();
        boolean loggedOut = auth.getBoolean("loggedOut");
        state.put("loggedOut", loggedOut);
        state.put("generation", auth.getString("generation"));
        state.put("backend", auth.getString("backend"));
        if (loggedOut) {
            if (auth.has("session")) throw new JSONException("Invalid logged out state");
        } else {
            JSONObject session = validate(auth.getJSONObject("session"));
            if (!session.has("akey") || !session.has("token") ||
                session.getString("akey").isEmpty() || session.getString("token").isEmpty())
                throw new JSONException("Missing account credentials");
            state.put("session", session);
        }
        return state;
    }

    @Override
    public boolean execute(String action, JSONArray args, CallbackContext callback) {
        try {
            synchronized (stateLock) {
                SharedPreferences prefs = preferences();
                if ("getState".equals(action)) {
                    getState(prefs, callback);
                } else if ("stage".equals(action)) {
                    stage(prefs, args, callback);
                } else if ("complete".equals(action) || "suppress".equals(action)) {
                    finish(prefs, "suppress".equals(action), args, callback);
                } else if ("read".equals(action)) {
                    read(callback);
                } else {
                    return false;
                }
            }
        } catch (Exception error) {
            // Never include snapshots, tokens or exception messages in errors/logging.
            callback.error("RECOVERY_STATE_FAILED");
        }
        return true;
    }

    private void getState(SharedPreferences prefs, CallbackContext callback) throws Exception {
        JSONObject state = new JSONObject();
        String status = prefs.getString("status", "new");
        state.put("status", status);
        if (("pending".equals(status) || "complete".equals(status)) && prefs.contains("snapshot")) {
            state.put("snapshot", validate(new JSONObject(prefs.getString("snapshot", "{}"))));
        }
        if (prefs.contains("auth")) {
            state.put("auth", validateAuth(new JSONObject(prefs.getString("auth", "{}"))));
        }
        callback.success(state);
    }

    private void stage(SharedPreferences prefs, JSONArray args, CallbackContext callback) throws Exception {
        if (suppressed()) {
            callback.error("RECOVERY_SUPPRESSED");
            return;
        }
        JSONObject snapshot = validate(args.getJSONObject(0));
        if (prefs.edit().putString("snapshot", snapshot.toString()).putString("status", "pending").commit()) {
            callback.success();
        } else {
            callback.error("RECOVERY_STATE_WRITE_FAILED");
        }
    }

    private void finish(SharedPreferences prefs, boolean suppress, JSONArray args, CallbackContext callback)
            throws Exception {
        // A late completion must never undo an explicit logout/account change.
        String status = suppress || "suppressed".equals(prefs.getString("status", "new"))
            ? "suppressed" : "complete";
        SharedPreferences.Editor editor = prefs.edit().putString("status", status);
        // Keep the journal on completion so it can be replayed if the WebView has yet to flush localStorage.
        if ("suppressed".equals(status)) {
            editor.remove("snapshot");
        }
        if (suppress && args.length() > 0) {
            JSONObject options = args.getJSONObject(0);
            if (options.has("auth")) {
                editor.putString("auth", validateAuth(options.getJSONObject("auth")).toString());
            }
        }
        if (editor.commit()) {
            handler.post(() -> cancelRead("RECOVERY_SUPPRESSED"));
            callback.success();
        } else {
            callback.error("RECOVERY_STATE_WRITE_FAILED");
        }
    }

    private void read(CallbackContext callback) throws Exception {
        if (suppressed()) {
            callback.error("RECOVERY_SUPPRESSED");
            return;
        }
        final String reader = asset("legacy-storage-reader.js")
            .replace("__EVNOTIFY_LEGACY_KEYS__", keys().toString());
        handler.post(() -> beginRead(reader, callback));
    }

    @SuppressWarnings("deprecation")
    private void beginRead(String reader, CallbackContext callback) {
        synchronized (stateLock) {
            if (suppressed()) {
                callback.error("RECOVERY_SUPPRESSED");
                return;
            }
            if (active != null) {
                callback.error("RECOVERY_BUSY");
                return;
            }
            ReadAttempt attempt = new ReadAttempt(callback);
            active = attempt;
            handler.postDelayed(attempt.timeout, TIMEOUT_MS);
            try {
                // Same process, Context and default WebView profile as Cordova; no data suffix.
                WebView view = new WebView(cordova.getActivity());
                attempt.view = view;
                WebSettings settings = view.getSettings();
                settings.setJavaScriptEnabled(true);
                settings.setDomStorageEnabled(true);
                settings.setAllowFileAccess(true);
                settings.setAllowContentAccess(false);
                settings.setAllowFileAccessFromFileURLs(false);
                settings.setAllowUniversalAccessFromFileURLs(false);
                settings.setBlockNetworkLoads(true);
                view.setWebViewClient(new WebViewClient() {
                    private boolean reading;
                    @Override public boolean shouldOverrideUrlLoading(WebView webView, String url) {
                        return !HELPER.equals(url);
                    }
                    @Override public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
                        return !HELPER.equals(request.getUrl().toString());
                    }
                    @Override public WebResourceResponse shouldInterceptRequest(WebView webView, WebResourceRequest request) {
                        if (HELPER.equals(request.getUrl().toString())) return null;
                        return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                    }
                    @Override public void onPageFinished(WebView webView, String url) {
                        if (attempt.done || reading) return;
                        if (!HELPER.equals(url) || !HELPER.equals(webView.getUrl())) {
                            attempt.finish(null, "RECOVERY_ORIGIN_REJECTED");
                            return;
                        }
                        reading = true;
                        webView.evaluateJavascript(reader, result -> {
                            if (attempt.done) return;
                            try {
                                Object encoded = new JSONTokener(result).nextValue();
                                if (!(encoded instanceof String)) throw new JSONException("Read failed");
                                JSONObject snapshot = validate(new JSONObject((String) encoded));
                                synchronized (stateLock) {
                                    if (suppressed()) attempt.finish(null, "RECOVERY_SUPPRESSED");
                                    else attempt.finish(snapshot, null);
                                }
                            } catch (Exception error) {
                                attempt.finish(null, "RECOVERY_READ_FAILED");
                            }
                        });
                    }
                    @Override public void onReceivedError(WebView webView, WebResourceRequest request, WebResourceError error) {
                        if (request.isForMainFrame()) attempt.finish(null, "RECOVERY_READ_FAILED");
                    }
                });
                view.loadUrl(HELPER);
            } catch (Exception error) {
                attempt.finish(null, "RECOVERY_READ_FAILED");
            }
        }
    }

    private void cancelRead(String error) {
        if (active != null) active.finish(null, error);
    }

    @Override public void onReset() { handler.post(() -> cancelRead("RECOVERY_CANCELLED")); }
    @Override public void onDestroy() { handler.post(() -> cancelRead("RECOVERY_CANCELLED")); }

    private final class ReadAttempt {
        private final CallbackContext callback;
        private WebView view;
        private boolean done;
        private final Runnable timeout = () -> finish(null, "RECOVERY_TIMEOUT");
        private ReadAttempt(CallbackContext callback) { this.callback = callback; }
        private void finish(JSONObject snapshot, String error) {
            if (done) return;
            done = true;
            handler.removeCallbacks(timeout);
            if (active == this) active = null;
            if (view != null) {
                WebView obsolete = view;
                view = null;
                // Renderer/activity teardown may already have invalidated this WebView.
                // Cleanup must never prevent the caller's once-only completion callback.
                try { obsolete.stopLoading(); } catch (RuntimeException ignored) { }
                try { obsolete.destroy(); } catch (RuntimeException ignored) { }
            }
            if (error == null) callback.success(snapshot);
            else callback.error(error);
        }
    }
}
