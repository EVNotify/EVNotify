const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const hookFile = path.resolve(__dirname, '../app/scripts/patch-android-splash-theme.js');
const hook = require(hookFile);

describe('Android splash hook', function() {
    let root;
    let themeFile;

    beforeEach(function() {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-splash-test-'));
        themeFile = path.join(root, 'platforms/android/app/src/main/res/values/cdv_themes.xml');
    });
    afterEach(function() { fs.rmSync(root, { recursive: true, force: true }); });

    function runInCordovaProcess(platforms) {
        const code = `require(${JSON.stringify(hookFile)})(${JSON.stringify({ opts: { projectRoot: root, platforms } })});
            process.stdout.write('CORDOVA_CONTINUED');`;
        const result = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
        assert.strictEqual(result.status, 0, result.stderr);
        assert.ok(result.stdout.includes('CORDOVA_CONTINUED'), 'Hook terminated the Cordova process');
    }

    it('lets a browser-only build continue without an Android platform', function() {
        runInCordovaProcess(['browser']);
        assert.ok(!fs.existsSync(path.join(root, 'platforms/android')));
    });

    it('returns normally when an Android theme is absent', function() {
        runInCordovaProcess(['android']);
    });

    it('patches the context project rather than the script location, without changing its appearance on repeat', function() {
        fs.mkdirSync(path.dirname(themeFile), { recursive: true });
        fs.writeFileSync(themeFile, `<resources>
    <style name="Theme.App.SplashScreen" parent="Theme.SplashScreen.IconBackground">
        <item name="windowSplashScreenAnimatedIcon">@drawable/ic_cdv_splashscreen</item>
        <item name="windowSplashScreenBehavior">icon_preferred</item>
        <item name="windowSplashScreenBackground">#00297A</item>
    </style>
</resources>`);
        const context = { opts: { projectRoot: root, platforms: ['android'] } };
        hook(context);
        const patched = fs.readFileSync(themeFile, 'utf8');
        assert.ok(patched.includes('parent="Theme.SplashScreen"'));
        assert.ok(patched.includes('>@mipmap/ic_launcher</item>'));
        assert.ok(patched.includes('>#00297A</item>'));
        assert.ok(!patched.includes('windowSplashScreenBehavior'));
        hook(context);
        assert.strictEqual(fs.readFileSync(themeFile, 'utf8'), patched);
    });

    it('leaves Android files untouched when only the browser is targeted', function() {
        fs.mkdirSync(path.dirname(themeFile), { recursive: true });
        fs.writeFileSync(themeFile, 'browser build must not touch this');
        runInCordovaProcess(['browser']);
        assert.strictEqual(fs.readFileSync(themeFile, 'utf8'), 'browser build must not touch this');
    });
});
