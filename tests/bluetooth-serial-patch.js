const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const hook = require('../app/scripts/patch-bluetooth-serial');
const { xmlHelpers } = require('../app/node_modules/cordova-common');
const nativeHarness = require('./helpers/native-bluetooth');
const sourceRoot = path.resolve(__dirname, '../app/node_modules/cordova-plugin-bluetooth-serial/src/android/com/megster/cordova');
const serialSource = fs.readFileSync(path.join(sourceRoot, 'BluetoothSerial.java'), 'utf8');
const serviceSource = fs.readFileSync(path.join(sourceRoot, 'BluetoothSerialService.java'), 'utf8');

describe('Bluetooth serial prepare hook', function() {
    it('patches pristine serial sources idempotently', function() {
        const patched = hook.patchBluetoothSerial(serialSource);
        assert.notStrictEqual(patched, serialSource);
        assert.strictEqual(hook.patchBluetoothSerial(patched), patched);
    });
    it('retains the discovery permission fix idempotently', function() {
        const patched = hook.patchBluetoothSerialService(serviceSource);
        assert.notStrictEqual(patched, serviceSource);
        assert.strictEqual(hook.patchBluetoothSerialService(patched), patched);
    });
    it('rejects changed subscription targets instead of silently omitting the repair', function() {
        const incompatible = serialSource.replace('dataAvailableCallback.sendPluginResult(result);', 'throw new IllegalStateException();');
        assert.throws(() => hook.patchBluetoothSerial(incompatible), /expected block not found/);
    });
    it('rejects unknown service sources', function() {
        assert.throws(() => hook.patchBluetoothSerialService('incompatible source'), /expected block not found/);
    });
    it('returns normally for browser-only preparation', function() {
        hook({ opts: { platforms: ['browser'], projectRoot: '/does-not-exist' } });
    });
    it('reports an incomplete Android plugin installation', function() {
        assert.throws(() => hook({ opts: { platforms: ['android'], projectRoot: '/does-not-exist' } }), /Restore the plugin/);
    });

    for (const corrupt of [false, true]) {
        it(corrupt ? 'validates all targets before modifying any file' : 'patches both installed/generated files and survives repeated prepare', function() {
            const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-bluetooth-patch-'));
            const files = [];
            try {
                for (const base of ['plugins/cordova-plugin-bluetooth-serial/src/android/com/megster/cordova',
                    'platforms/android/app/src/main/java/com/megster/cordova']) {
                    fs.mkdirSync(path.join(root, base), { recursive: true });
                    for (const [file, source] of [['BluetoothSerial.java', serialSource], ['BluetoothSerialService.java', serviceSource]]) {
                        const target = path.join(root, base, file);
                        fs.writeFileSync(target, source); files.push(target);
                    }
                }
                const context = { opts: { platforms: ['android'], projectRoot: root } };
                const manifestFile = path.join(root, 'platforms/android/app/src/main/AndroidManifest.xml');
                fs.writeFileSync(manifestFile, '<manifest xmlns:android="http://schemas.android.com/apk/res/android">' +
                    '<uses-permission android:name="android.permission.BLUETOOTH" /></manifest>');
                if (corrupt) {
                    fs.writeFileSync(files[3], 'incompatible source');
                    assert.throws(() => hook(context), /expected block not found/);
                    assert.strictEqual(fs.readFileSync(files[0], 'utf8'), serialSource);
                    assert.strictEqual(fs.readFileSync(files[1], 'utf8'), serviceSource);
                } else {
                    hook(context);
                    const first = files.map(file => fs.readFileSync(file, 'utf8'));
                    assert.strictEqual(first[0], first[2]); assert.strictEqual(first[1], first[3]);
                    assert.ok(first[0].includes('synchronized (subscriptionLock)'));
                    hook(context);
                    assert.deepStrictEqual(files.map(file => fs.readFileSync(file, 'utf8')), first);
                    hook({ opts: { platforms: ['browser'], projectRoot: root } });
                    assert.deepStrictEqual(files.map(file => fs.readFileSync(file, 'utf8')), first);
                }
            } finally { fs.rmSync(root, { recursive: true, force: true }); }
        });
    }

    for (const maxSdk of [undefined, '30']) {
        it(`normalizes the legacy Bluetooth permission from an ${maxSdk ? 'API 30' : 'uncapped'} plugin manifest`, function() {
            const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-bluetooth-manifest-'));
            try {
                for (const base of ['plugins/cordova-plugin-bluetooth-serial/src/android/com/megster/cordova',
                    'platforms/android/app/src/main/java/com/megster/cordova']) {
                    fs.mkdirSync(path.join(root, base), { recursive: true });
                    fs.writeFileSync(path.join(root, base, 'BluetoothSerial.java'), serialSource);
                    fs.writeFileSync(path.join(root, base, 'BluetoothSerialService.java'), serviceSource);
                }
                const file = path.join(root, 'platforms/android/app/src/main/AndroidManifest.xml');
                const legacyAttributes = maxSdk ? ` android:maxSdkVersion="${maxSdk}"` : '';
                fs.writeFileSync(file, `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
                    <uses-permission android:name="android.permission.BLUETOOTH"${legacyAttributes} />
                    <uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />
                    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
                    <uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />
                </manifest>`);
                const context = { opts: { platforms: ['android'], projectRoot: root } };
                const original = xmlHelpers.parseElementtreeSync(file);
                hook(context);
                const prepared = xmlHelpers.parseElementtreeSync(file);
                assert.deepStrictEqual(prepared.findall('uses-permission').map(permission => permission.attrib), [
                    { 'android:name': 'android.permission.BLUETOOTH', 'android:maxSdkVersion': '32' },
                    { 'android:name': 'android.permission.BLUETOOTH_ADMIN', 'android:maxSdkVersion': '30' },
                    { 'android:name': 'android.permission.BLUETOOTH_CONNECT' },
                    { 'android:name': 'android.permission.BLUETOOTH_SCAN', 'android:usesPermissionFlags': 'neverForLocation' }
                ]);

                const first = fs.readFileSync(file, 'utf8');
                xmlHelpers.graftXML(prepared, original.findall('uses-permission'), '/manifest');
                assert.strictEqual(prepared.findall('uses-permission').length, 5);
                fs.writeFileSync(file, prepared.write({ indent: 4 }) + '\n');
                hook(context);
                assert.strictEqual(fs.readFileSync(file, 'utf8'), first);
            } finally { fs.rmSync(root, { recursive: true, force: true }); }
        });
    }
});

