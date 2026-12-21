const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const hook = require('../app/scripts/patch-android-background-mode');

describe('Native SOC notification lifecycle', function() {
    this.timeout(30000);
    let root;
    before(function() {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-notification-native-'));
        const source = hook.patchForegroundService(fs.readFileSync(path.resolve(__dirname,
            '../app/node_modules/cordova-plugin-background-mode/src/android/ForegroundService.java'), 'utf8'));
        const fields = source.slice(source.indexOf('    // Fixed ID'), source.indexOf('    /**\n     * Allow clients'));
        const methods = ['private void keepAwake()', 'private void sleepWell()', 'public void onDestroy()',
            'protected void updateNotification (JSONObject settings)', 'private Notification makeNotification (JSONObject settings)'
        ].map(signature => {
            const start = source.indexOf('    ' + signature);
            assert.ok(start !== -1, signature);
            return source.slice(start, source.indexOf('\n    }', start) + 6);
        }).join('\n\n');
        const template = fs.readFileSync(path.join(__dirname, 'fixtures/ForegroundNotificationHarness.java'), 'utf8');
        const file = path.join(root, 'ForegroundNotificationHarness.java');
        fs.writeFileSync(file, template.replace('/* PLUGIN_FIELDS */', fields).replace('/* PLUGIN_METHODS */', methods));
        const stub = path.join(__dirname, 'fixtures', 'StubService.java');
        const result = spawnSync('javac', ['-d', root, file, stub], { encoding: 'utf8', timeout: 25000 });
        assert.strictEqual(result.status, 0, result.error || result.stderr);
    });
    after(function() { if (root) fs.rmSync(root, { recursive: true, force: true }); });
    [24, 26, 36].forEach(function(api) {
        it('stays silent, updates one notification and ignores callbacks after shutdown on API ' + api, function() {
            const result = spawnSync('java', ['-cp', root, 'ForegroundNotificationHarness', String(api)],
                { encoding: 'utf8', timeout: 15000 });
            assert.strictEqual(result.status, 0, result.error || result.stderr);
            assert.ok(result.stdout.includes('PASS API ' + api));
        });
    });
});
