import java.util.*;

// Execute the actual patched notification/lifecycle methods against platform stubs.
public class ForegroundNotificationHarness extends StubService {
    /* PLUGIN_FIELDS */
    /* PLUGIN_METHODS */

    interface IBinder {}
    class ForegroundBinder implements IBinder {}
    static final int PARTIAL_WAKE_LOCK = 1;
    static final String POWER_SERVICE = "power";
    final NotificationManager manager = new NotificationManager();
    final PowerManager power = new PowerManager();
    boolean foreground;

    Object getSystemService(String key) { return power; }
    Context getApplicationContext() { return new Context(); }
    NotificationManager getNotificationManager() { return manager; }

    void startForeground(int id, Notification notification) {
        foreground = true;
        manager.visible.put(id, notification);
    }

    void startForeground(int id, Notification notification, int type) { startForeground(id, notification); }

    void stopForeground(boolean remove) {
        foreground = false;
        if (remove) manager.visible.remove(NOTIFICATION_ID);
    }

    int getIconResId(JSONObject settings) { return 1; }
    void setColor(Notification.Builder builder, JSONObject settings) {}

    static class Build {
        static class VERSION { static int SDK_INT = 36; }
        static class VERSION_CODES { static final int Q = 29; }
    }
    static class ServiceInfo { static final int FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE = 16; }
    static class Context {
        String getPackageName() { return "com.evnotify.app"; }
        PackageManager getPackageManager() { return new PackageManager(); }
    }
    static class PackageManager { Intent getLaunchIntentForPackage(String name) { return new Intent(); } }
    static class Intent {
        static final int FLAG_ACTIVITY_CLEAR_TOP = 1, FLAG_ACTIVITY_SINGLE_TOP = 2;
        void addFlags(int flags) {}
    }
    static class PendingIntent {
        static final int FLAG_UPDATE_CURRENT = 1, FLAG_IMMUTABLE = 2;
        static PendingIntent getActivity(Context context, int id, Intent intent, int flags) { return new PendingIntent(); }
    }
    static class JSONObject {
        String text = "SOC: 10%";
        String optString(String key, String fallback) {
            return key.equals("text") ? text : fallback;
        }
        boolean optBoolean(String key, boolean fallback) {
            return key.equals("hidden") ? false : fallback;
        }
        boolean optBoolean(String key) { return optBoolean(key, false); }
    }
    static class BackgroundMode { static JSONObject getSettings() { return new JSONObject(); } }
    static class PowerManager {
        final WakeLock lock = new WakeLock();
        WakeLock newWakeLock(int kind, String tag) { return lock; }
        static class WakeLock {
            boolean held;
            int releases;
            void acquire() { held = true; }
            boolean isHeld() { return held; }

            void release() {
                check(held, "Released an unheld wake lock");
                held = false;
                releases++;
            }
        }
    }
    static class NotificationChannel {
        final String id;
        final int importance;
        Object sound = "platform-default";
        boolean vibration = true;

        NotificationChannel(String id, CharSequence name, int importance) {
            this.id = id;
            this.importance = importance;
        }

        void setDescription(String description) {}
        void setSound(Object sound, Object attributes) { this.sound = sound; }
        void enableVibration(boolean enabled) { vibration = enabled; }
    }
    static class NotificationManager {
        static final int IMPORTANCE_LOW = 2;
        final Map<Integer, Notification> visible = new HashMap<>();
        final Map<String, NotificationChannel> channels = new HashMap<>();
        int updates;
        void createNotificationChannel(NotificationChannel channel) { channels.putIfAbsent(channel.id, channel); }

        void notify(int id, Notification notification) {
            updates++;
            visible.put(id, notification);
        }

