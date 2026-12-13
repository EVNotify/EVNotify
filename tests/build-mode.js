const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const load = require('./helpers/load-script');
const hook = require('../app/scripts/write-build-info');

describe('Dashboard debug build metadata', function() {
    let root;
    let target;
    beforeEach(function() {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'evnotify-build-info-'));
        target = path.join(root, 'platforms/android/app/src/main/assets/www/js/build-info.js');
        fs.mkdirSync(path.dirname(target), { recursive: true });
    });
    afterEach(function() { fs.rmSync(root, { recursive: true, force: true }); });

    function compile(options) {
        hook({ opts: { projectRoot: root, platforms: ['android'], options } });
        const window = {};
        vm.runInNewContext(fs.readFileSync(target, 'utf8'), { window });
        return load('app/www/js/build-mode.js', { window })();
    }

    it('matches Android default, explicit debug and release builds across repeated compilations', function() {
        assert.strictEqual(compile(), true);
        assert.strictEqual(compile({ debug: true }), true);
        assert.strictEqual(compile({ release: true }), false);
        assert.strictEqual(compile({ debug: true }), true);
        assert.strictEqual(compile({ release: true }), false);
    });

    it('leaves browser builds and the disabled shared source alone', function() {
        const source = path.resolve(__dirname, '../app/www/js/build-info.js');
        const before = fs.readFileSync(source, 'utf8');
        hook({ opts: { projectRoot: root, platforms: ['browser'], options: { debug: true } } });
        assert.strictEqual(fs.existsSync(target), false);
        compile({ debug: true });
        assert.strictEqual(fs.readFileSync(source, 'utf8'), before);
        const window = {};
        vm.runInNewContext(before, { window });
        assert.strictEqual(load('app/www/js/build-mode.js', { window })(), false);
    });

    it('fails compilation when it cannot write the Android assets', function() {
        fs.rmSync(path.dirname(target), { recursive: true, force: true });
        assert.throws(() => compile({ release: true }), /ENOENT/);
    });

    it('requires an explicit boolean debug flag and ignores the legacy DEBUG setting', function() {
        assert.strictEqual(load('app/www/js/build-mode.js')(), false);
        for (const metadata of [undefined, null, {}, { debug: false }, { debug: 'true' }]) {
            assert.strictEqual(load('app/www/js/build-mode.js', {
                window: { EVNOTIFY_BUILD: metadata, DEBUG: true }, DEBUG: true
            })(), false);
        }
        assert.strictEqual(load('app/www/js/build-mode.js', {
            window: { EVNOTIFY_BUILD: { debug: true } }, DEBUG: false
        })(), true);
    });

    it('registers the compile hook and loads build metadata before the bundle', function() {
        const config = fs.readFileSync(path.resolve(__dirname, '../app/config.xml'), 'utf8');
        assert.ok(config.includes('<hook src="scripts/write-build-info.js" type="before_compile" />'));
        const html = fs.readFileSync(path.resolve(__dirname, '../app/www/index.html'), 'utf8');
        const metadata = html.indexOf('src="js/build-info.js"');
        assert.ok(metadata !== -1 && metadata < html.indexOf('src="js/bundle.js"'));
    });
});
