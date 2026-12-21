const assert = require('assert');
const load = require('./helpers/load-script');

const createRecovery = load('app/www/js/legacy-recovery.js', { setTimeout, clearTimeout });
const bootstrap = load('app/www/js/bootstrap.js');
const clone = value => JSON.parse(JSON.stringify(value));

function fixture(initial, source, journal) {
    const values = new Map(Object.entries(initial || {}));
    const legacy = Object.assign({ akey: '000123', token: '123456789012345678901234567890', settings: '{"lng":"de"}', lng: 'de' }, source);
    const original = clone(legacy);
    let state = journal || { status: 'new' };
    let reads = 0;
    let generation = 0;
    const store = {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
    const plugin = {
        getState: success => success(clone(state)),
        read: success => { reads++; success(clone(legacy)); },
        stage(snapshot, success, error) {
            if (['suppressed', 'complete'].includes(state.status)) return error();
            state = { status: 'pending', snapshot: clone(snapshot) };
            success();
        },
        complete(success) {
            if (state.status !== 'suppressed') state = { status: 'complete', snapshot: state.snapshot };
            success();
        },
        suppress(success) { state = { status: 'suppressed' }; success(); }
    };
    function coordinator(options) {
        return createRecovery(Object.assign({
            storage: store,
            getPlugin: () => plugin,
            sessionKey: () => JSON.stringify([generation, store.getItem('akey'), store.getItem('token')])
        }, options));
    }
    return { store, plugin, coordinator, legacy, original,
        state: () => state, reads: () => reads,
        changeSession(akey, token) {
            generation++;
            store.setItem('akey', akey);
            store.setItem('token', token);
            state = { status: 'suppressed' };
        }
    };
}

describe('Legacy Android credential recovery', function() {
    it('copies raw credentials and missing preferences without changing the source', async function() {
        const f = fixture({ lng: 'en' });
        const result = await f.coordinator().run();
        assert.strictEqual(result.status, 'restored');
        assert.strictEqual(f.store.getItem('akey'), '000123');
        assert.strictEqual(f.store.getItem('token'), '123456789012345678901234567890');
        assert.strictEqual(f.store.getItem('settings'), '{"lng":"de"}');
        assert.strictEqual(f.store.getItem('lng'), 'en');
        assert.deepStrictEqual(f.legacy, f.original);
        assert.strictEqual(f.state().status, 'complete');
        await f.coordinator().run();
        assert.strictEqual(f.reads(), 1);
    });

    [{ akey: 'current', token: 'new-token' }, { akey: 'current' }, { token: 'new-token' }].forEach(function(credentials) {
        it('preserves current credentials ' + JSON.stringify(credentials), async function() {
            const f = fixture(credentials);
            assert.strictEqual((await f.coordinator().run()).status, 'skipped');
            Object.keys(credentials).forEach(key => assert.strictEqual(f.store.getItem(key), credentials[key]));
            assert.strictEqual(f.store.getItem('settings'), null);
            assert.strictEqual(f.reads(), 0);
            assert.strictEqual(f.state().status, 'suppressed');
        });
    });

    it('resumes a journaled half-written pair without mixing accounts', async function() {
        const snapshot = { akey: '000123', token: 'old-token', settings: '{"car":"IONIQ"}' };
        const f = fixture({ akey: '000123', lng: 'en' }, {}, { status: 'pending', snapshot });
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
        assert.strictEqual(f.store.getItem('token'), 'old-token');
        assert.strictEqual(f.store.getItem('settings'), snapshot.settings);
        assert.strictEqual(f.reads(), 0);
    });

    it('preserves a newer account instead of replaying its pending journal', async function() {
        const snapshot = { akey: 'old-account', token: 'old-token', settings: '{}' };
        const f = fixture({ akey: 'new-account', token: 'new-token' }, {}, { status: 'pending', snapshot });
        assert.strictEqual((await f.coordinator().run()).status, 'conflict');
        assert.strictEqual(f.store.getItem('akey'), 'new-account');
        assert.strictEqual(f.store.getItem('token'), 'new-token');
        assert.strictEqual(f.store.getItem('settings'), null);
    });

    it('keeps preferences changed since an interrupted copy', async function() {
        const f = fixture({ lng: 'en' }, {}, { status: 'pending', snapshot: { akey: 'a', token: 't', lng: 'de' } });
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
        assert.strictEqual(f.store.getItem('lng'), 'en');
    });

    it('does not import partial legacy credentials or account settings', async function() {
        const f = fixture({}, { token: '', lng: 'de' });
        assert.strictEqual((await f.coordinator().run()).status, 'empty');
        assert.strictEqual(f.store.getItem('akey'), null);
        assert.strictEqual(f.store.getItem('token'), null);
        assert.strictEqual(f.store.getItem('settings'), null);
        assert.strictEqual(f.store.getItem('lng'), 'de');
    });

    it('ignores unknown keys from a snapshot', async function() {
        const f = fixture({}, { auth_session_rejected: 'true', unrelated: 'secret' });
        await f.coordinator().run();
        assert.strictEqual(f.store.getItem('auth_session_rejected'), null);
        assert.strictEqual(f.store.getItem('unrelated'), null);
    });

    it('keeps the journal retryable after a preference quota failure', async function() {
        const f = fixture();
        const set = f.store.setItem;
        f.store.setItem = () => { throw new Error('QuotaExceededError'); };
        assert.strictEqual((await f.coordinator().run()).status, 'failed');
        assert.strictEqual(f.state().status, 'pending');
        assert.strictEqual(f.store.getItem('akey'), null);
        assert.deepStrictEqual(f.legacy, f.original);
        f.store.setItem = set;
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
        assert.strictEqual(f.reads(), 1);
    });

    it('rolls back a newly copied akey if writing the token fails', async function() {
        const f = fixture();
        const set = f.store.setItem;
        f.store.setItem = (key, value) => {
            if (key === 'token') throw new Error('QuotaExceededError');
            set(key, value);
        };
        assert.strictEqual((await f.coordinator().run()).status, 'failed');
        assert.strictEqual(f.store.getItem('akey'), null);
        assert.strictEqual(f.store.getItem('token'), null);
        assert.strictEqual(f.state().status, 'pending');
        f.store.setItem = set;
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
    });

    it('does not copy anything when durable staging fails', async function() {
        const f = fixture();
        f.plugin.stage = (snapshot, success, error) => error();
        assert.strictEqual((await f.coordinator().run()).status, 'failed');
        assert.strictEqual(f.store.getItem('akey'), null);
        assert.strictEqual(f.store.getItem('lng'), null);
        assert.strictEqual(f.state().status, 'new');
    });

    it('retains the pending journal when completion fails', async function() {
        const f = fixture();
        const complete = f.plugin.complete;
        f.plugin.complete = (success, error) => error();
        assert.strictEqual((await f.coordinator().run()).status, 'failed');
        assert.strictEqual(f.state().status, 'pending');
        assert.strictEqual(f.store.getItem('akey'), '000123');
        f.plugin.complete = complete;
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
    });

    it('leaves read failures retryable', async function() {
        const f = fixture();
        const read = f.plugin.read;
        f.plugin.read = (success, error) => error();
        assert.strictEqual((await f.coordinator().run()).status, 'failed');
        assert.strictEqual(f.state().status, 'new');
        f.plugin.read = read;
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
    });

    it('ignores a late read after timeout and allows a later retry', async function() {
        const f = fixture();
        const read = f.plugin.read;
        let late;
        f.plugin.read = success => { late = success; };
        assert.strictEqual((await f.coordinator({ timeoutMs: 15 }).run()).status, 'failed');
        late(f.legacy);
        await Promise.resolve();
        assert.strictEqual(f.store.getItem('akey'), null);
        assert.strictEqual(f.state().status, 'new');
        f.plugin.read = read;
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
    });

    it('ignores recovery callbacks after the account changes', async function() {
        const f = fixture();
        f.plugin.read = success => {
            f.changeSession('new-account', 'new-token');
            success(f.legacy);
        };
        assert.strictEqual((await f.coordinator().run()).status, 'failed');
        assert.strictEqual(f.store.getItem('akey'), 'new-account');
        assert.strictEqual(f.store.getItem('settings'), null);
        assert.strictEqual(f.state().status, 'suppressed');
    });

    ['complete', 'suppressed'].forEach(function(status) {
        it('respects durable ' + status + ' state even with empty localStorage', async function() {
            const f = fixture({}, {}, { status });
            assert.strictEqual((await f.coordinator().run()).status, status);
            assert.strictEqual(f.reads(), 0);
            assert.strictEqual(f.store.getItem('akey'), null);
        });
    });

    it('shares one attempt between concurrent recovery callers', async function() {
        const f = fixture();
        const recovery = f.coordinator();
        const first = recovery.run();
        assert.strictEqual(recovery.run(), first);
        await first;
        assert.strictEqual(f.reads(), 1);
    });

    it('replays the native completed journal after WebStorage loses unflushed writes', async function() {
        const f = fixture();
        await f.coordinator().run();
        ['akey', 'token', 'settings'].forEach(key => f.store.removeItem(key));
        assert.strictEqual((await f.coordinator().run()).status, 'restored');
        assert.strictEqual(f.store.getItem('akey'), '000123');
        assert.strictEqual(f.store.getItem('token'), '123456789012345678901234567890');
        assert.strictEqual(f.store.getItem('settings'), '{"lng":"de"}');
        assert.strictEqual(f.reads(), 1, 'Replayed the legacy source instead of its native journal');
    });

    it('never replays a completed journal over a newer account', async function() {
        const snapshot = { akey: 'old', token: 'old-token', settings: '{}' };
        const f = fixture({ akey: 'new', token: 'new-token' }, {}, { status: 'complete', snapshot });
        assert.strictEqual((await f.coordinator().run()).status, 'conflict');
        assert.strictEqual(f.store.getItem('akey'), 'new');
        assert.strictEqual(f.store.getItem('token'), 'new-token');
        assert.strictEqual(f.store.getItem('settings'), null);
    });

    it('restores durable auth before returning a suppressed migration state', async function() {
        const auth = { loggedOut: true, generation: '7', backend: 'https://test.invalid/' };
        const f = fixture({ akey: 'stale', token: 'stale-token' }, {}, { status: 'suppressed', auth });
        let restored;
        const result = await f.coordinator({ restoreAuth(value) {
            restored = value;
            f.store.removeItem('akey');
            f.store.removeItem('token');
        } }).run();
        assert.strictEqual(result.status, 'suppressed');
        assert.strictEqual(restored.generation, '7');
        assert.strictEqual(f.store.getItem('akey'), null);
        assert.strictEqual(f.reads(), 0);
    });
});

describe('Recovery before application bootstrap', function() {
    const tick = () => new Promise(resolve => setImmediate(resolve));
    function fixture(window) {
        let ready;
        const calls = [];
        let finish;
        const recovery = new Promise(resolve => { finish = resolve; });
        bootstrap({ window, document: { addEventListener(event, callback) {
            assert.strictEqual(event, 'deviceready'); ready = callback;
        } }, recover: () => { calls.push('recover'); return recovery; }, start: native => calls.push(['start', native]) });
        return { calls, finish, ready: () => ready() };
    }

    it('waits for Android device readiness and recovery before mounting or requesting data', async function() {
        const f = fixture({ cordova: { platformId: 'android' } });
        assert.deepStrictEqual(f.calls, []);
        f.ready();
        await tick();
        assert.deepStrictEqual(f.calls, ['recover']);
        f.finish();
        await tick();
        assert.deepStrictEqual(f.calls, ['recover', ['start', true]]);
        f.ready();
        await tick();
        assert.strictEqual(f.calls.length, 2);
    });

    it('starts web and other Cordova platforms without Android recovery', async function() {
        const web = fixture({});
        const ios = fixture({ cordova: { platformId: 'ios' } });
        ios.ready();
        await tick();
        assert.deepStrictEqual(web.calls, [['start', false]]);
        assert.deepStrictEqual(ios.calls, [['start', true]]);
    });

    it('still starts the login UI when recovery rejects', async function() {
        let ready;
        let started = 0;
        bootstrap({ window: { cordova: { platformId: 'android' } }, document: { addEventListener(e, cb) { ready = cb; } },
            recover: () => Promise.reject(new Error('Unavailable')), start: () => { started++; } });
        ready();
        await tick();
        assert.strictEqual(started, 1);
    });
});
