const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const hook = require('../app/scripts/patch-android-background-mode');
const sourceRoot = path.resolve(__dirname, '../app/node_modules/cordova-plugin-background-mode');

describe('Android background-mode compatibility patch', function() {
    for (const [file, patch] of [
        ['src/android/BackgroundMode.java', hook.patchBackgroundMode],
        ['src/android/ForegroundService.java', hook.patchForegroundService],
        ['www/background-mode.js', hook.patchJavascript]
    ]) {
        it('patches ' + path.basename(file) + ' idempotently', function() {
            const original = fs.readFileSync(path.join(sourceRoot, file), 'utf8');
            const patched = patch(original);
            assert.notStrictEqual(patched, original);
            assert.strictEqual(patch(patched), patched);
        });
    }

    it('rejects incompatible upstream Java sources', function() {
        assert.throws(() => hook.patchForegroundService('unexpected plugin'), /patch target changed/);
    });

    it('resolves a valid notification icon when defaults or overrides name a missing resource', function() {
        this.timeout(15000);
        const source = hook.patchForegroundService(fs.readFileSync(path.join(sourceRoot, 'src/android/ForegroundService.java'), 'utf8'));
        const start = source.indexOf('    private int getIconResId (JSONObject settings)');
        const method = source.slice(start, source.indexOf('\n    }', start) + 6);
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-notification-icon-'));
        try {
            const java = `import java.util.*;
public class NotificationIconHarness {
    static class JSONObject {
        String icon;
        JSONObject(String value) { icon = value; }
        String optString(String key, String fallback) { return icon == null ? fallback : icon; }
    }
    static class android { static class R { static class drawable { static final int stat_notify_sync = 99; } } }
    static class ApplicationInfo { int icon; }
    static final String NOTIFICATION_ICON = "icon";
    final Map<String, Integer> resources = new HashMap<>();
    final ApplicationInfo application = new ApplicationInfo();
    ApplicationInfo getApplicationInfo() { return application; }
    int getIconResId(String name, String type) { return resources.getOrDefault(type + "/" + name, 0); }
    ${method}
    static void check(boolean value) { if (!value) throw new AssertionError("Invalid notification icon resolution"); }
    public static void main(String[] args) {
        NotificationIconHarness service = new NotificationIconHarness();
        service.application.icon = 42;
        check(service.getIconResId(new JSONObject(null)) == 42);
        check(service.getIconResId(new JSONObject("missing")) == 42);
        service.resources.put("mipmap/custom", 11);
        check(service.getIconResId(new JSONObject("custom")) == 11);
        service.resources.put("drawable/other", 22);
        check(service.getIconResId(new JSONObject("other")) == 22);
        service.application.icon = 0;
        check(service.getIconResId(new JSONObject("missing")) == android.R.drawable.stat_notify_sync);
    }
}`;
            const file = path.join(root, 'NotificationIconHarness.java');
            fs.writeFileSync(file, java);
            const compile = spawnSync('javac', ['-d', root, file], { encoding: 'utf8', timeout: 12000 });
            assert.strictEqual(compile.status, 0, compile.error || compile.stderr);
            const run = spawnSync('java', ['-cp', root, 'NotificationIconHarness'], { encoding: 'utf8', timeout: 12000 });
            assert.strictEqual(run.status, 0, run.error || run.stderr);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });

    it('ignores browser-only preparation', function() {
        hook({ opts: { platforms: ['browser'], projectRoot: '/does-not-exist' }, hook: 'after_prepare' });
    });

    it('fails Android preparation if the native plugin is missing', function() {
        assert.throws(() => hook({ opts: { platforms: ['android'], projectRoot: '/does-not-exist' }, hook: 'after_prepare' }),
            /not installed completely/);
    });

    it('patches a freshly generated platform and retains the service type on repeated prepares', function() {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-background-test-'));
        function write(file, value) {
            const dest = path.join(root, file);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, value);
        }
        try {
            for (const file of ['BackgroundMode.java', 'ForegroundService.java']) {
                const original = fs.readFileSync(path.join(sourceRoot, 'src/android', file));
                write('plugins/cordova-plugin-background-mode/src/android/' + file, original);
                write('platforms/android/app/src/main/java/de/appplant/cordova/plugin/background/' + file, original);
            }
            const js = fs.readFileSync(path.join(sourceRoot, 'www/background-mode.js'));
            for (const base of ['plugins', 'platforms/android/platform_www/plugins', 'platforms/android/app/src/main/assets/www/plugins']) {
                write(base + '/cordova-plugin-background-mode/www/background-mode.js', js);
            }
            const manifestFile = 'platforms/android/app/src/main/AndroidManifest.xml';
            write(manifestFile, '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application>' +
                '<service android:name="de.appplant.cordova.plugin.background.ForegroundService"/>' +
                '</application></manifest>');
            const context = { hook: 'after_prepare', opts: { projectRoot: root, platforms: ['android'] } };
            hook(context);
            const first = fs.readFileSync(path.join(root, manifestFile), 'utf8');
            assert.ok(first.includes('android:foregroundServiceType="connectedDevice"'));
            assert.ok(first.includes('android:stopWithTask="true"'));
            const helper = 'app/src/main/java/de/appplant/cordova/plugin/background/BackgroundWebViewController.java';
            const native = fs.readFileSync(path.join(root, 'platforms/android', helper), 'utf8');
            assert.ok(native.includes('scheduler.postDelayed(pending, 1000)'));
            assert.strictEqual(native, fs.readFileSync(path.join(root, 'plugins/cordova-plugin-background-mode/src/android/BackgroundWebViewController.java'), 'utf8'));
            // Simulate Cordova's config munger restoring the original declaration.
            write(manifestFile, first.replace('</application>',
                '<service android:name="de.appplant.cordova.plugin.background.ForegroundService"/></application>'));
            hook(context);
            assert.strictEqual(fs.readFileSync(path.join(root, manifestFile), 'utf8'), first);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