        void cancel(int id) { visible.remove(id); }
    }
    static class Notification {
        static final int PRIORITY_MIN = -2, PRIORITY_LOW = -1;
        String text, channel;
        boolean ongoing, onlyAlertOnce;
        Object sound = "platform-default";
        long[] vibration = { 100 };
        int defaults = -1, priority;
        static class BigTextStyle { BigTextStyle bigText(String text) { return this; } }
        static class Builder {
            final Notification n = new Notification();
            Builder(Context context) {}
            Builder setContentTitle(String title) { return this; }

            Builder setContentText(String text) {
                n.text = text;
                return this;
            }

            Builder setOngoing(boolean value) {
                n.ongoing = value;
                return this;
            }

            Builder setOnlyAlertOnce(boolean value) {
                n.onlyAlertOnce = value;
                return this;
            }

            Builder setDefaults(int value) {
                n.defaults = value;
                return this;
            }

            Builder setSound(Object value) {
                n.sound = value;
                return this;
            }

            Builder setVibrate(long[] value) {
                n.vibration = value;
                return this;
            }

            Builder setPriority(int value) {
                n.priority = value;
                return this;
            }

            Builder setSmallIcon(int icon) { return this; }

            Builder setChannelId(String id) {
                n.channel = id;
                return this;
            }

            Builder setStyle(BigTextStyle style) { return this; }
            Builder setContentIntent(PendingIntent intent) { return this; }
            Notification build() { return n; }
        }
    }

    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    static void checkSilent(Notification notification) {
        check(
                notification != null && notification.ongoing,
                "Foreground notification must remain visible");
        check(notification.onlyAlertOnce, "Updates must not alert repeatedly");
        check(
                notification.sound == null && notification.defaults == 0,
                "Notification can play a sound");
        check(notification.vibration.length == 0, "Notification can vibrate");
        check(
                notification.priority == Notification.PRIORITY_LOW,
                "Expected low importance before Android 8");
    }

    public static void main(String[] args) {
        Build.VERSION.SDK_INT = Integer.parseInt(args[0]);
        ForegroundNotificationHarness service = new ForegroundNotificationHarness();
        service.manager.channels.put("cordova-plugin-background-mode-id",
            new NotificationChannel("cordova-plugin-background-mode-id", "old audible channel", 4));
        JSONObject settings = new JSONObject();
        service.updateNotification(settings);
        check(service.manager.visible.isEmpty(), "An update started a stopped notification");
        service.keepAwake();
        check(service.foreground && service.power.lock.held, "Service did not start");
        Notification initial = service.manager.visible.get(NOTIFICATION_ID);
        checkSilent(initial);
        if (Build.VERSION.SDK_INT >= 26) {
            check(
                    initial.channel.equals("evnotify-bluetooth-monitoring-v1"),
                    "Reused the old channel");
            NotificationChannel channel = service.manager.channels.get(initial.channel);
            check(
                    channel.importance == 2 && channel.sound == null && !channel.vibration,
                    "Channel is not silent");
            check(service.manager.channels.get("cordova-plugin-background-mode-id").sound != null,
                "Modified existing channel preferences");
        }
        settings.text = "SOC: 70%";
        service.updateNotification(settings);
        check(service.manager.visible.size() == 1, "Duplicated service notification");
        checkSilent(service.manager.visible.get(NOTIFICATION_ID));
        check(
                service.manager.visible.get(NOTIFICATION_ID).text.equals("SOC: 70%"),
                "SOC did not update");
        int updates = service.manager.updates;
        service.onDestroy();
        service.sleepWell();
        service.updateNotification(settings);
        check(
                !service.foreground && service.manager.visible.isEmpty(),
                "Notification returned after shutdown");
        check(
                !service.power.lock.held && service.power.lock.releases == 1,
                "Shutdown did not release once");
        check(service.manager.updates == updates, "Late callback posted after shutdown");
        ForegroundNotificationHarness reopened = new ForegroundNotificationHarness();
        reopened.keepAwake();
        check(
                reopened.manager.visible.size() == 1,
                "Reopening did not create exactly one notification");
        reopened.onDestroy();
        System.out.println("PASS API " + Build.VERSION.SDK_INT);
    }
}
