import java.io.IOException;
import java.util.UUID;

public class BluetoothConnectHarness {
    public static void main(String[] args) {
        boolean denied = args[0].equals("denied");
        BluetoothSocket primary = new BluetoothSocket(denied ? new SecurityException("BLUETOOTH") : new IOException("connect"));
        BluetoothDevice device = new BluetoothDevice(primary);
        BluetoothSerialService service = new BluetoothSerialService();
        CallbackContext callback = service.mHandler.serial.connectCallback;
        service.mState = BluetoothSerialService.STATE_CONNECTING;
        service.mConnectThread = service.new ConnectThread(device, true);
        service.mConnectThread.run();

        check(service.mConnectThread == null, "The connection worker was left pending");
        if (denied) {
            check(primary.closed, "The denied socket was left open");
            check(device.fallbackAttempts == 0, "The plugin retried a permission denial");
            check(service.mState == BluetoothSerialService.STATE_NONE, "The service is still connecting");
            check("Unable to connect to device".equals(callback.error), "Cordova did not receive the connection failure");
            check(service.mHandler.serial.connectCallback == null, "The failed callback was retained");
        } else {
            check(device.fallbackAttempts == 1, "The plugin did not retry the I/O error");
            check(service.connectedSocket == device.fallback, "The fallback socket did not connect");
            check(callback.error == null, "A recovered I/O error reached the app");
        }
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    static class BluetoothSerialService {
        private static final String TAG = "BluetoothSerialService";
        private static final boolean D = false;
        private static final UUID UUID_SPP = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
        private static final int STATE_NONE = 0;
        private static final int STATE_CONNECTING = 2;
        private static final int STATE_CONNECTED = 3;
        private final BluetoothAdapter mAdapter = new BluetoothAdapter();
        private final Handler mHandler = new Handler();
        private ConnectThread mConnectThread;
        private ConnectedThread mConnectedThread;
        private BluetoothSocket connectedSocket;
        private int mState;

        void setState(int state) { mState = state; }
        void connected(BluetoothSocket socket, BluetoothDevice device, String socketType) {
            connectedSocket = socket;
            setState(STATE_CONNECTED);
        }

        static class ConnectedThread {
            void cancel() {}
        }

        /* ACTUAL_SERVICE_MEMBERS */
    }

    static class BluetoothAdapter {
        void cancelDiscovery() {}
    }

    public static class BluetoothDevice {
        private final BluetoothSocket primary;
        private final BluetoothSocket fallback = new BluetoothSocket(null);
        private int fallbackAttempts;

        BluetoothDevice(BluetoothSocket primary) { this.primary = primary; }
        BluetoothSocket createRfcommSocketToServiceRecord(UUID uuid) throws IOException { return primary; }
        BluetoothSocket createInsecureRfcommSocketToServiceRecord(UUID uuid) throws IOException { return primary; }
        public BluetoothSocket createRfcommSocket(int channel) {
            fallbackAttempts++;
            return fallback;
        }
    }

    static class BluetoothSocket {
        private final Exception failure;
        private boolean closed;

        BluetoothSocket(Exception failure) { this.failure = failure; }
        void connect() throws IOException {
            if (failure instanceof IOException) throw (IOException) failure;
            if (failure != null) throw (SecurityException) failure;
        }
        void close() throws IOException { closed = true; }
    }

    static class BluetoothSerial {
        static final int MESSAGE_TOAST = 5;
        static final String TOAST = "toast";
        private CallbackContext connectCallback = new CallbackContext();

        /* ACTUAL_FAILURE_CALLBACK */
    }

    static class CallbackContext {
        String error;
        void error(String message) { error = message; }
    }

    static class Handler {
        private final BluetoothSerial serial = new BluetoothSerial();

        Message obtainMessage(int type) { return new Message(type); }
        void sendMessage(Message message) {
            check(message.type == BluetoothSerial.MESSAGE_TOAST, "Unexpected service message");
            serial.notifyConnectionLost(message.data.value);
        }
    }

    static class Message {
        final int type;
        Bundle data;

        Message(int type) { this.type = type; }
        void setData(Bundle bundle) { data = bundle; }
    }

    static class Bundle {
        String value;
        void putString(String key, String message) { value = message; }
    }

    static class Log {
        static void d(String tag, String message) {}
        static void i(String tag, String message) {}
        static void e(String tag, String message) {}
        static void e(String tag, String message, Throwable error) {}
        static void w(String tag, String message, Throwable error) {}
    }
}
