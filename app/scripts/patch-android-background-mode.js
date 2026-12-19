#!/usr/bin/env node

// Keep the pinned plugin compatible with Android's connected-device FGS rules.
// Patch installed/generated files only; npm's original sources remain test fixtures.
const fs = require('fs');
const path = require('path');
const pollingMembers = fs.readFileSync(path.join(__dirname, 'native/background-webview-members.java.inc'), 'utf8').trimEnd();

function replace(source, original, replacement) {
    if (source.includes(replacement)) return source;
    if (!source.includes(original)) throw new Error('Background-mode patch target changed: ' + original.slice(0, 100));
    return source.replace(original, replacement);
}

function method(source, signature, body) {
    const start = source.indexOf('    ' + signature);
    if (start < 0) throw new Error('Background-mode method not found: ' + signature);
    const end = source.indexOf('\n    }', start);
    if (end < 0) throw new Error('Background-mode method end not found: ' + signature);
    return source.slice(0, start) + '    ' + signature + '\n    {\n' + body + '\n    }' + source.slice(end + 6);
}

function patchBackgroundMode(source) {
    source = replace(source, 'import android.app.Activity;', `import android.app.Activity;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;`);
    for (const field of ['inBackground', 'isDisabled', 'isBind']) {
        source = replace(source, 'private boolean ' + field + ' =', 'private volatile boolean ' + field + ' =');
    }
    source = replace(source, '    private static JSONObject defaultSettings = new JSONObject();',
        '    private static JSONObject defaultSettings = new JSONObject();\n\n' + pollingMembers);
    source = replace(source, '                enableMode();', `                try {
                    enableMode();
                } catch (RuntimeException error) {
                    callback.error(error.getMessage());
                    return true;
                }`);
    source = method(source, 'public void onPause(boolean multitasking)', `        inBackground = true;
        onPollingThread(() -> pollingController().backgrounded());
        clearKeyguardFlags(cordova.getActivity());`);
    source = method(source, 'public void onStop ()', `        inBackground = true;
        onPollingThread(() -> pollingController().backgrounded());
        clearKeyguardFlags(cordova.getActivity());`);
    source = method(source, 'public void onResume (boolean multitasking)', `        inBackground = false;
        onPollingThread(() -> pollingController().foregrounded());`);
    source = method(source, 'public void onDestroy()', `        pollingDestroyed = true;
        isDisabled = true;
        disablePollingWebView(true);
        stopService();`);
    source = method(source, 'private void enableMode()', `        if (inBackground) {
            throw new IllegalStateException("Open EVNotify before starting Bluetooth background monitoring.");
        }
        isDisabled = false;
        try {
            startService();
            if (service != null) enablePollingWebView();
        } catch (RuntimeException error) {
            isDisabled = true;
            disablePollingWebView(false);
            throw error;
        }`);
    source = method(source, 'private void disableMode()', `        isDisabled = true;
        disablePollingWebView(false);
        stopService();`);
    source = method(source, 'private void startService()', `        Activity context = cordova.getActivity();
        if (isDisabled || isBind) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            throw new SecurityException("Bluetooth permission is required for background monitoring.");
        }
        Intent intent = new Intent(context, ForegroundService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
            isBind = context.bindService(intent, connection, BIND_AUTO_CREATE);
            if (!isBind) throw new IllegalStateException("Could not bind Bluetooth foreground service.");
        } catch (RuntimeException error) {
            context.stopService(intent);
            isBind = false;
            throw error;
        }`);
    source = method(source, 'private void stopService()', `        Activity context = cordova.getActivity();
        Intent intent = new Intent(context, ForegroundService.class);
        boolean wasBound = isBind;
        isBind = false;
        service = null;
        try {
            if (wasBound) {
                fireEvent(Event.DEACTIVATE, null);
                context.unbindService(connection);
            }
        } finally {
            context.stopService(intent);
        }`);
    source = method(source, 'private void updateNotification(JSONObject settings)', `        ForegroundService current = service;
        if (!isDisabled && isBind && current != null) {
            current.updateNotification(settings);
        }`);
    const bound = '            BackgroundMode.this.service = binder.getService();';
    source = source.replace(bound + '\n            fireEvent(Event.ACTIVATE, null);', bound);
    source = replace(source, bound, bound + '\n            enablePollingWebView();\n            fireEvent(Event.ACTIVATE, null);');
    source = replace(source, bound, `            if (isDisabled || pollingDestroyed || !isBind) {
                binder.getService().stopSelf();
                return;
            }
` + bound);
    source = replace(source, '            fireEvent(Event.FAILURE, "\'service disconnected\'");', `            isBind = false;
            BackgroundMode.this.service = null;
            disablePollingWebView(false);
            fireEvent(Event.FAILURE, "'service disconnected'");`);
    return source;
}

