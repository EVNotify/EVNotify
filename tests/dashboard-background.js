const assert = require('assert');
const fs = require('fs');
const path = require('path');
const load = require('./helpers/load-script');

function fixture(settings = {}) {
    const listeners = {};
    const monitoring = [];
    const permissions = [];
    const requests = [];
    const intervals = new Map();
    let timerId = 0;
    const source = fs.readFileSync(path.resolve(__dirname, '../app/www/components/pages/dashboard-page.vue'), 'utf8');
    const globals = {};
    for (const match of source.matchAll(/import (\w+) from/g)) globals[match[1]] = {};
    const native = {
        setBluetoothMonitoringActive: value => monitoring.push(value),
        requestBluetoothPermissions: (success, error) => permissions.push({ success, error }),
        isCordova: () => false,
        setKeepAwake() {}, setAutoStart() {}
    };
    Object.assign(globals, {
        native,
        http: { sendRequest: (method, endpoint, payload, authenticated, callback) => {
            requests.push({ method, endpoint, payload, callback });
        } },
        storage: { getValue: (key, fallback) => key in settings ? settings[key] : fallback },
        eventBus: {
            $off: name => { delete listeners[name]; },
            $on: (name, fn) => { listeners[name] = fn; },
            $emit: (name, value) => { if (listeners[name]) listeners[name](value); }
        },
        bluetoothSerial: {
            unsubscribe() {},
            disconnect: success => success(),
            isConnected: (_, disconnected) => disconnected()
        },
        Vue: { set: (obj, key, value) => { obj[key] = value; } },
        setInterval: fn => { intervals.set(++timerId, fn); return timerId; },
        clearInterval: id => intervals.delete(id)
    });
    const definition = load('app/www/components/pages/dashboard-page.vue', globals);
    const dashboard = Object.assign(definition.data(), definition.methods, {
        car: 'IONIQ_BEV', device: 'paired-adapter',
        $refs: { snackbar: { setMessage() {} } },
        pullData() {}, $emit() {}
    });
    return { dashboard, monitoring, permissions, intervals, listeners, requests };
}

describe('Dashboard background-monitoring lifetime', function() {
    it('does not start polling or the service after a late permission result on a destroyed dashboard', function() {
        const f = fixture();
        f.dashboard.startWatch();
        assert.strictEqual(f.permissions.length, 1);
        f.dashboard.clear();
        f.permissions[0].success();
        assert.strictEqual(f.intervals.size, 0);
        assert.ok(!f.monitoring.includes(true));
    });

    it('starts monitoring after permission and stops it on cleanup', function() {
        const f = fixture();
        f.dashboard.startWatch(); f.permissions[0].success();
        assert.ok(f.monitoring.includes(true));
        f.dashboard.clear();
        assert.strictEqual(f.monitoring[f.monitoring.length - 1], false);
        assert.strictEqual(f.intervals.size, 0);
    });

    it('keeps remote-only dashboards out of Bluetooth permissions and foreground services', function() {
        const f = fixture();
        f.dashboard.device = '';
        f.dashboard.startWatch();
        assert.strictEqual(f.permissions.length, 0);
        assert.ok(!f.monitoring.includes(true));
    });

    it('does not request Bluetooth permission in forced download mode and requests it when switching to upload', function() {
        const f = fixture({ lstSyncMode: 'download' });
        f.dashboard.debugSettings.forceSyncModes = true;
        f.dashboard.startWatch();
        assert.strictEqual(f.permissions.length, 0);
        assert.ok(!f.monitoring.includes(true));
        f.listeners.forcedSyncMode('upload');
        assert.strictEqual(f.permissions.length, 1);
        f.permissions[0].success();
        assert.strictEqual(f.monitoring[f.monitoring.length - 1], true);
        f.listeners.forcedSyncMode('download');
        assert.strictEqual(f.monitoring[f.monitoring.length - 1], false);
    });
});

describe('Dashboard charging threshold', function() {
    it('sends one notification when crossing the threshold and retries a failed request', function() {
        const { dashboard, requests } = fixture({ akey: 'account', token: 'token' });
        const uploads = [];
        dashboard.pushData = callback => uploads.push(callback);
        dashboard.socThreshold = 80;
        dashboard.obd2Data.CHARGING = true;

        dashboard.updateChargingThreshold(75, 'DISPLAY');
        assert.strictEqual(dashboard.chargingStartSOC, 75);
        assert.strictEqual(uploads.length, 0);

        dashboard.updateChargingThreshold(80, 'DISPLAY');
        dashboard.updateChargingThreshold(81, 'DISPLAY');
        assert.strictEqual(uploads.length, 1);
        assert.strictEqual(requests.length, 0);
        uploads[0](new Error('upload failed'));

        dashboard.updateChargingThreshold(82, 'DISPLAY');
        assert.strictEqual(uploads.length, 2);
        uploads[1](null);
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].method, 'POST');
        assert.strictEqual(requests[0].endpoint, 'notification');
        assert.strictEqual(requests[0].payload.debug.chargingStartSOC, 75);
        assert.strictEqual(requests[0].payload.debug.threshold, 80);
        requests[0].callback(new Error('notification failed'));

        dashboard.updateChargingThreshold(83, 'DISPLAY');
        assert.strictEqual(uploads.length, 3);
        uploads[2](null);
        assert.strictEqual(requests.length, 2);
        requests[1].callback(null);
        dashboard.updateChargingThreshold(84, 'DISPLAY');
        assert.strictEqual(uploads.length, 3);
    });
});
