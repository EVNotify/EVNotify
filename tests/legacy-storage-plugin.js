const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const os = require('os');
const { spawnSync } = require('child_process');

const app = path.resolve(__dirname, '../app');
const plugin = path.join(app, 'local-plugins/cordova-plugin-legacy-storage');

describe('Legacy storage plugin integration', function() {
    it('registers the local plugin, Android feature and JavaScript bridge together', function() {
        const manifest = fs.readFileSync(path.join(plugin, 'plugin.xml'), 'utf8');
        const config = fs.readFileSync(path.join(app, 'config.xml'), 'utf8');
        const pkg = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8'));
        assert.ok(config.includes('cordova-plugin-legacy-storage'));
        assert.ok(Object.prototype.hasOwnProperty.call(pkg.cordova.plugins, 'cordova-plugin-legacy-storage'));
        assert.ok(pkg.dependencies['cordova-plugin-legacy-storage'].includes('local-plugins/cordova-plugin-legacy-storage'));
        assert.ok(manifest.includes('com.evnotify.storage.LegacyStorage'));
        assert.ok(manifest.includes('evnotifyLegacyStorage'));
        const sources = [...manifest.matchAll(/<(?:source-file|asset|js-module)\b[^>]*\bsrc="([^"]+)"/g)];
        assert.ok(sources.length >= 3, 'Native class, bridge and reader assets must be packaged');
        for (const [, relative] of sources) {
            assert.ok(fs.existsSync(path.join(plugin, relative)), 'Missing packaged source: ' + relative);
        }
    });

    it('forwards callbacks and snapshot arguments through Cordova without persisting or logging them', function() {
        const manifest = fs.readFileSync(path.join(plugin, 'plugin.xml'), 'utf8');
        const match = manifest.match(/<js-module\b[^>]*\bsrc="([^"]+)"/);
        assert.ok(match, 'Missing JavaScript bridge');
        const calls = [];
        const module = { exports: {} };
        vm.runInNewContext(fs.readFileSync(path.join(plugin, match[1]), 'utf8'), {
            module, exports: module.exports,
            require(name) {
                if (name === './keys') return JSON.parse(fs.readFileSync(path.join(plugin, 'src/keys.json'), 'utf8'));
                assert.strictEqual(name, 'cordova/exec');
                return (...args) => calls.push(args);
            }
        });
        const bridge = module.exports;
        const success = () => {};
        const error = () => {};
        const snapshot = { akey: '000123', token: '123456789012345678901234567890' };
        for (const action of ['getState', 'read', 'complete', 'suppress']) bridge[action](success, error);
        bridge.stage(snapshot, success, error);
        const options = { auth: { loggedOut: false, generation: '7', backend: 'https://example.test/', session: snapshot } };
        bridge.suppress(options, success, error);
        assert.strictEqual(calls.length, 6);
        const actions = ['getState', 'read', 'complete', 'suppress', 'stage', 'suppress'];
        calls.forEach(([ok, fail, service, action, args], index) => {
            assert.strictEqual(ok, success);
            assert.strictEqual(fail, error);
            assert.strictEqual(service, 'EVNotifyLegacyStorage');
            assert.strictEqual(action, actions[index]);
            assert.deepStrictEqual(Array.from(args), index === 4 ? [snapshot] : index === 5 ? [options] : []);
        });
    });

    it('copies raw historical values through the actual reader without changing its source storage', function() {
        const keys = JSON.parse(fs.readFileSync(path.join(plugin, 'src/keys.json'), 'utf8'));
        const source = fs.readFileSync(path.join(plugin, 'www/legacy-storage-reader.js'), 'utf8')
            .replace('__EVNOTIFY_LEGACY_KEYS__', JSON.stringify(keys));
        const values = new Map([
            ['akey', '000123'], ['token', '123456789012345678901234567890'],
            ['settings', '{"car":"IONIQ_BEV","syncMode":0}'], ['lng', 'de'],
            ['autoboot', 'false'], ['keepawake', '0'], ['qr', ''],
            ['unrelated_private_key', 'must not be copied']
        ]);
        const before = Array.from(values);
        const reads = [];
        const context = { window: { localStorage: {
            getItem(key) { reads.push(key); return values.has(key) ? values.get(key) : null; }
        } } };
        const snapshot = JSON.parse(vm.runInNewContext(source, context));
        assert.deepStrictEqual(snapshot, Object.fromEntries(before.filter(([key]) => keys.includes(key))));
        assert.deepStrictEqual(reads, keys);
        assert.deepStrictEqual(Array.from(values), before);
        assert.strictEqual(vm.runInNewContext(source, context), JSON.stringify(snapshot));
    });

    it('uses the same complete preference whitelist in native and JavaScript callers', function() {
        const keys = JSON.parse(fs.readFileSync(path.join(plugin, 'src/keys.json'), 'utf8'));
        const module = { exports: {} };
        vm.runInNewContext(fs.readFileSync(path.join(plugin, 'www/keys.js'), 'utf8'), { module });
        assert.deepStrictEqual(Array.from(module.exports), keys);
        assert.strictEqual(new Set(keys).size, keys.length);
        const knownHistoricalKeys = [
            'akey', 'token', 'settings', 'lng', 'debugSettings', 'autobluetooth', 'autoboot',
            'keepawake', 'locationsync', 'lstSyncMode', 'qr', 'tour_completed_dashboard',
            'tour_completed_login', 'tour_completed_setting', 'tour_completed_settings'
        ];
        assert.deepStrictEqual([...keys].sort(), knownHistoricalKeys.sort());
    });

});

