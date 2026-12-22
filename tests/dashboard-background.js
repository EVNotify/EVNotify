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
    let timerId = 0;
    const source = fs.readFileSync(path.resolve(__dirname, '../app/www/components/pages/dashboard-page.vue'), 'utf8');
    const globals = {};
    for (const match of source.matchAll(/import (\w+) from/g)) globals[match[1]] = {};
    globals.audiEtronApproval = options.audiEtronApproval || load('app/www/js/audi-etron-approval.js');
    const native = {
        setBluetoothMonitoringActive: value => monitoring.push(value),
        requestBluetoothPermissions: (success, error) => permissions.push({ success, error }),
        isCordova: () => options.cordova === true,
        subscribeToPushTopic: token => events.push(['subscribeToPushTopic', token]),
        unsubscribeFromPushTopic: token => events.push(['unsubscribeFromPushTopic', token]),
        setKeepAwake() {}, setAutoStart() {}
    };
    Object.assign(globals, {
        AUDIETRON: { bluetoothConnection: options.audiBluetoothConnection || { state: 'idle' } },
        native,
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
            isEnabled: success => success(),
            isConnected: (connected, disconnected) => options.connected ? connected() : disconnected()
        },
        Vue: { set: (obj, key, value) => { obj[key] = value; } },
        setInterval: fn => { intervals.set(++timerId, fn); return timerId; },
        clearInterval: id => intervals.delete(id)
    });
    const definition = load('app/www/components/pages/dashboard-page.vue', globals);
    const dashboard = Object.assign(definition.data(), definition.methods, {
        car: 'IONIQ_BEV', device: 'paired-adapter',
        $root: { appPlatform: 'android', deviceReady: true },
        $route: { meta: { monitoringView: 'dashboard' } },
        $refs: {
            snackbar: { setMessage: message => events.push(['message', message]) },
            AUDI_ETRON_2022: {
                start(device) { events.push(['startAudi', device]); dashboard.onAudiState('active'); },
                stopPolling() {
                    events.push(['stopAudi']);
                    if (dashboard.audiMonitoringState === 'active') dashboard.onAudiState('idle');
                }
            },
            IONIQ_BEV: { init: () => events.push(['init', 'IONIQ_BEV']) },
            E_GOLF: { init: () => events.push(['init', 'E_GOLF']) }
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
        changeRoute(route) { dashboard.$route = route; definition.watch.$route.call(dashboard, route); }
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

describe('Audi e-tron dashboard monitoring', function() {
    function audi(options = {}, settings = {}) {
        return fixture(Object.assign({ settings: { car: 'AUDI_ETRON_2022', device: 'paired-adapter' } }, settings), Object.assign({
            realSync: true, connected: true,
            audiEtronApproval: { variant: 'Bench simulator', adapterModel: 'Simulated adapter', adapterBanner: 'ELM327 v2.2' }
        }, options));
    }

    it('does not start local or remote monitoring for a saved profile without approval', function() {
        const f = audi({ audiEtronApproval: null });
        f.dashboard.startWatch();
        f.dashboard.toggleAudiMonitoring();
        f.listeners.wakeup();
        f.listeners.obd2Data({ SOC_DISPLAY: '42.00' });
        assert.strictEqual(f.dashboard.displayedSoc, undefined);
        assert.deepStrictEqual(f.events, []);
        assert.deepStrictEqual(f.requests, []);
        assert.deepStrictEqual(f.permissions, []);
        assert.strictEqual(f.intervals.size, 0);
    });

    it('applies the saved push preference before skipping automatic monitoring', function() {
        const settings = { car: 'AUDI_ETRON_2022', device: 'paired-adapter', push: true };
        const f = audi({ cordova: true, audiEtronApproval: null }, { settings, token: 'test-token' });
        f.dashboard.startWatch();
        assert.deepStrictEqual(f.events, [['subscribeToPushTopic', 'test-token']]);

        f.dashboard.push = false;
        f.dashboard.startWatch();
        assert.deepStrictEqual(f.events.at(-1), ['unsubscribeFromPushTopic', 'test-token']);
        assert.deepStrictEqual(f.permissions, []);
        assert.strictEqual(f.intervals.size, 0);
    });

    it('starts on demand and uploads only display SoC including zero', function() {
        const f = audi();
        f.dashboard.startWatch();
        assert.deepStrictEqual(f.events, []);
        assert.deepStrictEqual(f.monitoring, []);
        assert.strictEqual(f.intervals.size, 0);

        f.dashboard.toggleAudiMonitoring();
        assert.ok(f.events.some(([event, device]) => event === 'startAudi' && device === 'paired-adapter'));
        f.listeners.obd2Data({ SOC_DISPLAY: '42.00' });
        assert.strictEqual(f.dashboard.displayedSoc, undefined);
        f.dashboard.onAudiSoc('0.00');
        assert.strictEqual(f.dashboard.displayedSoc, '0.00');
        assert.deepStrictEqual(f.requests.map(({ method, endpoint }) => [method, endpoint]), [['POST', 'soc']]);
        assert.deepStrictEqual(JSON.parse(JSON.stringify(f.requests[0].body)), { display: '0.00' });

        f.changeRoute({ meta: { monitoringView: 'debugdata' } });
        f.dashboard.onAudiSoc('1.00');
        f.requests[0].callback(null);
        assert.strictEqual(f.requests.length, 1);
        assert.strictEqual(f.dashboard.displayedSoc, '0.00');
        assert.ok(!f.events.some(([event]) => event === 'syncChanged'));
    });

    it('stops local polling in download mode and requires an explicit restart in upload mode', function() {
        const f = audi({}, { debugSettings: { forceSyncModes: true }, lstSyncMode: 'upload' });
        f.dashboard.startWatch();
        f.dashboard.toggleAudiMonitoring();
        f.listeners.forcedSyncMode.call(f.dashboard, 'download');
        assert.strictEqual(f.dashboard.audiMonitoringState, 'idle');
        assert.deepStrictEqual(f.requests.map(({ method, endpoint }) => [method, endpoint]), [['GET', 'soc']]);
        f.requests[0].callback(null, { soc_display: 0, last_soc: 1700000000 });
        assert.strictEqual(f.dashboard.displayedSoc, '0.00');
        f.listeners.forcedSyncMode.call(f.dashboard, 'upload');
        assert.strictEqual(f.intervals.size, 0);
        assert.strictEqual(f.events.filter(([event]) => event === 'startAudi').length, 1);
    });

    it('keeps IONIQ and VW routing on their own handlers and blocks an Audi start after their use', function() {
        for (const car of ['IONIQ_BEV', 'E_GOLF']) {
            const f = audi({}, { settings: { car, device: 'paired-adapter' } });
            f.dashboard.startWatch();
            f.permissions[0].success();
            f.intervals.get(f.dashboard.bluetoothInterval)();
            assert.deepStrictEqual(f.events.filter(([event]) => event === 'init'), [['init', car]]);
            assert.ok(!f.events.some(([event]) => event === 'startAudi'));
            f.dashboard.clear();
            f.dashboard.car = 'AUDI_ETRON_2022';
            f.dashboard.toggleAudiMonitoring();
            assert.deepStrictEqual(f.events.at(-1), ['message', 'AUDI_ETRON_RESTART_APP']);
        }
    });

    it('does not give a different vehicle handler the Audi connection during teardown', function() {
        const audiBluetoothConnection = { state: 'stopping' };
        const f = audi({ audiBluetoothConnection }, { settings: { car: 'E_GOLF', device: 'paired-adapter' } });
        f.dashboard.startWatch();
        f.permissions[0].success();
        const tick = f.intervals.get(f.dashboard.bluetoothInterval);
        tick();
        assert.ok(!f.events.some(([event]) => event === 'init'));
        audiBluetoothConnection.state = 'blocked';
        tick();
        assert.deepStrictEqual(f.events.at(-1), ['message', 'AUDI_ETRON_RESTART_APP']);
        audiBluetoothConnection.state = 'idle';
        tick();
        assert.ok(f.events.some(([event, car]) => event === 'init' && car === 'E_GOLF'));
    });
});