describe('Patched Java subscription behavior', function() {
    this.timeout(15000);
    let root;
    before(function() {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-bluetooth-native-'));
        const file = path.join(root, 'BluetoothCleanupHarness.java');
        fs.writeFileSync(file, nativeHarness(hook.patchBluetoothSerial(serialSource)));
        const compile = spawnSync('javac', ['-d', root, file], { encoding: 'utf8', timeout: 12000 });
        assert.strictEqual(compile.status, 0, compile.error || compile.stderr);
    });
    after(function() { if (root) fs.rmSync(root, { recursive: true, force: true }); });
    const scenarios = {
        empty: 'cleanup before subscription requires neither a radio nor permission',
        denied: 'cleanup bypasses permission prompts while normal subscription retains them',
        guards: 'delivery tolerates missing callbacks, delimiters and raw payloads',
        delivery: 'formatted framing and raw bytes remain unchanged',
        repeated: 'repeated cleanup releases the callback exactly once',
        disconnect: 'cleanup remains safe after disconnection',
        late: 'late data never reaches a released callback',
        resubscribe: 'a new subscription works after cleanup',
        concurrentDelivery: 'delivery and cleanup are serialized',
        concurrentCleanup: 'concurrent cleanup releases the callback once'
    };
    Object.entries(scenarios).forEach(function([scenario, description]) {
        it(description, function() {
            const run = spawnSync('java', ['-cp', root, 'BluetoothCleanupHarness', scenario], { encoding: 'utf8', timeout: 12000 });
            assert.strictEqual(run.status, 0, run.error || run.stderr);
            assert.ok(run.stdout.includes('PASS ' + scenario));
        });
    });
});

describe('Patched Java socket connection', function() {
    this.timeout(15000);
    let root;
    before(function() {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-bluetooth-connect-'));
        const file = path.join(root, 'BluetoothConnectHarness.java');
        fs.writeFileSync(file, nativeHarness.connection(hook.patchBluetoothSerial(serialSource), hook.patchBluetoothSerialService(serviceSource)));
        const compile = spawnSync('javac', ['-d', root, file], { encoding: 'utf8', timeout: 12000 });
        assert.strictEqual(compile.status, 0, compile.error || compile.stderr);
    });
    after(function() { if (root) fs.rmSync(root, { recursive: true, force: true }); });

    [
        ['denied', 'reports a socket permission denial and clears the pending connection'],
        ['fallback', 'still tries the RFCOMM fallback after a socket I/O error']
    ].forEach(function([scenario, description]) {
        it(description, function() {
            const run = spawnSync('java', ['-cp', root, 'BluetoothConnectHarness', scenario], { encoding: 'utf8', timeout: 12000 });
            assert.strictEqual(run.status, 0, run.error || run.stderr);
        });
    });
});
