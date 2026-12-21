const fs = require('fs');
const path = require('path');
const { JSDOM } = require('../../app/node_modules/jsdom');
const load = require('./load-script');
const moment = require('../../app/node_modules/moment');
const root = path.resolve(__dirname, '../..');

function clock() {
    let now = 0;
    let nextId = 0;
    const tasks = new Map();
    const schedule = (fn, delay, interval) => {
        tasks.set(++nextId, { fn, due: now + delay, interval });
        return nextId;
    };
    return {
        setTimeout: (fn, delay) => schedule(fn, delay, 0),
        clearTimeout: id => tasks.delete(id),
        setInterval: (fn, delay) => schedule(fn, delay, delay),
        clearInterval: id => tasks.delete(id),
        intervals: () => Array.from(tasks.values()).filter(task => task.interval).length,
        tick(duration) {
            const until = now + duration;
            let iterations = 0;
            while (true) {
                const next = Array.from(tasks.entries()).sort((a, b) => a[1].due - b[1].due)[0];
                if (!next || next[1].due > until) break;
                if (++iterations > 10000) throw new Error('Timer loop');
                const [id, task] = next;
                now = task.due;
                if (task.interval) task.due += task.interval;
                else tasks.delete(id);
                task.fn();
            }
            now = until;
        }
    };
}

