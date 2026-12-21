// Native records are committed before WebView writes, which may flush after
// JavaScript reports success. Keep rejected credentials available for recovery.
const generationKey = 'auth_session_generation';
const rejectedKey = 'auth_session_rejected';
const localKeys = ['akey', 'token', 'settings', 'lng', 'debugSettings', generationKey, rejectedKey];
let accountIntent = 0;
let writing = false;
const writes = [];

function backend() {
    return typeof window.RESTURL === 'string' ? window.RESTURL : '';
}

function generation() {
    return window.localStorage.getItem(generationKey) || '0';
}

function capture(backendURL, params) {
    const store = window.localStorage;
    return {
        akey: params ? params.akey : store.getItem('akey'),
        token: params ? params.token : store.getItem('token'),
        backend: backendURL == null ? backend() : backendURL,
        generation: generation()
    };
}

function unchanged(snapshot) {
    return !!snapshot && snapshot.akey === window.localStorage.getItem('akey') &&
        snapshot.token === window.localStorage.getItem('token') &&
        snapshot.generation === generation() && snapshot.backend === backend();
}

function enqueue(write) {
    writes.push(write);
    function next() {
        if (writing || !writes.length) return;
        writing = true;
        writes.shift()(function () {
            writing = false;
            next();
        });
    }
    next();
}

function persistNative(auth, success, error) {
    // The local reader has a native implementation only on Android. Cordova
    // still loads its JavaScript module on other installed platforms.
    if (window.cordova && window.cordova.platformId && window.cordova.platformId !== 'android') return success();
    const plugin = window.evnotifyLegacyStorage;
    if (plugin && typeof plugin.suppress === 'function') return plugin.suppress({ auth }, success, error);
    if (window.cordova && window.cordova.platformId === 'android') {
        return error(new Error('Credential recovery is unavailable; please retry.'));
    }
    success();
}

function changeLocal(write) {
    const store = window.localStorage;
    const previous = {};
    try {
        localKeys.forEach(key => previous[key] = store.getItem(key));
        write(store);
    } catch (failure) {
        // Never knowingly leave a partially written account pair behind.
        localKeys.forEach(function (key) {
            if (!Object.prototype.hasOwnProperty.call(previous, key)) return;
            try {
                if (previous[key] === null) store.removeItem(key);
                else store.setItem(key, previous[key]);
            } catch (ignored) {}
        });
        throw failure;
    }
}

function settingsValue(settings) {
    if (typeof settings === 'string') return settings;
    if (!settings || typeof settings !== 'object') throw new Error('Missing account settings');
    return JSON.stringify(settings);
}

function sessionValues(akey, token, settings) {
    const store = window.localStorage;
    const session = { akey, token };
    ['lng', 'debugSettings'].forEach(function (key) {
        const value = store.getItem(key);
        if (typeof value === 'string') session[key] = value;
    });
    if (settings !== undefined) session.settings = settingsValue(settings);
    else if (store.getItem('akey') === akey && typeof store.getItem('settings') === 'string') {
        session.settings = store.getItem('settings');
    }
    return session;
}

function transact(auth, expected, intent, success, error, write, release) {
    let finished = false;
    function finish(failure) {
        if (finished) return;
        finished = true;
        try {
            if (failure) error(failure);
            else if (typeof success === 'function') success();
        } finally {
            release();
        }
    }
    if (intent !== accountIntent || !unchanged(expected)) return finish(new Error('Account operation superseded'));
    try {
        persistNative(auth, function () {
            if (finished) return;
            if (intent !== accountIntent || !unchanged(expected)) return finish(new Error('Account operation superseded'));
            try {
                changeLocal(write);
            } catch (failure) {
                return finish(failure);
            }
            finish();
        }, finish);
    } catch (failure) {
        if (finished) throw failure;
        finish(failure);
    }
}

