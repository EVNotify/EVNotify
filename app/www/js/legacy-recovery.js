// Recover raw values from the former Android file origin. The native reader never
// changes that origin; its private journal makes destination writes retryable.
export default function createLegacyRecovery(options) {
    var storage = options.storage;
    var getPlugin = options.getPlugin;
    var sessionKey = options.sessionKey || (() => '');
    var result = { status: 'idle' };
    var inFlight = null;
    var credentialKeys = ['akey', 'token'];
    var preferenceKeys = [
        'lng', 'debugSettings', 'autobluetooth', 'autoboot', 'keepawake',
        'locationsync', 'lstSyncMode', 'tour_completed_login'
    ];
    var accountKeys = [
        'settings', 'qr', 'tour_completed_dashboard',
        'tour_completed_setting', 'tour_completed_settings'
    ];

    function publish(next) {
        result = next;
        if (options.onResult) options.onResult(next);
        return next;
    }

    function call(plugin, method, args) {
        return new Promise((resolve, reject) => {
            var settled = false;
            var timer = setTimeout(() => finish(new Error('Recovery timed out')), options.timeoutMs || 6000);
            function finish(error, value) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (error) reject(error);
                else resolve(value);
            }
            try {
                plugin[method].apply(plugin, (args || []).concat([
                    value => finish(null, value),
                    () => finish(new Error('Recovery unavailable'))
                ]));
            } catch (error) {
                finish(error);
            }
        });
    }

    function hasValue(value) {
        return typeof value === 'string' && value.length > 0;
    }

    function hasPair(snapshot) {
        return hasValue(snapshot.akey) && hasValue(snapshot.token);
    }

    function rawPair() {
        return { akey: storage.getItem('akey'), token: storage.getItem('token') };
    }

    function inspectJournal(state, current) {
        if (state.status === 'new') {
            if (hasValue(current.akey) || hasValue(current.token)) return { suppressionStatus: 'skipped' };
            return {};
        }
        if (state.status !== 'pending' && state.status !== 'complete') throw new Error('Invalid recovery state');

        var snapshot = state.snapshot;
        if (!snapshot || typeof snapshot !== 'object') throw new Error('Invalid recovery journal');
        // Only our journal can authorize finishing a half-written pair.
        if (credentialKeys.some(key => hasValue(current[key]) && current[key] !== snapshot[key])) {
            return { suppressionStatus: 'conflict' };
        }
        return { snapshot };
    }

    function snapshotForDestination(source) {
        if (!source || typeof source !== 'object') throw new Error('Invalid recovery snapshot');
        var snapshot = {};
        var keys = preferenceKeys.slice();
        if (hasPair(source)) keys = keys.concat(accountKeys, credentialKeys);
        keys.forEach(key => {
            var existing = storage.getItem(key);
            if (typeof source[key] === 'string' && (existing === null || (credentialKeys.includes(key) && existing === ''))) {
                snapshot[key] = source[key];
            }
        });
        return snapshot;
    }

    function applySnapshot(snapshot) {
        // Settings go first so quota errors cannot activate a session before its
        // settings are restored. Existing destination preferences always win.
        var changed = false;
        preferenceKeys.concat(accountKeys).forEach(key => {
            if (typeof snapshot[key] !== 'string' || storage.getItem(key) !== null) return;
            storage.setItem(key, snapshot[key]);
            changed = true;
            if (storage.getItem(key) !== snapshot[key]) throw new Error('Recovery verification failed');
        });
        if (hasPair(snapshot)) {
            var before = rawPair();
            try {
                credentialKeys.forEach(key => {
                    if (!hasValue(storage.getItem(key))) {
                        storage.setItem(key, snapshot[key]);
                        changed = true;
                    }
                    if (storage.getItem(key) !== snapshot[key]) throw new Error('Recovery verification failed');
                });
            } catch (error) {
                // Roll back only our newly written credentials; retain the
                // journal and any preferences already copied for the next try.
                credentialKeys.forEach(key => {
                    if (storage.getItem(key) !== snapshot[key] || before[key] === snapshot[key]) return;
                    if (before[key] === null) storage.removeItem(key);
                    else storage.setItem(key, before[key]);
                });
                throw error;
            }
        }
        return changed;
    }

    async function recover() {
        var plugin = getPlugin();
        if (!plugin) throw new Error('Recovery unavailable');
        var identity = sessionKey();
        function stillCurrent() {
            if (sessionKey() !== identity) throw new Error('Recovery superseded');
        }
        var state = await call(plugin, 'getState');
        stillCurrent();
        // Native auth commits precede WebStorage writes. Reconcile them during
        // cold startup before any page can use a stale on-disk account/token.
        if (state.auth && options.restoreAuth) {
            options.restoreAuth(state.auth);
            identity = sessionKey();
        }
        if (state.status === 'suppressed' || (state.status === 'complete' && !state.snapshot)) return { status: state.status };

        var { snapshot, suppressionStatus } = inspectJournal(state, rawPair());
        if (suppressionStatus) {
            await call(plugin, 'suppress');
            return { status: suppressionStatus };
        }
        if (state.status === 'new') {
            var source = await call(plugin, 'read');
            stillCurrent();
            snapshot = snapshotForDestination(source);
            stillCurrent();
            await call(plugin, 'stage', [snapshot]);
            stillCurrent();
        }

        var changed = applySnapshot(snapshot);
        if (state.status === 'complete' && !changed) return { status: 'complete' };
        identity = sessionKey();
        await call(plugin, 'complete');
        stillCurrent();
        return { status: hasPair(snapshot) ? 'restored' : 'empty' };
    }

    return {
        getResult: () => result,
        run() {
            if (inFlight) return inFlight;
            publish({ status: 'running' });
            inFlight = Promise.resolve().then(recover).catch(() => ({ status: 'failed' })).then(next => {
                inFlight = null;
                return publish(next);
            });
            return inFlight;
        }
    };
}
