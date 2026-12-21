const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

describe('Native background WebView lifecycle', function() {
    this.timeout(30000);
    let root;
    before(function() {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-webview-native-'));
        const controller = path.resolve(__dirname, '../app/scripts/native/BackgroundWebViewController.java');
        const harness = path.resolve(__dirname, 'fixtures/BackgroundWebViewHarness.java');
        const result = spawnSync('javac', ['-d', root, controller, harness], { encoding: 'utf8', timeout: 25000 });
        assert.strictEqual(result.status, 0, result.error || result.stderr);
    });
    after(function() { if (root) fs.rmSync(root, { recursive: true, force: true }); });
    const cases = {
        off: 'leaves background-disabled and remote-only WebViews alone',
        lateBinding: 'handles a service that binds after the activity paused',
        latePause: 'resumes timers after Android hides a previously active window',
        screenOff: 'reapplies keepalive on screen-off while already backgrounded',
        resume: 'cancels stale work on resume and restores real visibility',
        disable: 'unregisters and invalidates tasks on disable, and supports re-enable',
        destroy: 'never revives a destroyed WebView',
        coalesce: 'coalesces repeated pause/stop/screen events',
        cycles: 'keeps one receiver across repeated foreground/background cycles'
    };
    Object.entries(cases).forEach(function([scenario, description]) {
        it(description, function() {
            const result = spawnSync('java', ['-cp', root, 'de.appplant.cordova.plugin.background.BackgroundWebViewHarness', scenario],
                { encoding: 'utf8', timeout: 15000 });
            assert.strictEqual(result.status, 0, result.error || result.stderr);
            assert.ok(result.stdout.includes('PASS ' + scenario));
        });
    });
});
