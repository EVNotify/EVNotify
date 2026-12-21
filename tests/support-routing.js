const assert = require('assert');
const fixture = require('./helpers/dom-monitoring');

describe('Support navigation', function() {
    let f;

    afterEach(function() {
        if (!f) return;
        const errors = f.errors;
        f.destroy();
        f = null;
        assert.deepStrictEqual(errors, [], 'Vue runtime error');
    });

    it('opens from the status toolbar while the dashboard keeps monitoring', async function() {
        f = await fixture('/dashboard', { debug: false });
        const dashboard = f.find('DashboardPage');
        f.startCar();
        const intervals = f.timers.intervals();
        const button = f.window.document.querySelector('[aria-label="Support EVNotify"]');
        button.click();
        await f.nextTick();

        assert.strictEqual(f.router.currentRoute.path, '/support');
        assert.strictEqual(f.find('DashboardPage'), dashboard);
        assert.strictEqual(dashboard.$el.style.display, 'none');
        assert.strictEqual(f.timers.intervals(), intervals);
        assert.strictEqual(f.subscriptions(), 1);
        assert.ok(f.window.document.querySelector('main').textContent.includes('Google Play'));
        f.batteryReply();
        f.timers.tick(10000);
        assert.ok(f.requests.some(request => request.endpoint === 'soc'));
        assert.ok(!f.monitoring.includes(false));

        f.window.document.querySelector('[aria-label="Back"]').click();
        await f.nextTick();
        assert.strictEqual(f.router.currentRoute.path, '/dashboard');
        assert.strictEqual(f.find('DashboardPage'), dashboard);
        assert.strictEqual(f.destroyed(), 0);
    });

    it('uses Android Back to return to the debug screen or fall back from a direct link', async function() {
        f = await fixture('/debugdata');
        const dashboard = f.find('DashboardPage');
        f.window.document.querySelector('[aria-label="Support EVNotify"]').click();
        await f.nextTick();
        assert.strictEqual(f.router.currentRoute.path, '/support');

        let prevented = false;
        f.eventBus.$emit('backbuttonPressed', { preventDefault() { prevented = true; } });
        await f.nextTick();
        assert.ok(prevented);
        assert.strictEqual(f.router.currentRoute.path, '/debugdata');
        assert.strictEqual(f.find('DashboardPage'), dashboard);

        f.destroy();
        f = await fixture('/support');
        f.eventBus.$emit('backbuttonPressed', { preventDefault() {} });
        await f.nextTick();
        assert.strictEqual(f.router.currentRoute.path, '/dashboard');
    });
});
