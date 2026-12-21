const assert = require('assert');
const fixture = require('./helpers/dom-monitoring');

describe('Live OBD debug routing', function() {
    let f;
    afterEach(function() {
        if (!f) return;
        const errors = f.errors;
        f.destroy();
        f = null;
        assert.deepStrictEqual(errors, [], 'Vue runtime error');
    });

    it('opens a fresh dashboard when its optional tour component is absent', async function() {
        f = await fixture('/dashboard', { debug: false }, false);
        assert.ok(f.find('DashboardPage'));
        assert.deepStrictEqual(f.errors, []);
    });

    it('opens the debug screen from the dashboard toolbar in debug builds', async function() {
        f = await fixture('/dashboard');
        const dashboard = f.find('DashboardPage');
        assert.ok(f.window.document.querySelector('img[src="icons/white/bug_report.svg"]'));
        dashboard.$children[0].openDebugData();
        await f.nextTick();
        assert.strictEqual(f.router.currentRoute.path, '/debugdata');
        assert.ok(f.find('DebugDataPage'));
        assert.strictEqual(f.find('DashboardPage'), dashboard);
    });

    [{ debug: false }, null].forEach(function(buildInfo) {
        it('blocks dashboard debugging with ' + (buildInfo ? 'release' : 'missing') + ' metadata', async function() {
            f = await fixture('/debugdata/?view=raw', buildInfo);
            assert.strictEqual(f.router.currentRoute.path, '/dashboard');
            assert.ok(!f.find('DebugDataPage'));
            assert.strictEqual(f.window.document.querySelector('img[src="icons/white/bug_report.svg"]'), null);
            const dashboard = f.find('DashboardPage');
            f.startCar();
            const intervals = f.timers.intervals();
            dashboard.$children[0].openDebugData();
            await f.nextTick();
            assert.strictEqual(f.router.currentRoute.path, '/dashboard');
            assert.strictEqual(f.find('DashboardPage'), dashboard);
            assert.strictEqual(f.timers.intervals(), intervals);
            assert.strictEqual(f.subscriptions(), 1);
            await f.navigate('/debugsettings');
            assert.strictEqual(f.router.currentRoute.path, '/debugsettings');
            await f.navigate('/debugdata');
            assert.strictEqual(f.router.currentRoute.path, '/dashboard');
            assert.ok(!f.find('DebugDataPage'));
        });
    });

    it('retains the polling owner, live responses and uploads across dashboard/debug/dashboard', async function() {
        f = await fixture('/dashboard');
        const dashboard = f.find('DashboardPage');
        f.startCar();
        assert.strictEqual(dashboard.obd2Data.SOC_DISPLAY, 50);
        const intervals = f.timers.intervals();
        await f.navigate('/debugdata');
        assert.strictEqual(f.find('DashboardPage'), dashboard);
        assert.strictEqual(f.window.document.getElementById('monitoring-owner').style.display, 'none');
        assert.strictEqual(f.subscriptions(), 1);
        assert.strictEqual(f.timers.intervals(), intervals);
        f.batteryReply();
        await f.nextTick();
        assert.strictEqual(f.find('DebugDataPage').history.length, 2);
        assert.strictEqual(f.find('DebugDataPage').history[0].command, '2101');
        assert.strictEqual(dashboard.obd2Data.BATTERY_CELL_VOLTAGE_MAX, 4);
        f.timers.tick(10000);
        assert.ok(f.requests.some(request => request.endpoint === 'soc'));
        assert.ok(f.requests.some(request => request.endpoint === 'extended'));
        assert.ok(!f.monitoring.includes(false), 'Debug navigation stopped the foreground service');
        await f.navigate('/dashboard');
        assert.strictEqual(f.find('DashboardPage'), dashboard);
        assert.strictEqual(dashboard.obd2Data.SOC_DISPLAY, 50);
        assert.strictEqual(f.created(), 1);
        assert.strictEqual(f.destroyed(), 0);
        assert.strictEqual(f.timers.intervals(), intervals);
        assert.strictEqual(f.window.document.getElementById('monitoring-owner').style.display, '');
    });

    it('starts on a direct debug visit and cleans up when leaving the monitoring routes', async function() {
        f = await fixture('/debugdata');
        const dashboard = f.find('DashboardPage');
        f.startCar(); await f.nextTick();
        assert.strictEqual(f.find('DebugDataPage').history.length, 1);
        await f.navigate('/dashboard');
        assert.strictEqual(f.find('DashboardPage'), dashboard);
        assert.strictEqual(dashboard.$children[0].dashboardPage, true);
        assert.strictEqual(dashboard.$children[3].currentSelection, 'bottom-bar-item-dashboard');
        await f.navigate('/settings');
        assert.strictEqual(f.destroyed(), 1);
        assert.strictEqual(f.timers.intervals(), 0);
        assert.strictEqual(f.subscriber(), null);
        assert.strictEqual(f.monitoring[f.monitoring.length - 1], false);
        await f.navigate('/dashboard');
        assert.strictEqual(f.created(), 2);
        f.timers.tick(1000);
        assert.strictEqual(f.subscriptions(), 2);
        await f.navigate('/');
        assert.strictEqual(f.destroyed(), 2);
        assert.strictEqual(f.timers.intervals(), 0);
    });

    it('preserves route visibility for existing URLs with queries or trailing slashes', async function() {
        f = await fixture('/dashboard/?tab=battery');
        const owner = f.find('DashboardPage');
        assert.strictEqual(owner.$el.style.display, '');
        assert.strictEqual(owner.$children[0].dashboardPage, true);
        await f.navigate('/debugdata/?view=raw');
        assert.strictEqual(owner.$el.style.display, 'none');
        assert.strictEqual(f.find('DebugDataPage').$children[0].debugDataPage, true);
        await f.navigate('/dashboard/');
        assert.strictEqual(owner.$el.style.display, '');
        assert.strictEqual(owner.$children[3].currentSelection, 'bottom-bar-item-dashboard');
        assert.strictEqual(f.created(), 1);
    });

    it('clears history without stopping subsequent live entries', async function() {
        f = await fixture('/debugdata');
        f.startCar(); await f.nextTick();
        const debug = f.find('DebugDataPage');
        debug.clearHistory();
        assert.strictEqual(debug.history.length, 0);
        f.batteryReply(); await f.nextTick();
        assert.strictEqual(debug.history.length, 1);
        assert.strictEqual(debug.history[0].command, '2101');
        assert.strictEqual(f.created(), 1);
    });

    it('keeps history bounded and avoids duplicate subscriptions over repeated visits', async function() {
        f = await fixture('/debugdata');
        const owner = f.find('DashboardPage');
        f.startCar();
        for (let i = 1; i <= 25; i++) {
            f.eventBus.$emit('obd2DebugData', {
                id: i, timestamp: i, command: '2101', car: 'IONIQ_BEV', raw: '', interpreted: { SOC_BMS: i }
            });
        }
        await f.nextTick();
        assert.strictEqual(f.find('DebugDataPage').history.length, 20);
        assert.strictEqual(f.find('DebugDataPage').history[0].id, 25);
        assert.strictEqual(f.window.document.querySelectorAll('.debug-entry').length, 20);
        for (let i = 0; i < 3; i++) {
            await f.navigate('/dashboard');
            await f.navigate('/debugdata');
            assert.strictEqual(f.find('DashboardPage'), owner);
            assert.strictEqual(f.eventBus._events.obd2DebugDataLive.length, 1);
            assert.strictEqual(f.eventBus._events.bluetoothChanged.length, 2);
        }
        assert.strictEqual(f.created(), 1);
        assert.strictEqual(f.subscriptions(), 1);
        assert.strictEqual(f.timers.intervals(), 4);
    });

    it('keeps coexisting navigation listeners independent and reactive', async function() {
        f = await fixture('/dashboard');
        const dashboard = f.find('DashboardPage');
        const dashboardToolbar = dashboard.$children[0];
        let debugNotifications = 0;
        f.eventBus.$on('obd2DebugDataLive', () => debugNotifications++);
        await f.navigate('/debugdata');
        const debug = f.find('DebugDataPage');
        const debugToolbar = debug.$children[0];
        f.eventBus.$emit('bluetoothChanged', 'connected');
        f.eventBus.$emit('syncChanged', 'enabled');
        dashboard.clear();
        f.eventBus.$emit('standby');
        f.languageChanged();
        assert.strictEqual(dashboardToolbar.bluetoothIcon, 'icons/white/bluetooth_connected.svg');
        assert.strictEqual(debugToolbar.bluetoothIcon, dashboardToolbar.bluetoothIcon);
        assert.strictEqual(debugToolbar.syncIcon, 'icons/white/sync_enabled.svg');
        assert.strictEqual(dashboardToolbar.inStandbyMode, true);
        assert.strictEqual(debugToolbar.inStandbyMode, true);
        debugToolbar.disableStandbyMode();
        assert.strictEqual(dashboardToolbar.inStandbyMode, false);
        assert.strictEqual(debugToolbar.inStandbyMode, false);
        assert.strictEqual(f.timers.intervals(), 4);
        assert.strictEqual(dashboard.$children[3].translated.DASHBOARD, 'New dashboard label');
        assert.strictEqual(debug.$children[1].translated.DASHBOARD, 'New dashboard label');
        f.eventBus.$emit('obd2DebugDataLive');
        assert.strictEqual(debugNotifications, 1);
        await f.navigate('/dashboard');
        f.eventBus.$emit('bluetoothChanged', 'disabled');
        assert.strictEqual(dashboardToolbar.bluetoothIcon, 'icons/white/bluetooth_disabled.svg');
        assert.strictEqual(dashboardToolbar.dashboardPage, true);
        f.eventBus.$emit('obd2DebugDataLive');
        assert.strictEqual(debugNotifications, 2);
        assert.strictEqual(f.eventBus._events.bluetoothChanged.length, 1);
        assert.strictEqual(f.eventBus._events.settings_languageChanged.length, 1);
    });
});
