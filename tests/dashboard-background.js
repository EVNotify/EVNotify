const assert = require('assert');
const fs = require('fs');
const path = require('path');
const load = require('./helpers/load-script');

function fixture(settings = {}, options = {}) {
    const listeners = {};
    const monitoring = [];
    const permissions = [];
    const intervals = new Map();
    const requests = [];
    const events = [];
    let time = 1700000000000;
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
        Date: class extends Date {
            constructor(...args) { super(...(args.length ? args : [time])); }
            static now() { return time; }
        },
        translation: { translatePage: () => ({}) },
        storage: { getValue: (key, fallback) => key in settings ? settings[key] : fallback },
        http: {
            sendRequest: (method, endpoint, body, loading, callback) => requests.push({ method, endpoint, body, callback })
        },
        eventBus: {
            $off: name => { delete listeners[name]; },
            $on: (name, fn) => { listeners[name] = fn; },
            $emit: (name, value) => {
                events.push([name, value]);
                if (listeners[name]) listeners[name](value);
            }
        },
        bluetoothSerial: {
            unsubscribe() {},
            disconnect: success => success(),
            isConnected: (connected, disconnected) => options.connected ? connected() : disconnected()
        },
        Vue: { set: (obj, key, value) => { obj[key] = value; } },
        setInterval: fn => { intervals.set(++timerId, fn); return timerId; },
        clearInterval: id => intervals.delete(id)
    });
    const definition = load('app/www/components/pages/dashboard-page.vue', globals);
    const dashboard = Object.assign(definition.data(), definition.methods, {
        car: 'IONIQ_BEV', device: 'paired-adapter',
        $refs: {
            snackbar: { setMessage() {} },
            CORSA_E: {
                stopPolling() {},
                standbyMode() { events.push(['standby']); }
            }
        },
        updateTimestamp() {},
        $emit() {}
    });
    for (const [key, get] of Object.entries(definition.computed)) {
        Object.defineProperty(dashboard, key, { get: get.bind(dashboard) });
    }
    if (options.realSync) definition.created.call(dashboard);
    else dashboard.pullData = () => {};
    return {
        dashboard, monitoring, permissions, intervals, listeners, events, requests,
        advance: ms => { time += ms; }
    };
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

describe('Opel Corsa-e dashboard monitoring', function() {
    function corsa(settings = {}) {
        return fixture({
            settings: { car: 'CORSA_E', device: 'paired-adapter', soc: 70 },
            ...settings
        }, { realSync: true, connected: true });
    }

    it('sends one display-only SoC update including a valid 0% and skips charge alerts', function() {
        const f = corsa();
        const dashboard = f.dashboard;
        dashboard.startWatch();
        f.permissions[0].success();
        assert.strictEqual(dashboard.displayedSoc, undefined);
        // The account could have retained fields from a different vehicle.
        dashboard.obd2Data.CHARGING = true;
        dashboard.obd2Data.SOC_BMS = 90;
        f.listeners.obd2Data({ SOC_DISPLAY: '0.00' });
        assert.strictEqual(dashboard.displayedSoc, '0.00');
        assert.strictEqual(dashboard.timestamp, 1700000000);
        assert.ok(f.events.some(([name, value]) => name === 'socChanged' && value === '0.00'));
        dashboard.syncIntervalHandler();
        const [request] = f.requests;
        assert.strictEqual(request.method, 'POST');
        assert.strictEqual(request.endpoint, 'soc');
        assert.deepStrictEqual(JSON.parse(JSON.stringify(request.body)), { display: '0.00' });
        request.callback(null);
        dashboard.syncIntervalHandler();

        f.advance(3000);
        f.listeners.obd2Data({ SOC_DISPLAY: '80.00' });
        f.listeners.obd2Data({});
        f.listeners.obd2Data({});
        assert.strictEqual(dashboard.obd2ErrorCount, 2);
        assert.strictEqual(dashboard.displayedSoc, '80.00');
        assert.strictEqual(dashboard.timestamp, 1700000003);
        dashboard.syncIntervalHandler();
        assert.strictEqual(f.requests.length, 1);
        f.advance(601000);
        f.intervals.get(dashboard.chargingWatcher)();
        assert.strictEqual(f.requests.length, 1);
    });

    it('uses the cloud display value at 0% without requesting extended data', function() {
        const f = corsa();
        f.dashboard.pullData();
        f.requests[0].callback(null, { soc_display: 0, soc_bms: 90, last_soc: 1699999990 });
        assert.strictEqual(f.dashboard.displayedSoc, '0.00');
        assert.strictEqual(f.dashboard.timestamp, 1699999990);
        assert.strictEqual(f.requests.length, 1);
        assert.strictEqual(f.dashboard.obd2Data.CHARGING, undefined);

        f.dashboard.pullData();
        f.listeners.obd2Data({ SOC_DISPLAY: '55.12' });
        f.requests[1].callback(null, { soc_display: 30, last_soc: 1700000000 });
        assert.strictEqual(f.dashboard.displayedSoc, '55.12');
    });

    it('continues downloading SoC after local polling has gone stale', function() {
        const f = corsa({ debugSettings: { forceSyncModes: true }, lstSyncMode: 'upload' });
        const dashboard = f.dashboard;
        dashboard.startWatch();
        f.permissions[0].success();
        f.listeners.obd2Data({ SOC_DISPLAY: '55.12' });
        f.advance(601000);
        dashboard.obd2ErrorCount = 42;
        f.listeners.forcedSyncMode('download');
        f.intervals.get(dashboard.standbyWatcher)();
        f.intervals.get(dashboard.syncInterval)();
        assert.ok(!f.events.some(([name]) => name === 'standby'));
        assert.deepStrictEqual(f.requests.map(({ method, endpoint }) => [method, endpoint]), [
            ['GET', 'soc'], ['GET', 'soc']
        ]);
    });
});
