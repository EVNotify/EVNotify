const assert = require('assert');
const fs = require('fs');
const path = require('path');
const load = require('./helpers/load-script');

function pageDefinition(name, fixture) {
    const relative = 'app/www/components/pages/' + name + '.vue';
    const source = fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8');
    const globals = {};
    for (const match of source.matchAll(/import\s+(\w+)\s+from/g)) globals[match[1]] = {};
    return load(relative, Object.assign(globals, {
        authSession: fixture.authSession, storage: fixture.storage, http: fixture.http,
        native: { isCordova: () => false }, eventBus: { $emit() {} },
        translation: { translate: key => key }
    }));
}

function fixture(saved = {}) {
    const values = Object.assign({ akey: '001234', token: '000000', settings: '{"lng":"de"}', keepawake: 'true' }, saved);
    const operations = [];
    const localStorage = {
        getItem: key => Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null,
        setItem(key, value) { operations.push(['set', key]); values[key] = String(value); },
        removeItem(key) { operations.push(['remove', key]); delete values[key]; }
    };
    const window = { localStorage, RESTURL: 'https://evnotify.test/' };
    const authSession = load('app/www/js/auth-session.js', { window });
    const storage = load('app/www/components/modules/storage.vue', { window });
    const events = [], requests = [];
    const EventBus = { $emit: (...args) => events.push(args) };
    const Vue = { http: {} };
    ['get', 'post', 'put', 'delete'].forEach(method => Vue.http[method] = (...args) => ({
        // The test double exposes Vue Resource's then method and captures callbacks for manual delivery.
        // eslint-disable-next-line unicorn/no-thenable
        then(success, failure) { requests.push({ method, args, success, failure }); }
    }));
    const http = load('app/www/components/modules/http.vue', { authSession, EventBus, Vue, RESTURL: window.RESTURL });
    return { values, operations, window, localStorage, authSession, storage, events, requests, http };
}