function changeSession(akey, token, logout, success, error, expected, settings) {
    error = typeof error === 'function' ? error : function () {};
    expected = expected || capture();
    if (!unchanged(expected)) return error(new Error('Account operation superseded'));
    if (!logout && (typeof akey !== 'string' || !akey || typeof token !== 'string' || !token)) {
        return error(new Error('Missing account credentials'));
    }
    const intent = ++accountIntent;
    enqueue(function (release) {
        let auth;
        try {
            const previousGeneration = Number(generation());
            auth = {
                loggedOut: logout,
                generation: String((isFinite(previousGeneration) ? previousGeneration : 0) + 1),
                backend: expected.backend
            };
            if (!logout) auth.session = sessionValues(akey, token, settings);
        } catch (failure) {
            try { error(failure); } finally { release(); }
            return;
        }
        transact(auth, expected, intent, success, error, function (store) {
            if (logout) ['akey', 'token', 'settings'].forEach(key => store.removeItem(key));
            else {
                if (store.getItem('akey') !== akey) store.removeItem('settings');
                store.setItem('akey', akey);
                store.setItem('token', token);
                if (typeof auth.session.settings === 'string') store.setItem('settings', auth.session.settings);
            }
            store.setItem(generationKey, auth.generation);
            store.removeItem(rejectedKey);
        }, release);
    });
}

export default {
    capture,
    isUnchanged: unchanged,
    isCurrent(snapshot) {
        return !!snapshot && typeof snapshot.akey === 'string' && !!snapshot.akey &&
            typeof snapshot.token === 'string' && !!snapshot.token && unchanged(snapshot);
    },
    isRejected(backendURL) {
        try {
            const rejected = JSON.parse(window.localStorage.getItem(rejectedKey));
            return !!rejected && rejected.generation === generation() &&
                rejected.backend === (backendURL == null ? backend() : backendURL);
        } catch (ignored) {
            return false;
        }
    },
    reject(snapshot) {
        if (!this.isCurrent(snapshot) || this.isRejected(snapshot.backend)) return false;
        window.localStorage.setItem(rejectedKey, JSON.stringify({
            generation: snapshot.generation,
            backend: snapshot.backend
        }));
        return true;
    },
    accept(akey, token, success, error, expected, settings) {
        changeSession(akey, token, false, success, error, expected, settings);
    },
    logout(success, error) {
        changeSession(null, null, true, success, error);
    },
    saveSettings(settings, lng, success, error, expected) {
        error = typeof error === 'function' ? error : function () {};
        expected = expected || capture();
        const intent = accountIntent;
        if (!this.isCurrent(expected)) return error(new Error('Account operation superseded'));
        enqueue(function (release) {
            let auth;
            try {
                const session = sessionValues(expected.akey, expected.token, settings);
                if (typeof lng === 'string') session.lng = lng;
                const checkpoint = Number(expected.generation);
                auth = { loggedOut: false, generation: String((isFinite(checkpoint) ? checkpoint : 0) + 1), backend: expected.backend, session };
            } catch (failure) {
                try { error(failure); } finally { release(); }
                return;
            }
            transact(auth, expected, intent, success, error, function (store) {
                store.setItem('settings', auth.session.settings);
                if (typeof lng === 'string') store.setItem('lng', lng);
                // This revision is applied last so cold startup can distinguish
                // an unflushed checkpoint from later direct preference edits.
                store.setItem(generationKey, auth.generation);
            }, release);
        });
    },
    restoreNativeState(auth) {
        if (!auth || typeof auth.loggedOut !== 'boolean' || typeof auth.generation !== 'string' ||
            typeof auth.backend !== 'string') throw new Error('Invalid saved account state');
        const session = auth.session;
        if (!auth.loggedOut && (!session || typeof session.akey !== 'string' || !session.akey ||
            typeof session.token !== 'string' || !session.token)) throw new Error('Invalid saved account state');
        const store = window.localStorage;
        const old = capture();
        const changed = old.generation !== auth.generation || (auth.loggedOut ?
            old.akey !== null || old.token !== null : old.akey !== session.akey || old.token !== session.token);
        changeLocal(function (target) {
            if (auth.loggedOut) ['akey', 'token', 'settings'].forEach(key => target.removeItem(key));
            else {
                if (store.getItem('akey') !== session.akey) target.removeItem('settings');
                target.setItem('akey', session.akey);
                target.setItem('token', session.token);
                ['settings', 'lng', 'debugSettings'].forEach(function (key) {
                    const authoritative = changed && key !== 'debugSettings';
                    if ((authoritative || target.getItem(key) === null) && typeof session[key] === 'string') target.setItem(key, session[key]);
                });
            }
            target.setItem(generationKey, auth.generation);
            if (changed) target.removeItem(rejectedKey);
        });
    }
};
