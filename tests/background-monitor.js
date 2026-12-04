const assert = require('assert');
const load = require('./helpers/load-script');

const createMonitor = load('app/www/js/background-monitor.js');

function fixture() {
    const listeners = {};
    const calls = [];
    const failures = [];
    let visible = true;
    let supported = true;
    let granted = true;
    let pluginAvailable = true;
    let permissionCallback;
    let deferPermission = false;
    let deferNative = false;
    const fire = event => (listeners[event] || []).forEach(fn => fn());
    const plugin = {
        on(event, fn) { (listeners[event] || (listeners[event] = [])).push(fn); },
        setDefaults(value) { calls.push(['defaults', value]); },
        enable() { calls.push(['enable']); if (!deferNative) fire('enable'); },
        disable() { calls.push(['disable']); if (!deferNative) fire('disable'); }
    };
    const monitor = createMonitor({
        isSupported: () => supported,
        isVisible: () => visible,
        getPlugin: () => pluginAvailable ? plugin : null,
        checkPermission(success) { if (deferPermission) permissionCallback = success; else success(granted); },
        onFailure: error => failures.push(error)
    });
    return {
        monitor, plugin, calls, failures, fire,
        setVisible: value => { visible = value; },
        setSupported: value => { supported = value; },
        setGranted: value => { granted = value; },
        setPluginAvailable: value => { pluginAvailable = value; },
        deferPermission() { deferPermission = true; },
        grantPending() { permissionCallback(true); },
        deferNative() { deferNative = true; }
    };
}

describe('Android Bluetooth background monitoring', function() {
    it('requires both the saved preference and Bluetooth monitoring', function() {
        const f = fixture();
        f.monitor.setEnabled(true, { title: 'EVNotify', silent: true });
        assert.strictEqual(f.calls.length, 0);
        f.monitor.setMonitoring(true);
        assert.deepStrictEqual(f.calls.map(x => x[0]), ['defaults', 'enable']);
        assert.strictEqual(f.calls[0][1].title, 'EVNotify');
        assert.strictEqual(f.calls[0][1].silent, false);
        assert.strictEqual(f.calls[0][1].hidden, false);
        assert.strictEqual(f.calls[0][1].icon, 'ic_launcher');
        f.monitor.setMonitoring(false);
        assert.strictEqual(f.calls[f.calls.length - 1][0], 'disable');
    });

    it('does not enable the service when the preference is off', function() {
        const f = fixture();
        f.monitor.setMonitoring(true);
        assert.strictEqual(f.calls.length, 0);
    });

    it('disables monitoring when the preference is switched off', function() {
        const f = fixture();
        f.monitor.setMonitoring(true); f.monitor.setEnabled(true);
        f.monitor.setEnabled(false);
        assert.strictEqual(f.calls[f.calls.length - 1][0], 'disable');
    });

    it('defers startup while hidden and keeps an existing service across resume', function() {
        const f = fixture();
        f.setVisible(false);
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        assert.strictEqual(f.calls.length, 0);
        f.setVisible(true); f.monitor.refresh();
        f.setVisible(false); f.monitor.refresh();
        f.setVisible(true); f.monitor.refresh();
        assert.strictEqual(f.calls.filter(x => x[0] === 'enable').length, 1);
        assert.strictEqual(f.calls.filter(x => x[0] === 'disable').length, 0);
    });

    it('reports denied Bluetooth permission and can retry after permission is granted', function() {
        const f = fixture();
        f.setGranted(false);
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        assert.strictEqual(f.calls.length, 0);
        assert.strictEqual(f.failures.length, 1);
        f.setGranted(true); f.monitor.refresh();
        assert.strictEqual(f.calls[f.calls.length - 1][0], 'enable');
    });

    it('reports missing plugin installation instead of silently succeeding', function() {
        const f = fixture();
        f.setPluginAvailable(false);
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        assert.strictEqual(f.failures.length, 1);
        assert.ok(/restore Cordova plugins/.test(f.failures[0].message));
    });

    it('ignores a permission result after monitoring stops', function() {
        const f = fixture();
        f.deferPermission();
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        f.monitor.setMonitoring(false); f.grantPending();
        assert.strictEqual(f.calls.length, 0);
    });

    it('disables a native start that finishes after monitoring stops', function() {
        const f = fixture();
        f.deferNative();
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        f.monitor.setMonitoring(false); f.fire('enable');
        assert.strictEqual(f.calls[f.calls.length - 1][0], 'disable');
    });

    it('serializes stop/start when monitoring is toggled during a native disable', function() {
        const f = fixture();
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        f.deferNative();
        f.monitor.setMonitoring(false); f.monitor.setMonitoring(true);
        assert.strictEqual(f.calls.filter(x => x[0] === 'enable').length, 1);
        f.fire('disable');
        assert.strictEqual(f.calls.filter(x => x[0] === 'enable').length, 2);
    });

    it('reports native activation failure without repeatedly restarting', function() {
        const f = fixture();
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        f.fire('failure');
        assert.strictEqual(f.failures.length, 1);
        assert.strictEqual(f.calls.filter(x => x[0] === 'enable').length, 1);
        assert.strictEqual(f.calls[f.calls.length - 1][0], 'disable');
    });

    it('does nothing on unsupported platforms', function() {
        const f = fixture();
        f.setSupported(false);
        f.monitor.setEnabled(true); f.monitor.setMonitoring(true);
        assert.strictEqual(f.calls.length, 0);
        assert.strictEqual(f.failures.length, 0);
    });
});
