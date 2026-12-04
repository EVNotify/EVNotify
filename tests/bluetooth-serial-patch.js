const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const hook = require('../app/scripts/patch-bluetooth-serial');
const nativeHarness = require('./helpers/native-bluetooth');
const sourceRoot = path.resolve(__dirname, '../app/node_modules/cordova-plugin-bluetooth-serial/src/android/com/megster/cordova');
const serialSource = fs.readFileSync(path.join(sourceRoot, 'BluetoothSerial.java'), 'utf8');
const serviceSource = fs.readFileSync(path.join(sourceRoot, 'BluetoothSerialService.java'), 'utf8');

describe('Bluetooth serial native cleanup patch', function() {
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
    for (const [scenario, description] of Object.entries(scenarios)) {
        it(description, function() {
            const run = spawnSync('java', ['-cp', root, 'BluetoothCleanupHarness', scenario], { encoding: 'utf8', timeout: 12000 });
            assert.strictEqual(run.status, 0, run.error || run.stderr);
            assert.ok(run.stdout.includes('PASS ' + scenario));
        });
    }
});
