const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('../app/node_modules/jsdom');
const load = require('./helpers/load-script');
const createMonitor = load('app/www/js/background-monitor.js');

function fixture(saved = {}, platform = 'android') {
    const dom = new JSDOM('<div id="mount"></div>', { url: 'https://evnotify.test/', runScripts: 'outside-only' });
    dom.window.eval(fs.readFileSync(path.resolve(__dirname, '../app/www/js/external/vue.min.js'), 'utf8'));
    const Vue = dom.window.Vue;
    Vue.config.productionTip = Vue.config.devtools = false;
    Vue.config.ignoredElements = [/^md-/, /^v-/];
    const state = Object.assign({ tour_completed_settings: true, settings: {} }, saved);
    const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
    const writes = [], requests = [], events = [], errors = [], listeners = {};
    Vue.config.errorHandler = error => errors.push(error);
    const storage = {
        getValue: (key, fallback) => key in state ? copy(state[key]) : fallback,
        setValue(key, value) { writes.push(key); state[key] = copy(value); return value; }
    };
    const eventBus = {
        $on: (name, fn) => { (listeners[name] || (listeners[name] = [])).push(fn); },
        $off: name => { delete listeners[name]; },
        $emit(name) { events.push(name); (listeners[name] || []).forEach(fn => fn()); }
    };
    const root = new Vue({ data: { appPlatform: platform, deviceReady: false } });
    const pages = [];

    function page(file, mount) {
        const source = fs.readFileSync(path.resolve(__dirname, '../app/www/components/pages', file), 'utf8');
        const globals = {};
        for (const match of source.matchAll(/import (\w+) from/g)) {
            globals[match[1]] = { render: h => h('div'), methods: { setMessage() {} } };
        }
        Object.assign(globals, {
            audiEtronApproval: load('app/www/js/audi-etron-approval.js'),
            window: dom.window, storage, eventBus, RESTURL: 'https://evnotify.test/',
            translation: { translatePage: () => ({ BLUETOOTH_BACKGROUND_MONITORING: 'Background Bluetooth',
                BLUETOOTH_BACKGROUND_MONITORING_DESCRIPTION: 'Continue while locked; shows a notification.' }) },
            native: { isCordova: () => false },
            http: { sendRequest: (...args) => { requests.push(args); } }
        });
        const definition = load('app/www/components/pages/' + file, globals);
        if (mount) Object.assign(definition, Vue.compile(source.split('<template>')[1].split('</template>')[0]));
        const instance = new Vue(Object.assign({}, definition, { parent: root }));
        pages.push(instance);
        if (mount) instance.$mount(dom.window.document.getElementById('mount'));
        else instance.$refs.snackbar = { setMessage() {} };
        return instance;
    }
    const settings = page('settings-page.vue', true);
    return { settings, root, state, writes, requests, events, storage, eventBus,
        tick: () => Vue.nextTick(),
        row: () => settings.$el.querySelector('.background-monitoring-setting'),
        hidden: () => page('debug-settings-page.vue', false),
        reopen: () => page('settings-page.vue', false),
        destroy() {
            pages.forEach(instance => instance.$destroy()); root.$destroy(); dom.window.close();
            assert.deepStrictEqual(errors, []);
        }
    };
}

describe('Background Bluetooth preference in normal Settings', function() {
    let f;
    afterEach(function() { if (f) { f.destroy(); f = null; } });

    it('defaults to opt-in without writing a preference on initial render', async function() {
        f = fixture(); await f.tick();
        assert.strictEqual(f.settings.backgroundMode, false);
        assert.ok(f.row());
        assert.ok(f.row().textContent.includes('shows a notification'));
        assert.ok(!f.writes.includes('debugSettings'));
        assert.ok(!f.events.includes('backgroundModeChanged'));
    });

    [true, false].forEach(function(value) {
        it('loads the existing ' + value + ' choice without restarting the service', async function() {
            f = fixture({ debugSettings: { backgroundMode: value } }); await f.tick();
            assert.strictEqual(f.settings.backgroundMode, value);
            assert.ok(!f.writes.includes('debugSettings'));
            assert.ok(!f.events.includes('backgroundModeChanged'));
        });
    });

    it('applies offline changes immediately, preserving other settings and surviving a page reload', async function() {
        const other = { persistentNotification: true, resturl: 'https://example.test/', realtimeSync: true };
        f = fixture({ debugSettings: other }); await f.tick();
        const initialRequests = f.requests.length;
        f.settings.backgroundMode = true; await f.tick();
        assert.deepStrictEqual(f.state.debugSettings, Object.assign({}, other, { backgroundMode: true }));
        assert.strictEqual(f.requests.length, initialRequests);
        assert.deepStrictEqual(f.events.filter(name => name === 'backgroundModeChanged'), ['backgroundModeChanged']);
        const reopened = f.reopen(); await f.tick();
        assert.strictEqual(reopened.backgroundMode, true);
        reopened.backgroundMode = false; await f.tick();
        assert.deepStrictEqual(f.state.debugSettings, Object.assign({}, other, { backgroundMode: false }));
        assert.strictEqual(f.requests.length, initialRequests + 1); // Only the reopened page's usual GET.
    });

    it('keeps the normal preference when a stale hidden-settings page is saved', async function() {
        f = fixture({ debugSettings: { backgroundMode: false, persistentNotification: false } });
        const hidden = f.hidden(); await f.tick();
        f.settings.backgroundMode = true; await f.tick();
        hidden.debug.realtimeSync = true;
        f.eventBus.$emit('debugsettings_save');
        assert.deepStrictEqual(f.state.debugSettings, {
            backgroundMode: true, persistentNotification: false, realtimeSync: true, resturl: 'https://evnotify.test/'
        });
    });

    ['ios', 'browser'].forEach(function(platform) {
        it('hides the Android-only switch on ' + platform + ' and preserves its saved choice', async function() {
            f = fixture({ debugSettings: { backgroundMode: true } }, platform); await f.tick();
            assert.strictEqual(f.row(), null);
            f.settings.backgroundMode = false; await f.tick();
            assert.strictEqual(f.state.debugSettings.backgroundMode, true);
            assert.ok(!f.events.includes('backgroundModeChanged'));
        });
    });

    it('shows the switch when Cordova identifies Android after initial rendering', async function() {
        f = fixture({}, 'browser');
        assert.strictEqual(f.row(), null);
        f.root.appPlatform = 'android'; await f.tick();
        assert.ok(f.row());
    });

    it('controls the service through the existing monitor while keeping foreground monitoring active', async function() {
        f = fixture(); await f.tick();
        const callbacks = {}, calls = [];
        const plugin = {
            on: (name, fn) => { callbacks[name] = fn; },
            setDefaults() {},
            enable() { calls.push('enable'); callbacks.enable(); },
            disable() { calls.push('disable'); callbacks.disable(); }
        };
        const monitor = createMonitor({ getPlugin: () => plugin, isSupported: () => true,
            isVisible: () => true, checkPermission: success => success(true),
            onFailure: error => { throw error; } });
        f.eventBus.$on('backgroundModeChanged', () => monitor.setEnabled(f.state.debugSettings.backgroundMode));
        f.settings.backgroundMode = true; await f.tick();
        assert.deepStrictEqual(calls, []); // Preference alone does not start Bluetooth monitoring.
        monitor.setMonitoring(true);
        f.settings.backgroundMode = false; await f.tick();
        f.settings.backgroundMode = true; await f.tick();
        assert.deepStrictEqual(calls, ['enable', 'disable', 'enable']);
    });
});
