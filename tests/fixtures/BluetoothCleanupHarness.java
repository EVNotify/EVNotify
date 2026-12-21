import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

public class BluetoothCleanupHarness {
    static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    static class PluginResult {
        enum Status {
            OK,
            NO_RESULT,
            ERROR
        }

        final Status status;
        final Object value;
        boolean keepCallback;

        PluginResult(Status status) {
            this(status, null);
        }

        PluginResult(Status status, Object value) {
            this.status = status;
            this.value = value;
        }

        void setKeepCallback(boolean keep) {
            keepCallback = keep;
        }
    }

    static class CallbackContext {
        final List<Object> data = new ArrayList<>();
        int releases;
        int successes;
        int registrations;

        synchronized void sendPluginResult(PluginResult result) {
            check(releases == 0, "Delivery/release attempted on a closed callback");
            if (result.status == PluginResult.Status.OK) data.add(result.value);
            if (result.status == PluginResult.Status.NO_RESULT) {
                if (result.keepCallback) registrations++;
                else releases++;
            }
        }

        void success() {
            successes++;
        }

        void success(Object value) {
            successes++;
        }

        void error(String value) {
            throw new AssertionError(value);
        }
    }

    static class BlockingCallback extends CallbackContext {
        final CountDownLatch delivering = new CountDownLatch(1);
        final CountDownLatch proceed = new CountDownLatch(1);
        final AtomicBoolean first = new AtomicBoolean(true);

        @Override
        void sendPluginResult(PluginResult result) {
            if (result.status == PluginResult.Status.OK && first.getAndSet(false)) {
                delivering.countDown();
                try {
                    check(proceed.await(5, TimeUnit.SECONDS), "Delivery timed out");
                } catch (InterruptedException error) {
                    throw new AssertionError(error);
                }
            }
            super.sendPluginResult(result);
        }
    }

    // Platform calls are stubs; subscription state and execute() are copied from
    // the patched plugin below, including the real permission-request gate.
    static class CordovaArgs {
        String getString(int index) {
            return ">";
        }

        int getInt(int index) {
            return 1;
        }

        byte[] getArrayBuffer(int index) {
            return new byte[] {1};
        }
    }

    static class JSONException extends Exception {}

    static class Manifest {
        static class permission {
            static final String ACCESS_COARSE_LOCATION = "coarse";
            static final String BLUETOOTH_CONNECT = "connect";
            static final String BLUETOOTH_SCAN = "scan";
        }
    }

    static class android {
        static class os {
            static class Build {
                static class VERSION {
                    static final int SDK_INT = 36;
                }

                static class VERSION_CODES {
                    static final int S = 31;
                }
            }
        }
    }

    static class LOG {
        static void d(String tag, String message) {}
    }

    static class Intent {
        Intent(String action) {}

        void putExtra(String name, int value) {}
    }

    static class Settings {
        static final String ACTION_BLUETOOTH_SETTINGS = "settings";
    }

    static class Activity {
        void startActivity(Intent intent) {}
    }

    static class FakeCordova {
        boolean granted = true;
        int permissionChecks;
        int permissionRequests;

        boolean hasPermission(String permission) {
            permissionChecks++;
            return granted;
        }

        void requestPermission(Object plugin, int code, String permission) {
            permissionRequests++;
        }

        Activity getActivity() {
            return new Activity();
        }

        void startActivityForResult(Object plugin, Intent intent, int code) {}
    }

    static class BluetoothAdapter {
        static final String ACTION_REQUEST_ENABLE = "enable";
        static final String ACTION_REQUEST_DISCOVERABLE = "discover";
        static final String EXTRA_DISCOVERABLE_DURATION = "duration";
        static int accesses;

        static BluetoothAdapter getDefaultAdapter() {
            accesses++;
            return new BluetoothAdapter();
        }

        boolean isEnabled() {
            return true;
        }

        void setName(String name) {}
    }

    static class BluetoothSerialService {
        static final int STATE_CONNECTED = 1;
        static int constructions;
        int stops;

        BluetoothSerialService(Object handler) {
            constructions++;
        }

        void stop() {
            stops++;
        }

        void write(byte[] value) {}

        int getState() {
            return 0;
        }
    }

    static class Plugin {
        /* ACTUAL_PLUGIN_FIELDS */
        final FakeCordova cordova = new FakeCordova();
        final Object mHandler = new Object();

        void listBondedDevices(CallbackContext callback) {}

        void connect(CordovaArgs args, boolean secure, CallbackContext callback) {}

        void discoverUnpairedDevices(CallbackContext callback) {}

        /* ACTUAL_PLUGIN_METHODS */
    }

    static CallbackContext subscribe(Plugin plugin, boolean raw, CallbackContext callback)
            throws Exception {
        check(
                plugin.execute(raw ? "subscribeRaw" : "subscribe", new CordovaArgs(), callback),
                "Subscribe not handled");
        check(callback.registrations == 1, "Stream callback not registered");
        return callback;
    }

    static CallbackContext unsubscribe(Plugin plugin, boolean raw) throws Exception {
        CallbackContext request = new CallbackContext();
        check(
                plugin.execute(raw ? "unsubscribeRaw" : "unsubscribe", new CordovaArgs(), request),
                "Cleanup not handled");
        check(request.successes == 1, "Cleanup request must succeed exactly once");
        return request;
    }

    static void deliver(Plugin plugin, boolean raw) {
        if (raw) plugin.sendRawDataToSubscriber(new byte[] {3, 7});
        else {
            plugin.buffer.append("frame>");
            plugin.sendDataToSubscriber();
        }
    }