describe('Native recovery callback lifecycle', function() {
    this.timeout(30000);
    let output;
    before(function() {
        output = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-legacy-native-'));
        const source = fs.readFileSync(path.join(plugin, 'src/android/LegacyStorage.java'), 'utf8');
        const start = source.indexOf('    private void cancelRead(');
        assert.ok(start !== -1, 'Missing native lifecycle implementation');
        const lifecycle = source.slice(start, source.lastIndexOf('}'));
        const template = fs.readFileSync(path.join(__dirname, 'fixtures/LegacyStorageHarness.java'), 'utf8');
        const target = path.join(output, 'LegacyStorageHarness.java');
        fs.writeFileSync(target, template.replace('/* PLUGIN_LIFECYCLE */', lifecycle));
        const stub = path.join(__dirname, 'fixtures', 'legacy-reader', 'CordovaPlugin.java');
        const compile = spawnSync('javac', ['-d', output, target, stub], { encoding: 'utf8', timeout: 25000 });
        assert.strictEqual(compile.status, 0, String(compile.error || compile.stderr));
    });
    after(function() {
        if (output) fs.rmSync(output, { recursive: true, force: true });
    });
    const cases = {
        success: 'delivers one result and releases the reader after successful recovery',
        timeout: 'reports timeout once and ignores a late WebView result',
        reset: 'cancels the reader when the Cordova page resets',
        destroy: 'cancels the reader when the plugin is destroyed',
        stale: 'keeps late callbacks from clearing a subsequent recovery attempt',
        stopFailure: 'still destroys the reader and reports completion when stopping it fails',
        destroyFailure: 'still reports completion when destroying the reader fails'
    };
    Object.entries(cases).forEach(function([scenario, description]) {
        it(description, function() {
            const result = spawnSync('java', ['-cp', output, 'LegacyStorageHarness', scenario], {
                encoding: 'utf8', timeout: 15000
            });
            assert.strictEqual(result.status, 0, String(result.error || result.stderr));
            assert.ok(result.stdout.includes('PASS ' + scenario));
        });
    });
});

describe('Native credential journal durability', function() {
    this.timeout(30000);
    let output;
    let jsonJar;
    before(function() {
        // Android builds cache this actual JSON implementation. The lifecycle
        // harness above stays runnable without an Android SDK or Gradle cache.
        const cache = path.join(process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle'),
            'caches/modules-2/files-2.1/org.json/json');
        function findJar(root) {
            if (!fs.existsSync(root)) return null;
            for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
                const file = path.join(root, entry.name);
                if (entry.isFile() && entry.name.endsWith('.jar')) return file;
                if (entry.isDirectory()) {
                    const match = findJar(file);
                    if (match) return match;
                }
            }
            return null;
        }
        jsonJar = process.env.EVNOTIFY_JSON_JAR || findJar(cache);
        if (!jsonJar) return this.skip();
        output = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-legacy-state-'));
        const source = fs.readFileSync(path.join(plugin, 'src/android/LegacyStorage.java'), 'utf8');
        const start = source.indexOf('    private JSONObject validate(');
        const end = source.indexOf('    @SuppressWarnings("deprecation")', start);
        assert.ok(start !== -1 && end > start, 'Missing native state implementation');
        const keys = JSON.parse(fs.readFileSync(path.join(plugin, 'src/keys.json'), 'utf8'));
        const template = fs.readFileSync(path.join(__dirname, 'fixtures/LegacyStorageStateHarness.java'), 'utf8');
        const target = path.join(output, 'LegacyStorageStateHarness.java');
        fs.writeFileSync(target, template.replace('/* PLUGIN_STATE */', source.slice(start, end))
            .replace('/* KEYS_JSON */', JSON.stringify(JSON.stringify(keys))));
        const stubs = ['CordovaPlugin.java', 'SharedPreferences.java', 'CallbackContext.java']
            .map(file => path.join(__dirname, 'fixtures', 'legacy-state', file));
        const compile = spawnSync('javac', ['-cp', jsonJar, '-d', output, target, ...stubs], {
            encoding: 'utf8', timeout: 25000
        });
        assert.strictEqual(compile.status, 0, String(compile.error || compile.stderr));
    });
    after(function() {
        if (output) fs.rmSync(output, { recursive: true, force: true });
    });
    const cases = {
        completeReplay: 'retains a completed migration journal across process death',
        completeFailure: 'retries completion after a failed disk commit',
        authRoundtrip: 'commits exact renewed credentials before acknowledging them',
        logoutRoundtrip: 'persists logout and prevents late completion from restoring the account',
        noArgumentPreserves: 'keeps authoritative credentials when migration only requests suppression',
        commitFailure: 'reports a failed auth commit and preserves the previous durable session',
        invalidAuth: 'rejects malformed or mixed-type authoritative credential records'
    };
    Object.entries(cases).forEach(function([scenario, description]) {
        it(description, function() {
            const result = spawnSync('java', ['-cp', [output, jsonJar].join(path.delimiter), 'LegacyStorageStateHarness', scenario], {
                encoding: 'utf8', timeout: 15000
            });
            assert.strictEqual(result.status, 0, String(result.error || result.stderr));
            assert.ok(result.stdout.includes('PASS ' + scenario));
        });
    });
});