describe('credential preservation and session rejection', function () {
    it('returns opaque credentials exactly, including zeroes, exponents and large numbers', function () {
        const f = fixture();
        ['001234', '000000', '9007199254740993', '123E4', '123e4', 'true', 'false'].forEach(value => {
            ['akey', 'token'].forEach(key => {
                f.values[key] = value;
                assert.strictEqual(f.storage.getValue(key), value);
            });
        });
        assert.strictEqual(f.storage.getValue('keepawake'), true);
        delete f.values.akey;
        assert.strictEqual(f.storage.getValue('akey'), '');
    });

    it('rejects only the current session once and retains credentials and preferences across restart', function () {
        const f = fixture();
        const original = Object.assign({}, f.values);
        const identity = f.authSession.capture();
        assert.strictEqual(f.authSession.reject(identity), true);
        assert.strictEqual(f.authSession.reject(identity), false);
        Object.keys(original).forEach(key => assert.strictEqual(f.values[key], original[key]));
        const restarted = load('app/www/js/auth-session.js', { window: f.window });
        assert.strictEqual(restarted.isRejected(), true);
        f.window.RESTURL = 'https://other.test/';
        assert.strictEqual(restarted.isRejected(), false);
        assert.strictEqual(restarted.reject(identity), false);
    });

    it('suppresses legacy recovery before accepting a new account', function () {
        const f = fixture();
        f.authSession.reject(f.authSession.capture());
        let complete;
        f.window.evnotifyLegacyStorage = { suppress(options, success) { complete = success; } };
        let accepted = false;
        f.authSession.accept('000001', '9007199254740993', () => accepted = true);
        assert.strictEqual(f.values.akey, '001234');
        assert.strictEqual(accepted, false);
        complete();
        assert.strictEqual(accepted, true);
        assert.strictEqual(f.values.akey, '000001');
        assert.strictEqual(f.values.token, '9007199254740993');
        assert.strictEqual(f.authSession.isRejected(), false);
    });

    it('does not change credentials on native suppression failure', function () {
        const f = fixture();
        const before = Object.assign({}, f.values);
        f.window.evnotifyLegacyStorage = { suppress(options, success, error) { error(new Error('native unavailable')); } };
        let failures = 0;
        f.authSession.accept('new', 'new-token', () => assert.fail('accepted'), () => failures++);
        f.authSession.logout(() => assert.fail('logged out'), () => failures++);
        assert.strictEqual(failures, 2);
        assert.deepStrictEqual(f.values, before);
    });

    it('fails safely when the Android suppression bridge is missing', function () {
        const f = fixture();
        f.window.cordova = { platformId: 'android' };
        let failure;
        f.authSession.logout(() => assert.fail('logged out'), error => failure = error);
        assert.ok(failure);
        assert.strictEqual(f.values.token, '000000');
    });

    it('logs out after suppression while preserving unrelated preferences', function () {
        const f = fixture();
        let complete;
        f.window.evnotifyLegacyStorage = { suppress(options, success) { complete = success; } };
        f.authSession.logout();
        assert.strictEqual(f.values.akey, '001234');
        complete();
        ['akey', 'token', 'settings'].forEach(key => assert.strictEqual(f.values[key], undefined));
        assert.strictEqual(f.values.keepawake, 'true');
        assert.strictEqual(f.values.auth_session_generation, '1');
    });

    it('rolls back a partially written account pair on a storage failure', function () {
        const f = fixture();
        const before = Object.assign({}, f.values);
        const setItem = f.localStorage.setItem;
        let fail = true;
        f.localStorage.setItem = function (key, value) {
            if (key === 'token' && fail) { fail = false; throw new Error('quota'); }
            setItem(key, value);
        };
        let failure;
        f.authSession.accept('new', 'new-token', () => assert.fail('accepted'), error => failure = error);
        assert.ok(failure);
        assert.deepStrictEqual(f.values, before);
    });

    it('emits a captured identity for a current protected request', function () {
        const f = fixture();
        f.http.sendRequest('GET', 'soc', { akey: f.values.akey, token: f.values.token }, false);
        f.requests[0].failure({ status: 401 });
        assert.strictEqual(f.events.length, 1);
        assert.strictEqual(f.events[0][0], 'unauthorized');
        assert.strictEqual(f.authSession.isCurrent(f.events[0][1]), true);
    });

    it('keeps password failures and public requests local', function () {
        ['login', 'register', 'key', 'renewtoken', 'changepw', 'stationcards'].forEach(endpoint => {
            const f = fixture();
            const params = endpoint === 'stationcards' || endpoint === 'key' ? {} :
                { akey: f.values.akey, token: f.values.token, password: 'wrong' };
            let callback;
            f.http.sendRequest('POST', endpoint, params, false, error => callback = error);
            const error = { status: 401 };
            f.requests[0].failure(error);
            assert.strictEqual(callback, error);
            assert.deepStrictEqual(f.events, []);
            assert.strictEqual(f.values.token, '000000');
        });
    });

    it('ignores stale 401s after token renewal, account switching or reaccepting the same pair', function () {
        [['001234', 'new-token'], ['other', 'other-token'], ['001234', '000000']].forEach(pair => {
            const f = fixture();
            f.http.sendRequest('GET', 'soc', { akey: f.values.akey, token: f.values.token }, false);
            f.authSession.accept(pair[0], pair[1]);
            f.requests[0].failure({ status: 401 });
            assert.deepStrictEqual(f.events, []);
            assert.strictEqual(f.values.token, pair[1]);
        });
    });

    it('ignores 401s after changing the backend', function () {
        const f = fixture();
        f.http.sendRequest('GET', 'soc', { akey: f.values.akey, token: f.values.token }, false);
        f.window.RESTURL = 'https://other.test/';
        f.requests[0].failure({ status: 401 });
        assert.deepStrictEqual(f.events, []);
    });

    it('keeps rejected saved credentials on the login screen', function () {
        const f = fixture({ tour_completed_login: 'true' });
        const routes = [];
        const definition = load('app/www/components/pages/login-page.vue', {
            authSession: f.authSession, storage: f.storage, settings: {},
            translation: { translatePage: () => ({}) }, eventBus: { $off() {}, $on() {} }
        });
        const page = { $router: { push: route => routes.push(route) } };
        definition.mounted.call(page);
        assert.deepStrictEqual(routes, ['/dashboard']);
        routes.length = 0;
        f.authSession.reject(f.authSession.capture());
        definition.mounted.call(page);
        assert.deepStrictEqual(routes, []);
        assert.strictEqual(f.values.token, '000000');
    });

    it('normalizes numeric API account keys before registration and stores opaque strings', function () {
        [123456, 0, '000123'].forEach(akey => {
            const f = fixture();
            const events = [];
            const definition = load('app/www/components/pages/registration-page.vue', {
                authSession: f.authSession, storage: f.storage, http: f.http, settings: {},
                translation: { translate: key => key }, eventBus: { $emit: event => events.push(event) }
            });
            const page = { password: 'password', passwordRepeat: 'password', comparePasswords: () => true };
            definition.methods.setDone.call(page, 'second', 'third');
            f.requests[0].success({ body: { akey } });
            assert.strictEqual(f.requests[1].args[1].akey, String(akey));
            f.requests[1].success({ body: { token: '000000' } });
            assert.strictEqual(f.values.akey, String(akey));
            assert.strictEqual(f.values.token, '000000');
            assert.strictEqual(page.second, true);
            assert.strictEqual(page.active, 'third');
            assert.deepStrictEqual(events, ['registration_accountCreated']);
        });
    });

    it('rejects invalid API account key types before creating an account', function () {
        [null, {}, true, Infinity, NaN, ''].forEach(akey => {
            const f = fixture();
            const definition = load('app/www/components/pages/registration-page.vue', {
                authSession: f.authSession, storage: f.storage, http: f.http, settings: {},
                translation: { translate: key => key }, eventBus: { $emit() {} }
            });
            const page = { password: 'password', passwordRepeat: 'password', comparePasswords: () => true };
            definition.methods.setDone.call(page, 'second', 'third');
            f.requests[0].success({ body: { akey } });
            assert.strictEqual(f.requests.length, 1);
            assert.strictEqual(page.secondStepError, 'UNEXPECTED_ERROR');
            assert.strictEqual(f.values.akey, '001234');
        });
    });

    it('can compare an unchanged anonymous session without accepting it as authenticated', function () {
        const f = fixture({ akey: '', token: '' });
        const snapshot = f.authSession.capture();
        assert.strictEqual(f.authSession.isUnchanged(snapshot), true);
        assert.strictEqual(f.authSession.isCurrent(snapshot), false);
        f.authSession.accept('account', 'token');
        assert.strictEqual(f.authSession.isUnchanged(snapshot), false);
    });

    it('does not let delayed acceptance or logout suppression callbacks change a newer account', function () {
        ['accept', 'logout'].forEach(operation => {
            const f = fixture();
            const completions = [];
            f.window.evnotifyLegacyStorage = { suppress(options, success) { completions.push(success); } };
            let failure;
            if (operation === 'accept') f.authSession.accept('older', 'older-token', null, error => failure = error);
            else f.authSession.logout(null, error => failure = error);
            f.authSession.accept('newer', 'newer-token');
            assert.strictEqual(completions.length, 1, 'native writes must be serialized');
            completions[0]();
            completions[1]();
            assert.ok(failure);
            assert.strictEqual(f.values.akey, 'newer');
            assert.strictEqual(f.values.token, 'newer-token');
        });
    });

    it('does not accept a delayed token renewal after another account was selected', function () {
        const f = fixture();
        const definition = pageDefinition('settings-page', f);
        const page = { akey: f.values.akey, token: f.values.token, password: 'password',
            $refs: { snackbar: { setMessage() {} } } };
        definition.methods.resetToken.call(page);
        f.authSession.accept('newer', 'newer-token');
        f.requests[0].success({ body: { token: 'older-renewed-token' } });
        assert.strictEqual(f.values.akey, 'newer');
        assert.strictEqual(f.values.token, 'newer-token');
    });

    it('does not accept a delayed login after another account was selected', function () {
        const f = fixture();
        const definition = pageDefinition('login-page', f);
        const page = { akey: 'submitted', password: 'password' };
        definition.methods.login.call(page);
        f.authSession.accept('newer', 'newer-token');
        f.requests[0].success({ body: { token: 'submitted-token' } });
        assert.strictEqual(f.values.akey, 'newer');
        assert.strictEqual(f.values.token, 'newer-token');
        assert.strictEqual(f.requests.length, 1);
    });

    it('uses the submitted login key and ignores settings returned after switching accounts', function () {
        const f = fixture();
        const definition = pageDefinition('login-page', f);
        const routes = [];
        const page = { akey: 'submitted', password: 'password', $router: { push: route => routes.push(route) } };
        definition.methods.login.call(page);
        page.akey = 'edited-after-submission';
        f.requests[0].success({ body: { token: 'submitted-token' } });
        assert.strictEqual(f.values.akey, 'submitted');
        assert.strictEqual(f.requests[1].args[1].params.akey, 'submitted');
        f.authSession.accept('newer', 'newer-token');
        f.values.settings = '{"account":"newer"}';
        f.requests[1].success({ body: { settings: { account: 'submitted' } } });
        assert.strictEqual(f.values.settings, '{"account":"newer"}');
        assert.deepStrictEqual(routes, []);
    });

    it('does not accept a delayed registration after switching accounts', function () {
        const f = fixture();
        const definition = pageDefinition('registration-page', f);
        const page = { password: 'password', passwordRepeat: 'password', comparePasswords: () => true };
        definition.methods.setDone.call(page, 'second', 'third');
        f.requests[0].success({ body: { akey: 'registered' } });
        f.authSession.accept('newer', 'newer-token');
        f.requests[1].success({ body: { token: 'registered-token' } });
        assert.strictEqual(f.values.akey, 'newer');
        assert.strictEqual(f.values.token, 'newer-token');
        assert.notStrictEqual(page.second, true);
    });
});