    static void run(String scenario, boolean raw) throws Exception {
        Plugin plugin = new Plugin();
        CallbackContext stream = new CallbackContext();
        if (scenario.equals("empty")) {
            plugin.cordova.granted = false;
            int radios = BluetoothAdapter.accesses;
            int services = BluetoothSerialService.constructions;
            unsubscribe(plugin, raw);
            unsubscribe(plugin, raw);
            check(
                    plugin.cordova.permissionRequests == 0 && plugin.cordova.permissionChecks == 0,
                    "Cleanup accessed permissions");
            check(
                    BluetoothAdapter.accesses == radios
                            && BluetoothSerialService.constructions == services,
                    "Cleanup initialized radio services");
        } else if (scenario.equals("denied")) {
            plugin.cordova.granted = false;
            plugin.execute(raw ? "subscribeRaw" : "subscribe", new CordovaArgs(), stream);
            check(
                    plugin.cordova.permissionRequests == 1,
                    "Normal subscription must still request permission");
            unsubscribe(plugin, raw);
            check(plugin.cordova.permissionRequests == 1, "Cleanup requested permission");
        } else if (scenario.equals("guards")) {
            deliver(plugin, raw);
            plugin.sendRawDataToSubscriber(null);
            plugin.sendRawDataToSubscriber(new byte[0]);
            plugin.dataAvailableCallback = stream;
            plugin.delimiter = null;
            plugin.sendDataToSubscriber();
            check(stream.data.isEmpty(), "Delivered without a formatted delimiter");
        } else if (scenario.equals("delivery")) {
            subscribe(plugin, raw, stream);
            if (raw) {
                deliver(plugin, true);
                check(
                        Arrays.equals((byte[]) stream.data.get(0), new byte[] {3, 7}),
                        "Raw bytes changed");
            } else {
                plugin.buffer.append("a>b>partial");
                plugin.sendDataToSubscriber();
                check(stream.data.equals(Arrays.asList("a>", "b>")), "Formatted frames changed");
                check(plugin.buffer.toString().equals("partial"), "Incomplete frame was consumed");
            }
            unsubscribe(plugin, raw);
        } else if (scenario.equals("concurrentDelivery")) {
            runConcurrentDelivery(plugin, raw);
        } else if (scenario.equals("concurrentCleanup")) {
            runConcurrentCleanup(plugin, raw, stream);
        } else {
            runRepeatedCleanup(scenario, plugin, raw, stream);
        }
    }

    private static void runConcurrentDelivery(Plugin plugin, boolean raw) throws Exception {
        BlockingCallback blocked = new BlockingCallback();
        subscribe(plugin, raw, blocked);
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            Future<?> data = threads.submit(() -> deliver(plugin, raw));
            check(blocked.delivering.await(5, TimeUnit.SECONDS), "Delivery did not enter callback");
            CountDownLatch requested = new CountDownLatch(1);
            Future<?> cleanup =
                    threads.submit(
                            () -> {
                                requested.countDown();
                                try {
                                    unsubscribe(plugin, raw);
                                } catch (Exception error) {
                                    throw new RuntimeException(error);
                                }
                            });
            check(requested.await(5, TimeUnit.SECONDS), "Cleanup thread not started");
            try {
                cleanup.get(100, TimeUnit.MILLISECONDS);
                throw new AssertionError("Cleanup bypassed an in-flight delivery");
            } catch (TimeoutException expected) {
            }
            blocked.proceed.countDown();
            data.get(5, TimeUnit.SECONDS);
            cleanup.get(5, TimeUnit.SECONDS);
            deliver(plugin, raw);
            check(
                    blocked.releases == 1 && blocked.data.size() == 1,
                    "Late delivery or duplicate release");
        } finally {
            blocked.proceed.countDown();
            threads.shutdownNow();
        }
    }

    private static void runConcurrentCleanup(Plugin plugin, boolean raw, CallbackContext stream)
            throws Exception {
        subscribe(plugin, raw, stream);
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch start = new CountDownLatch(1);
            Callable<CallbackContext> cleanup =
                    () -> {
                        start.await();
                        return unsubscribe(plugin, raw);
                    };
            Future<?> first = threads.submit(cleanup), second = threads.submit(cleanup);
            start.countDown();
            first.get(5, TimeUnit.SECONDS);
            second.get(5, TimeUnit.SECONDS);
            check(stream.releases == 1, "Concurrent cleanup released callback more than once");
        } finally {
            threads.shutdownNow();
        }
    }

    private static void runRepeatedCleanup(
            String scenario, Plugin plugin, boolean raw, CallbackContext stream) throws Exception {
        subscribe(plugin, raw, stream);
        if (scenario.equals("disconnect")) {
            plugin.execute("disconnect", new CordovaArgs(), new CallbackContext());
            check(plugin.bluetoothSerialService.stops == 1, "Disconnect did not stop service");
        }
        unsubscribe(plugin, raw);
        unsubscribe(plugin, raw);
        check(stream.releases == 1, "Callback not released exactly once");
        if (scenario.equals("late") || scenario.equals("resubscribe")) {
            deliver(plugin, raw);
            check(stream.data.isEmpty(), "Data delivered to released callback");
        }
        if (scenario.equals("resubscribe")) {
            plugin.buffer.setLength(0);
            CallbackContext next = subscribe(plugin, raw, new CallbackContext());
            deliver(plugin, raw);
            check(next.data.size() == 1, "Resubscription failed");
            unsubscribe(plugin, raw);
            check(next.releases == 1, "Replacement callback not released");
        }
    }

    public static void main(String[] args) throws Exception {
        run(args[0], false);
        run(args[0], true);
        System.out.println("PASS " + args[0] + " formatted/raw");
    }
}