module.exports = async function fixture(initialRoute, buildInfo = { debug: true }, dashboardTourCompleted = true) {
    const dom = new JSDOM('<div id="mount"></div>', { url: 'https://evnotify.test/', runScripts: 'outside-only' });
    const window = dom.window;
    window.EVNOTIFY_BUILD = buildInfo;
    for (const file of ['vue.min.js', 'vue-router.min.js']) {
        window.eval(fs.readFileSync(path.join(root, 'app/www/js/external', file), 'utf8'));
    }
    const Vue = window.Vue;
    Vue.config.productionTip = false;
    Vue.config.devtools = false;
    Vue.config.ignoredElements = [/^md-/, /^v-/];
    const errors = [];
    Vue.config.errorHandler = error => errors.push(error);
    const timers = clock();
    const eventBus = new Vue();
    const requests = [];
    const monitoring = [];
    let created = 0;
    let destroyed = 0;
    let subscriptions = 0;
    let subscriber;
    const writes = [];
    const bluetoothSerial = {
        subscribe: (_, fn) => { subscriber = fn; subscriptions++; },
        unsubscribe: () => { subscriber = null; },
        isConnected: success => success(),
        isEnabled: success => success(),
        disconnect: success => success(),
        write: (command, success) => { writes.push(command.trim()); if (success) success(); }
    };
    const native = {
        setBluetoothMonitoringActive: value => monitoring.push(value),
        requestBluetoothPermissions: success => success(),
        isCordova: () => false,
        setKeepAwake() {}, setAutoStart() {}, configureBackgroundMode() {}
    };
    const settings = { device: 'paired-adapter', car: 'IONIQ_BEV', push: false };
    const storage = { getValue: (key, fallback) => {
        if (key === 'settings') return settings;
        if (key === 'debugSettings') return { backgroundMode: true };
        if (key === 'tour_completed_dashboard') return dashboardTourCompleted;
        return fallback;
    } };
    let dictionary = load('app/www/lng/en.js');
    const translation = { translatePage: () => dictionary, translate: key => dictionary[key] || key };
    const obdDebug = load('app/www/js/obd-debug.js', { window });
    const isDebugBuild = load('app/www/js/build-mode.js', { window });
    const globals = Object.assign({
        window, navigator: window.navigator, Vue, eventBus, native, storage, translation, obdDebug, isDebugBuild,
        bluetoothSerial, DEBUG: false,
        helper: { parseSigned: (value, radix) => parseInt(value, radix) },
        http: { sendRequest(method, endpoint, payload, authenticated, callback) {
            requests.push({ method, endpoint, payload });
            if (callback) callback(null, {});
        } }
    }, timers);

    function component(file, overrides = {}) {
        const source = fs.readFileSync(path.join(root, file), 'utf8');
        const imported = {};
        for (const match of source.matchAll(/import (\w+) from/g)) imported[match[1]] = {};
        const definition = load(file, Object.assign(imported, globals, overrides));
        definition.template = source.split('<template>')[1].split('</template>')[0];
        return definition;
    }

    const Toolbar = component('app/www/components/container/toolbar.vue');
    const BottomBar = component('app/www/components/container/bottom-bar.vue');
    const Car = component('app/www/components/cars/IONIQ_BEV.vue');
    Car.render = h => h('span');
    const Snackbar = { render: h => h('span'), methods: { setMessage() {} } };
    const Dashboard = component('app/www/components/pages/dashboard-page.vue');
    Dashboard.name = 'DashboardPage';
    Dashboard.beforeCreate = () => created++;
    Dashboard.beforeDestroy = [Dashboard.beforeDestroy, () => destroyed++];
    // Keep the real polling lifecycle and car parser; omit unrelated dashboard widgets.
    Dashboard.render = function(h) {
        return h('section', { attrs: { id: 'monitoring-owner' } }, [
            h(Toolbar), h(Car, { ref: 'IONIQ_BEV' }), h(Snackbar, { ref: 'snackbar' }), h(BottomBar)
        ]);
    };
    const Debug = component('app/www/components/pages/debug-data-page.vue', { toolbar: Toolbar, bottomBar: BottomBar });
    Debug.name = 'DebugDataPage';
    const Support = component('app/www/components/pages/support-page.vue');
    const supportBilling = load('app/www/js/support-billing.js', timers)();
    const App = component('app/www/components/pages/App.vue');
    // Animation timing is unrelated to ownership; v-show and both router views stay real.
    App.components = { transition: { functional: true, render: (h, context) => context.children[0] } };
    const Empty = { render: h => h('span') };
    const createRoutes = load('app/www/js/routes.js', { isDebugBuild });
    const router = new window.VueRouter({ mode: 'abstract', routes: createRoutes({
        DashboardPage: Dashboard, DebugDataPage: Debug, SupportPage: Support,
        LoginPage: Empty, RegistrationPage: Empty, LogsPage: Empty, LogPage: Empty,
        StationsPage: Empty, StationPage: Empty, SettingsPage: Empty, DebugSettingsPage: Empty
    }) });
    const vm = new Vue({
        router,
        data: { loading: false, updateAvailable: false, deviceReady: true, MomentJS: moment, supportBilling },
        render: h => h(App)
    }).$mount('#mount');
    const nextTick = () => new Promise(resolve => Vue.nextTick(resolve));
    const navigate = route => new Promise((resolve, reject) => router.push(route, resolve, reject)).then(nextTick);
    function find(name, instance = vm) {
        if (instance.$options.name === name) return instance;
        for (const child of instance.$children) {
            const found = find(name, child);
            if (found) return found;
        }
    }
    await navigate(initialRoute);
    return {
        vm, window, router, eventBus, obdDebug, timers, errors, requests, monitoring, writes,
        navigate, nextTick, find,
        created: () => created, destroyed: () => destroyed, subscriptions: () => subscriptions,
        subscriber: () => subscriber,
        languageChanged() {
            dictionary = Object.assign({}, dictionary, { DASHBOARD: 'New dashboard label' });
            eventBus.$emit('settings_languageChanged');
        },
        startCar() {
            timers.tick(1000);
            for (let i = 0; i < 10; i++) subscriber('OK>');
            timers.tick(150);
            subscriber('OK>'); subscriber('OK>');
            timers.tick(2000);
            subscriber('7EC2403E800000000647EC2500000000000000>');
        },
        batteryReply() {
            timers.tick(150);
            subscriber('OK>'); subscriber('OK>');
            timers.tick(2000);
            subscriber('7EC21640000000000007EC22000FA0141400007EC230000000014C8017EC24C70200037800007EC25000000000000017EC2600000100000001>');
        },
        destroy() { vm.$destroy(); window.close(); }
    };
};
