const assert = require('assert');
const load = require('./helpers/load-script');
const createNotifications = load('app/www/js/soc-notifications.js');

function fixture(settings, android = true) {
    const calls = { cancel: 0, permissions: [], scheduled: [], updated: [], background: [] };
    const saved = new Map([[42, { text: 'Old SOC notification' }], [99, { text: 'Unrelated notification' }]]);
    const native = {
        clearPersistentNotifications(callback) { calls.cancel++; saved.delete(42); if (callback) callback(); },
        requestNotificationPermission(callback) { calls.permissions.push(callback); },
        schedulePersistentNotification(notification) { calls.scheduled.push(notification); saved.set(notification.id, notification); },
        updatePersistentNotification(notification) { calls.updated.push(notification); },
        configureBackgroundMode(notification) { calls.background.push(notification); }
    };
    const notifications = createNotifications({ native, getSettings: () => settings, isAndroid: () => android });
    return { notifications, calls, native, saved };
}

describe('SOC notification ownership and silence', function() {
    it('removes the saved legacy notification and uses only the service when both settings are enabled', function() {
        const f = fixture({ backgroundMode: true, persistentNotification: true });
        f.notifications.refresh();
        f.notifications.update(71);
        assert.strictEqual(f.saved.has(42), false);
        assert.strictEqual(f.saved.has(99), true);
        assert.strictEqual(f.calls.permissions.length, 0);
        assert.strictEqual(f.calls.scheduled.length, 0);
        assert.strictEqual(f.calls.updated.length, 0);
        assert.strictEqual(f.calls.background.length, 1);
        assert.strictEqual(f.calls.background[0].text, 'SOC: 71%');
    });

    it('keeps the legacy-only notification visible, silent and on the same ID during SOC updates', function() {
        const f = fixture({ persistentNotification: true });
        f.notifications.refresh();
        f.notifications.update(55);
        f.calls.permissions[0](true);
        const notification = f.calls.scheduled[0];
        assert.strictEqual(notification.id, 42);
        assert.strictEqual(notification.text, 'SOC: 55%');
        assert.strictEqual(notification.sound, null);
        assert.strictEqual(notification.androidChannelImportance, 2);
        assert.strictEqual(notification.androidChannelEnableVibration, false);
        assert.strictEqual(notification.androidOnlyAlertOnce, true);
        assert.strictEqual(notification.androidOngoing, true);
        assert.strictEqual(notification.androidAutoCancel, false);
        assert.strictEqual(notification.silent, undefined, 'silent would hide the notification entirely');
        f.notifications.update(56);
        assert.strictEqual(f.calls.scheduled.length, 1);
        assert.strictEqual(f.calls.updated[0].id, 42);
        assert.strictEqual(f.calls.updated[0].text, 'SOC: 56%');
        assert.strictEqual(f.calls.background.length, 0);
    });

    it('switches notification ownership immediately without changing the saved hidden preference', function() {
        const settings = { persistentNotification: true, backgroundMode: false };
        const f = fixture(settings);
        f.notifications.refresh(); f.calls.permissions[0](true);
        settings.backgroundMode = true;
        f.notifications.refresh(); f.notifications.update(80);
        assert.strictEqual(f.saved.has(42), false);
        assert.strictEqual(f.calls.updated.length, 0);
        settings.backgroundMode = false;
        f.notifications.refresh(); f.calls.permissions[1](true);
        assert.strictEqual(f.calls.scheduled.length, 2);
        assert.strictEqual(f.calls.scheduled[1].text, 'SOC: 80%');
        assert.strictEqual(settings.persistentNotification, true);
    });

    it('ignores a permission result after background mode is selected', function() {
        const settings = { persistentNotification: true };
        const f = fixture(settings);
        f.notifications.refresh();
        settings.backgroundMode = true;
        f.notifications.refresh();
        f.calls.permissions[0](true);
        assert.strictEqual(f.calls.scheduled.length, 0);
    });

    it('does not recreate notifications after exit, even with late permission and SOC callbacks', function() {
        const settings = { persistentNotification: true };
        const f = fixture(settings);
        f.notifications.refresh();
        f.notifications.stop();
        f.calls.permissions[0](true);
        settings.backgroundMode = true;
        f.notifications.update(90);
        assert.strictEqual(f.saved.has(42), false);
        assert.strictEqual(f.calls.scheduled.length, 0);
        assert.strictEqual(f.calls.background.length, 0);
    });

    it('ignores an old cancellation callback after a new preference change', function() {
        const f = fixture({ persistentNotification: true });
        const pending = [];
        f.native.clearPersistentNotifications = callback => pending.push(callback);
        f.notifications.refresh(); f.notifications.refresh();
        pending[0]();
        assert.strictEqual(f.calls.permissions.length, 0);
        pending[1](); f.calls.permissions[0](true);
        assert.strictEqual(f.calls.scheduled.length, 1);
    });

    it('does not schedule without permission or when both preferences are off', function() {
        const settings = { persistentNotification: true };
        const f = fixture(settings);
        f.notifications.refresh(); f.calls.permissions[0](false);
        settings.persistentNotification = false;
        f.notifications.refresh(); f.notifications.update(10);
        assert.strictEqual(f.calls.scheduled.length, 0);
        assert.strictEqual(f.calls.updated.length, 0);
        assert.strictEqual(f.calls.background.length, 0);
    });

    it('preserves the legacy notification on iOS with a saved Android background preference', function() {
        const f = fixture({ backgroundMode: true, persistentNotification: true }, false);
        f.notifications.refresh(); f.calls.permissions[0](true);
        f.notifications.update(30);
        assert.strictEqual(f.calls.scheduled.length, 1);
        assert.strictEqual(f.calls.updated.length, 1);
        assert.strictEqual(f.calls.background.length, 0);
    });

    it('cancels only legacy ID 42 through the real native adapter, preserving unrelated notifications', function() {
        const ids = new Set([42, 99]);
        const local = {
            cancel(id, callback) { ids.delete(id); callback(); },
            clearAll() { throw new Error('Must not clear unrelated notifications'); }
        };
        const native = load('app/www/components/modules/native.vue', {
            window: { cordova: { plugins: { notification: { local } } } },
            createBackgroundMonitor: () => ({})
        });
        let completed = false;
        native.clearPersistentNotifications(() => { completed = true; });
        assert.strictEqual(completed, true);
        assert.deepStrictEqual(Array.from(ids), [99]);
    });
});
