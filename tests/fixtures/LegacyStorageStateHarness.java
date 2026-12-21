import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class LegacyStorageStateHarness extends CordovaPlugin {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    private static final int MAX_SNAPSHOT_BYTES = 1024 * 1024;
    private final Object stateLock = new Object();
    private final Handler handler = new Handler();
    private final DiskPreferences prefs;

    static final class Handler { void post(Runnable work) { work.run(); } }
    static final class DiskPreferences implements SharedPreferences {
        Map<String, String> memory = new LinkedHashMap<>();
        Map<String, String> disk = new LinkedHashMap<>();
        final List<String> events = new ArrayList<>();
        boolean failNext;
        public String getString(String key, String fallback) { return memory.getOrDefault(key, fallback); }
        public boolean contains(String key) { return memory.containsKey(key); }
        public Editor edit() {
            return new Editor() {
                final Map<String, String> pending = new LinkedHashMap<>(memory);

                public Editor putString(String key, String value) {
                    pending.put(key, value);
                    return this;
                }

                public Editor remove(String key) {
                    pending.remove(key);
                    return this;
                }

                public boolean commit() {
                    // Android updates its memory map even when persisting to disk fails.
                    memory = pending;
                    if (failNext) {
                        failNext = false;
                        events.add("failed");
                        return false;
                    }
                    disk = new LinkedHashMap<>(pending);
                    events.add("committed");
                    return true;
                }
            };
        }
        DiskPreferences coldStart() {
            DiskPreferences next = new DiskPreferences();
            next.disk = new LinkedHashMap<>(disk);
            next.memory = new LinkedHashMap<>(disk);
            return next;
        }
    }

    LegacyStorageStateHarness() { this(new DiskPreferences()); }
    LegacyStorageStateHarness(DiskPreferences prefs) { this.prefs = prefs; }
    private SharedPreferences preferences() { return prefs; }
    private JSONArray keys() { return new JSONArray(/* KEYS_JSON */); }
    private String asset(String name) { return ""; }
    private void beginRead(String reader, CallbackContext callback) { callback.success(new JSONObject()); }
    private void cancelRead(String error) {}

    /* PLUGIN_STATE */

    private CallbackContext invoke(String action, JSONObject argument) {
        JSONArray args = new JSONArray();
        if (argument != null) args.put(argument);
        CallbackContext callback = new CallbackContext();
        callback.events = prefs.events;
        check(execute(action, args, callback), "Unknown action");
        check(callback.successes + callback.errors == 1, "Expected one callback");
        return callback;
    }
    private void succeeds(String action, JSONObject argument) {
        CallbackContext callback = invoke(action, argument);
        check(
                callback.successes == 1 && callback.errors == 0,
                "Action failed: " + action + ": " + callback.error);
    }
    private JSONObject state() {
        CallbackContext callback = invoke("getState", null);
        check(callback.errors == 0, "State read failed");
        return callback.state;
    }
    private LegacyStorageStateHarness reboot() { return new LegacyStorageStateHarness(prefs.coldStart()); }
    private static JSONObject snapshot() {
        return new JSONObject().put("akey", "000123").put("token", "123456789012345678901234567890")
            .put("settings", "{\"car\":\"IONIQ_BEV\",\"syncMode\":0}").put("lng", "de");
    }
    private static JSONObject auth(boolean loggedOut, String generation) {
        JSONObject auth = new JSONObject().put("loggedOut", loggedOut).put("generation", generation)
            .put("backend", "https://example.test/");
        if (!loggedOut) auth.put("session", snapshot());
        return auth;
    }
    private void persistAuth(JSONObject auth) {
        succeeds("suppress", new JSONObject().put("auth", auth));
    }
    private static void same(JSONObject expected, JSONObject actual) {
        check(expected.similar(actual), "Changed persisted values");
    }

    public static void main(String[] args) {
        String scenario = args[0];
        LegacyStorageStateHarness plugin = new LegacyStorageStateHarness();
        if (scenario.equals("completeReplay") || scenario.equals("completeFailure")) {
            JSONObject snapshot = snapshot();
            plugin.succeeds("stage", snapshot);
            plugin = plugin.reboot();
            same(snapshot, plugin.state().getJSONObject("snapshot"));
            if (scenario.equals("completeFailure")) {
                plugin.prefs.failNext = true;
                check(
                        plugin.invoke("complete", null).errors == 1,
                        "Reported failed commit as success");
                plugin = plugin.reboot();
                check(
                        "pending".equals(plugin.state().getString("status")),
                        "Failed completion persisted");
            }
            plugin.succeeds("complete", null);
            plugin = plugin.reboot();
            check("complete".equals(plugin.state().getString("status")), "Lost completion status");
            same(snapshot, plugin.state().getJSONObject("snapshot"));
            check(plugin.invoke("read", null).errors == 1, "Reread completed legacy origin");
        } else {
            JSONObject original = auth(false, "7");
            plugin.succeeds("stage", snapshot());
            plugin.succeeds("complete", null);
            plugin.persistAuth(original);
            check(
                    plugin.prefs
                            .events
                            .subList(plugin.prefs.events.size() - 2, plugin.prefs.events.size())
                            .equals(java.util.Arrays.asList("committed", "success")),
                    "Acknowledged credentials before disk commit");
            plugin = plugin.reboot();
            same(original, plugin.state().getJSONObject("auth"));
            check(
                    !plugin.state().has("snapshot"),
                    "Account acceptance retained old migration snapshot");
            if (scenario.equals("authRoundtrip")) {
                JSONObject renewed = auth(false, "8");
                renewed.getJSONObject("session").put("token", "00000000000000000000000000000009");
                plugin.persistAuth(renewed);
                same(renewed, plugin.reboot().state().getJSONObject("auth"));
            } else if (scenario.equals("logoutRoundtrip")) {
                JSONObject logout = auth(true, "8");
                plugin.persistAuth(logout);
                plugin = plugin.reboot();
                same(logout, plugin.state().getJSONObject("auth"));
                check(!plugin.state().has("snapshot"), "Logout retained migration snapshot");
                plugin.succeeds("complete", null);
                plugin = plugin.reboot();
                same(logout, plugin.state().getJSONObject("auth"));
                check(
                        "suppressed".equals(plugin.state().getString("status")),
                        "Late completion undid logout");
            } else if (scenario.equals("noArgumentPreserves")) {
                plugin.succeeds("suppress", null);
                plugin.succeeds("complete", null);
                plugin = plugin.reboot();
                same(original, plugin.state().getJSONObject("auth"));
                check(
                        plugin.invoke("stage", snapshot()).errors == 1,
                        "Suppressed recovery accepted new journal");
            } else if (scenario.equals("commitFailure")) {
                plugin.prefs.failNext = true;
                check(
                        plugin.invoke("suppress", new JSONObject().put("auth", auth(true, "8")))
                                        .errors
                                == 1,
                        "Acknowledged credentials that failed to reach disk");
                same(original, plugin.reboot().state().getJSONObject("auth"));
            } else if (scenario.equals("invalidAuth")) {
                JSONObject[] invalid = {
                    auth(true, "8").put("session", snapshot()),
                    auth(false, "8").put("generation", 8),
                    auth(false, "8").put("session", snapshot().put("token", 123)),
                    auth(false, "8").put("session", snapshot().put("akey", "")),
                    auth(false, "8")
                            .put("session", snapshot().put("unrelated_private_key", "private"))
                };
                for (JSONObject candidate : invalid) {
                    check(
                            plugin.invoke("suppress", new JSONObject().put("auth", candidate))
                                            .errors
                                    == 1,
                            "Persisted invalid authoritative auth record");
                    same(original, plugin.reboot().state().getJSONObject("auth"));
                }
            } else throw new AssertionError("Unknown scenario");
        }
        System.out.println("PASS " + scenario);
    }
}