describe('native session checkpoints across WebView disk loss', function () {
    it('keeps iOS and Cordova browser logins independent of the Android-only service', function () {
        ['ios', 'browser'].forEach(platformId => {
            const f = fixture();
            f.window.cordova = { platformId };
            f.window.evnotifyLegacyStorage = { suppress() { assert.fail('Called Android native service on ' + platformId); } };
            let accepted = false;
            f.authSession.accept('new-account', 'new-token', () => { accepted = true; });
            assert.strictEqual(accepted, true);
            assert.strictEqual(f.values.akey, 'new-account');
        });
    });
    function durable(saved) {
        const f = fixture(saved);
        let auth;
        f.window.evnotifyLegacyStorage = { suppress(options, success) {
            auth = JSON.parse(JSON.stringify(options.auth));
            success();
        } };
        f.nativeAuth = () => auth;
        f.restartFrom = function (disk) {
            Object.keys(f.values).forEach(key => delete f.values[key]);
            Object.assign(f.values, disk);
            const restarted = load('app/www/js/auth-session.js', { window: f.window });
            restarted.restoreNativeState(auth);
            return restarted;
        };
        return f;
    }

    it('restores a renewed token when WebView persisted only the previous token', function () {
        const f = durable();
        const disk = Object.assign({}, f.values);
        f.authSession.accept(f.values.akey, 'renewed-token');
        assert.strictEqual(f.nativeAuth().session.token, 'renewed-token');
        f.restartFrom(disk);
        assert.strictEqual(f.values.token, 'renewed-token');
        assert.strictEqual(f.values.auth_session_generation, f.nativeAuth().generation);
    });

    it('restores a new login and its settings rather than the previous account', function () {
        const f = durable();
        const disk = Object.assign({}, f.values);
        f.authSession.accept('new-account', 'new-token');
        f.authSession.saveSettings({ car: 'IONIQ_BEV', lng: 'en' }, 'en');
        f.restartFrom(disk);
        assert.strictEqual(f.values.akey, 'new-account');
        assert.strictEqual(f.values.token, 'new-token');
        assert.strictEqual(JSON.parse(f.values.settings).car, 'IONIQ_BEV');
        assert.strictEqual(f.values.lng, 'en');
        assert.strictEqual(f.values.keepawake, 'true');
    });

    it('keeps logout authoritative when WebView still has the old signed-in data', function () {
        const f = durable();
        const disk = Object.assign({}, f.values);
        f.authSession.logout();
        assert.strictEqual(f.nativeAuth().loggedOut, true);
        assert.strictEqual(f.nativeAuth().session, undefined);
        f.restartFrom(disk);
        assert.strictEqual(f.values.akey, undefined);
        assert.strictEqual(f.values.token, undefined);
        assert.strictEqual(f.values.settings, undefined);
        assert.strictEqual(f.values.keepawake, 'true');
    });

    it('applies durable account settings when their local checkpoint was not flushed', function () {
        const f = durable({ lng: 'de' });
        const disk = Object.assign({}, f.values);
        const writes = [];
        const set = f.window.localStorage.setItem;
        f.window.localStorage.setItem = (key, value) => { writes.push(key); set(key, value); };
        f.authSession.saveSettings({ car: 'IONIQ_BEV', lng: 'en' }, 'en');
        assert.strictEqual(writes[writes.length - 1], 'auth_session_generation');
        assert.notStrictEqual(f.nativeAuth().generation, '0');
        f.restartFrom(disk);
        assert.strictEqual(JSON.parse(f.values.settings).car, 'IONIQ_BEV');
        assert.strictEqual(f.values.lng, 'en');
    });

    it('preserves preferences edited after an applied native checkpoint', function () {
        const f = durable();
        f.authSession.saveSettings({ car: 'IONIQ_BEV', lng: 'en' }, 'en');
        f.values.settings = '{"car":"KONA_EV","lng":"de"}';
        f.values.lng = 'de';
        f.restartFrom(Object.assign({}, f.values));
        assert.strictEqual(JSON.parse(f.values.settings).car, 'KONA_EV');
        assert.strictEqual(f.values.lng, 'de');
    });

    it('finishes fetching settings after a process died midway through login', function () {
        const f = durable();
        delete f.values.settings;
        const definition = load('app/www/components/pages/login-page.vue', {
            storage: f.storage, authSession: f.authSession, http: f.http,
            translation: { translatePage: () => ({}) }, eventBus: {}, native: {}, settings: {}
        });
        const routes = [];
        const page = { $router: { push: route => routes.push(route) } };
        definition.mounted.call(page);
        assert.deepStrictEqual(routes, []);
        assert.strictEqual(f.requests.length, 1);
        f.requests[0].success({ body: { settings: { car: 'IONIQ_BEV', lng: 'en' } } });
        assert.deepStrictEqual(routes, ['/dashboard']);
        assert.strictEqual(JSON.parse(f.nativeAuth().session.settings).car, 'IONIQ_BEV');
    });

    it('releases the auth queue after the bridge throws synchronously', function () {
        const f = durable();
        const working = f.window.evnotifyLegacyStorage.suppress;
        f.window.evnotifyLegacyStorage.suppress = () => { throw new Error('Bridge unavailable'); };
        let failed = false;
        f.authSession.accept('first', 'token', null, () => { failed = true; });
        assert.strictEqual(failed, true);
        f.window.evnotifyLegacyStorage.suppress = working;
        f.authSession.accept('second', 'new-token');
        assert.strictEqual(f.values.akey, 'second');
    });
});
