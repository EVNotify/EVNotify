import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Set;

public class LegacyStorageHarness extends CordovaPlugin {
    private final Handler handler = new Handler();
    private ReadAttempt active;

    static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    static final class JSONObject {}

    static final class CallbackContext {
        int successes, errors;
        String error;
        JSONObject snapshot;

        void success(JSONObject value) {
            successes++;
            snapshot = value;
        }

        void error(String value) {
            errors++;
            error = value;
        }
    }

    static final class Handler {
        final Set<Runnable> delayed = new LinkedHashSet<>();
        final ArrayList<Runnable> posts = new ArrayList<>();

        void post(Runnable runnable) {
            posts.add(runnable);
        }

        void removeCallbacks(Runnable runnable) {
            delayed.remove(runnable);
        }

        void runPosts() {
            ArrayList<Runnable> ready = new ArrayList<>(posts);
            posts.clear();
            ready.forEach(Runnable::run);
        }
    }

    static final class WebView {
        int stops, destroys;
        boolean failStop, failDestroy;

        void stopLoading() {
            stops++;
            if (failStop) throw new IllegalStateException("Reader is already stopping");
        }

        void destroy() {
            destroys++;
            if (failDestroy) throw new IllegalStateException("Reader is already destroyed");
        }
    }

    /* PLUGIN_LIFECYCLE */

    private ReadAttempt start(CallbackContext callback) {
        ReadAttempt attempt = new ReadAttempt(callback);
        attempt.view = new WebView();
        active = attempt;
        handler.delayed.add(attempt.timeout);
        return attempt;
    }

    public static void main(String[] args) {
        String scenario = args[0];
        LegacyStorageHarness plugin = new LegacyStorageHarness();
        CallbackContext callback = new CallbackContext();
        ReadAttempt attempt = plugin.start(callback);
        WebView view = attempt.view;
        runCompletion(scenario, plugin, attempt, callback, view);
        checkLateCallbacks(scenario, plugin, attempt, callback, view);
        System.out.println("PASS " + scenario);
    }

    private static void runCompletion(
            String scenario,
            LegacyStorageHarness plugin,
            ReadAttempt attempt,
            CallbackContext callback,
            WebView view) {
        Runnable lateTimeout = attempt.timeout;
        JSONObject snapshot = new JSONObject();
        if (scenario.equals("stopFailure")) view.failStop = true;
        if (scenario.equals("destroyFailure")) view.failDestroy = true;

        if (scenario.equals("timeout")) lateTimeout.run();
        else if (scenario.equals("reset") || scenario.equals("destroy")) {
            if (scenario.equals("reset")) plugin.onReset();
            else plugin.onDestroy();
            plugin.handler.runPosts();
        } else attempt.finish(snapshot, null);

        check(callback.successes + callback.errors == 1, "Must deliver exactly one callback");
        if (scenario.equals("timeout"))
            check("RECOVERY_TIMEOUT".equals(callback.error), "Missing timeout error");
        else if (scenario.equals("reset") || scenario.equals("destroy"))
            check("RECOVERY_CANCELLED".equals(callback.error), "Missing lifecycle cancellation");
        else
            check(
                    callback.snapshot == snapshot && callback.errors == 0,
                    "Completion lost the recovered snapshot");
        check(plugin.active == null && attempt.view == null, "Retained completed reader");
        check(view.stops == 1 && view.destroys == 1, "Must stop and destroy the reader once");
        check(plugin.handler.delayed.isEmpty(), "Retained timeout after completion");
    }

    private static void checkLateCallbacks(
            String scenario,
            LegacyStorageHarness plugin,
            ReadAttempt attempt,
            CallbackContext callback,
            WebView view) {
        Runnable lateTimeout = attempt.timeout;
        ReadAttempt next = scenario.equals("stale") ? plugin.start(new CallbackContext()) : null;
        lateTimeout.run();
        attempt.finish(new JSONObject(), null);
        plugin.handler.runPosts();
        check(callback.successes + callback.errors == 1, "Late callback completed twice");
        check(view.stops == 1 && view.destroys == 1, "Late callback destroyed the reader twice");
        if (next != null) {
            check(plugin.active == next && next.view != null, "Late callback cleared a new reader");
            next.finish(null, "RECOVERY_CANCELLED");
        }
    }
}