function patchForegroundService(source) {
    source = replace(source, 'import android.content.Context;', `import android.content.Context;
import android.content.pm.ServiceInfo;`);
    source = replace(source, 'return START_STICKY;', 'return START_NOT_STICKY;');
    source = replace(source, 'public static final int NOTIFICATION_ID = -574543954;',
        'public static final int NOTIFICATION_ID = -574543954;\n\n    private boolean notificationActive;');
    source = replace(source, 'PendingIntent.FLAG_UPDATE_CURRENT);',
        'PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);');
    source = method(source, 'private void keepAwake()', `        synchronized (this) {
            JSONObject settings = BackgroundMode.getSettings();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, makeNotification(settings), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            } else {
                startForeground(NOTIFICATION_ID, makeNotification(settings));
            }
            PowerManager pm = (PowerManager)getSystemService(POWER_SERVICE);
            wakeLock = pm.newWakeLock(PARTIAL_WAKE_LOCK, "backgroundmode:wakelock");
            wakeLock.acquire();
            notificationActive = true;
        }`);
    source = method(source, 'private void sleepWell()', `        synchronized (this) {
            if (!notificationActive && wakeLock == null) return;
            notificationActive = false;
            stopForeground(true);
            getNotificationManager().cancel(NOTIFICATION_ID);
            if (wakeLock != null) {
                if (wakeLock.isHeld()) wakeLock.release();
                wakeLock = null;
            }
        }`);
    source = method(source, 'public void onDestroy()', `        try {
            sleepWell();
        } finally {
            super.onDestroy();
        }`);
    source = method(source, 'protected void updateNotification (JSONObject settings)', `        synchronized (this) {
            if (!notificationActive) return;
            Notification notification = makeNotification(settings);
            getNotificationManager().notify(NOTIFICATION_ID, notification);
        }`);
    source = replace(source, 'String CHANNEL_ID = "cordova-plugin-background-mode-id";',
        'String CHANNEL_ID = "evnotify-bluetooth-monitoring-v1";');
    source = replace(source, 'CharSequence name = "cordova-plugin-background-mode";',
        'CharSequence name = "EVNotify Bluetooth monitoring";');
    source = replace(source, 'String description = "cordova-plugin-background-moden notification";',
        'String description = "Silent Bluetooth monitoring and battery state of charge";');
    source = replace(source, 'mChannel.setDescription(description);', `mChannel.setDescription(description);
            mChannel.setSound(null, null);
            mChannel.enableVibration(false);`);
    source = replace(source, '.setOngoing(true)', `.setOngoing(true)
            .setOnlyAlertOnce(true)
            .setDefaults(0)
            .setSound(null)
            .setVibrate(new long[0])
            .setPriority(Notification.PRIORITY_LOW)`);
    source = method(source, 'private int getIconResId (JSONObject settings)', `        String icon = settings.optString("icon", NOTIFICATION_ICON);
        int resId = getIconResId(icon, "mipmap");
        if (resId == 0) resId = getIconResId(icon, "drawable");
        if (resId == 0) resId = getApplicationInfo().icon;
        if (resId == 0) resId = android.R.drawable.stat_notify_sync;
        return resId;`);
    return source;
}

function patchJavascript(source) {
    for (const action of ['enable', 'disable']) {
        source = replace(source, `    cordova.exec(fn, null, 'BackgroundMode', '${action}', []);`,
            `    cordova.exec(fn, function(error) { exports.fireEvent('failure', error); }, 'BackgroundMode', '${action}', []);`);
    }
    return source;
}

function update(file, transform) {
    if (!fs.existsSync(file)) return false;
    const original = fs.readFileSync(file, 'utf8');
    const patched = transform(original);
    if (patched !== original) fs.writeFileSync(file, patched);
    return true;
}

function hook(context) {
    if (!context.opts.platforms || !context.opts.platforms.includes('android')) return;
    const root = context.opts.projectRoot;
    const installed = path.join(root, 'plugins/cordova-plugin-background-mode');
    const generated = path.join(root, 'platforms/android');
    const java = 'src/android/';
    const javaGenerated = 'app/src/main/java/de/appplant/cordova/plugin/background/';
    let installedCount = 0;
    let generatedCount = 0;
    for (const [file, transform] of [['BackgroundMode.java', patchBackgroundMode], ['ForegroundService.java', patchForegroundService]]) {
        if (update(path.join(installed, java, file), transform)) installedCount++;
        if (update(path.join(generated, javaGenerated, file), transform)) generatedCount++;
    }
    let javascriptCount = 0;
    for (const base of [installed, path.join(generated, 'platform_www/plugins/cordova-plugin-background-mode'),
        path.join(generated, 'app/src/main/assets/www/plugins/cordova-plugin-background-mode')]) {
        if (update(path.join(base, 'www/background-mode.js'), patchJavascript)) javascriptCount++;
    }
    if (context.hook !== 'after_prepare') return;
    if (installedCount !== 2 || generatedCount !== 2 || javascriptCount !== 3) {
        throw new Error('Background-mode is not installed completely for Android. Restore cordova-plugin-background-mode@0.7.3 and prepare again.');
    }
    const controller = fs.readFileSync(path.join(__dirname, 'native/BackgroundWebViewController.java'), 'utf8');
    for (const file of [path.join(installed, java, 'BackgroundWebViewController.java'),
        path.join(generated, javaGenerated, 'BackgroundWebViewController.java')]) {
        if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== controller) fs.writeFileSync(file, controller);
    }
    const xml = require('cordova-common').xmlHelpers;
    const manifestFile = path.join(generated, 'app/src/main/AndroidManifest.xml');
    const manifest = xml.parseElementtreeSync(manifestFile);
    const services = manifest.findall('application/service').filter(entry =>
        entry.attrib['android:name'] === 'de.appplant.cordova.plugin.background.ForegroundService');
    if (!services.length) throw new Error('Background-mode service is missing from AndroidManifest.xml. Restore the Android plugin.');
    // Cordova can reinsert the plugin's untyped declaration on the next prepare.
    // Keep a single service, preserving attributes contributed by other config.
    const service = services[0];
    for (const duplicate of services.slice(1)) {
        Object.entries(duplicate.attrib).forEach(([name, value]) => service.set(name, value));
        manifest.find('application').remove(duplicate);
    }
    service.set('android:foregroundServiceType', 'connectedDevice');
    service.set('android:stopWithTask', 'true');
    fs.writeFileSync(manifestFile, manifest.write({ indent: 4 }) + '\n');
}

module.exports = hook;
module.exports.patchBackgroundMode = patchBackgroundMode;
module.exports.patchForegroundService = patchForegroundService;
module.exports.patchJavascript = patchJavascript;
