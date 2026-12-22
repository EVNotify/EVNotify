const assert = require('assert');
const load = require('./helpers/load-script');

const releaseApproval = load('app/www/js/audi-etron-approval.js');
const benchApproval = { variant: 'Bench simulator', adapterModel: 'Simulated adapter', adapterBanner: 'ELM327 v2.2' };
const setup = [
    'ATWS', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATD0', 'ATM0', 'ATTP6',
    'ATDPN', 'ATAT1', 'ATCAF1', 'ATCFC0', 'ATSH7E0', 'ATCRA7E8'
];
const read = '2208D21';
// Published OBDb 2022 capture, CC BY-SA 4.0:
// https://github.com/OBDb/Audi-e-tron/blob/1dfc155cb107ece88b8ee7408fb0307436311baf/tests/test_cases/2022/commands/7E0.7E8.2208D2.yaml
const sample = '7E8076208D208000800';

function fixture(approval = benchApproval) {
    const calls = [];
    const writes = [];
    const events = [];
    const listeners = new Map();
    const timers = new Map();
    const document = {
        visibilityState: 'visible',
        addEventListener: (event, fn) => listeners.set(event, fn),
        removeEventListener: (event, fn) => { if (listeners.get(event) === fn) listeners.delete(event); }
    };
    let response, subscribeError, permission, connect, linkError, clear, disconnect, disconnectError;
    let time = 0;
    let timerId = 0;
    const definition = load('app/www/components/cars/AUDI_ETRON_2022.vue', {
        audiEtronApproval: approval, document,
        native: { requestBluetoothPermissions(success) { calls.push('permission'); permission = success; } },
        bluetoothSerial: {
            connect(device, success, failure) { calls.push(device); connect = success; linkError = failure; },
            clear(success) { calls.push('clear'); clear = success; },
            subscribe(delimiter, success, failure) {
                assert.strictEqual(delimiter, '>');
                response = success;
                subscribeError = failure;
            },
            unsubscribe() { calls.push('unsubscribe'); },
            disconnect(success, failure) { calls.push('disconnect'); disconnect = success; disconnectError = failure; },
            write(command, success, failure) { writes.push({ command, failure }); }
        },
        setTimeout(fn, delay) { timers.set(++timerId, { fn, due: time + delay }); return timerId; },
        clearTimeout: id => timers.delete(id)
    });
    const car = Object.assign(definition.data(), { $emit: (event, value) => events.push([event, value]) });
    for (const [name, method] of Object.entries(definition.methods)) car[name] = method.bind(car);
    return {
        car, calls, document, listeners, events, writes, bluetoothConnection: definition.bluetoothConnection,
        commands: () => writes.map(({ command }) => command.trim()),
        grant: () => permission(), connect: () => connect(), clear: () => clear(), disconnected: () => disconnect(),
        disconnectError: () => disconnectError(), linkError: () => linkError(), subscribeError: () => subscribeError(),
        respond: data => response(data), subscription: () => response,
        destroy: () => definition.beforeDestroy.call(car),
        advance(ms) {
            const until = time + ms;
            for (const [id, timer] of timers) {
                if (timer.due > until) continue;
                time = timer.due;
                timers.delete(id);
                timer.fn();
            }
            time = until;
        },
        startSetup() { car.start('paired-adapter'); permission(); connect(); clear(); },
        finishSetup() {
            this.startSetup();
            for (const command of setup) {
                assert.strictEqual(writes.at(-1).command, command + '\r');
                const reply = command === 'ATWS' ? 'ATWS\rELM327 v2.2' :
                    command === 'ATE0' ? 'ATE0\rOK' : command === 'ATDPN' ? '6' : 'OK';
                response(reply + '\r>');
            }
        }
    };
}

describe('2022 Audi e-tron polling', function() {
    it('ships without approval and sends no adapter traffic without it', function() {
        assert.strictEqual(releaseApproval, null);
        const f = fixture(releaseApproval);
        f.car.start('paired-adapter');
        assert.deepStrictEqual(f.calls, []);
        assert.deepStrictEqual(f.writes, []);
    });

    it('sends only the configured adapter commands and rate-limits the SoC read', function() {
        const f = fixture();
        f.finishSetup();
        assert.deepStrictEqual(f.commands(), [...setup, read]);
        f.respond(sample + '>');
        assert.deepStrictEqual(f.events.at(-1), ['soc', '20.48']);
        f.advance(9999);
        assert.strictEqual(f.writes.length, setup.length + 1);
        f.advance(1);
        assert.deepStrictEqual(f.commands(), [...setup, read, read]);
        f.respond('7e8 07 62 08 d2 00 00 00 00\r>');
        assert.deepStrictEqual(f.events.at(-1), ['soc', '0.00']);
        f.advance(10000);
        f.respond('7E8076208D227102710>');
        assert.deepStrictEqual(f.events.at(-1), ['soc', '100.00']);
    });

    it('stops without a read when the firmware or fixed CAN protocol differs', function() {
        const wrongFirmware = fixture();
        wrongFirmware.startSetup();
        wrongFirmware.respond('ELM327 v1.5>');
        assert.deepStrictEqual(wrongFirmware.commands(), ['ATWS']);
        assert.deepStrictEqual(wrongFirmware.calls.slice(-2), ['unsubscribe', 'disconnect']);

        const wrongProtocol = fixture();
        wrongProtocol.startSetup();
        wrongProtocol.respond('ELM327 v2.2>');
        for (const command of setup.slice(1, 8)) {
            assert.strictEqual(wrongProtocol.commands().at(-1), command);
            wrongProtocol.respond('OK>');
        }
        wrongProtocol.respond('A6>');
        assert.deepStrictEqual(wrongProtocol.commands(), setup.slice(0, 9));
        assert.strictEqual(wrongProtocol.events.at(-1)[0], 'monitoring-error');
    });

    it('stops on the first invalid frame without publishing or retrying', function() {
        for (const invalid of ['7E9076208D208000800>', '7E8076208D108000800>', '7E8056208D20800>',
            '7E8076208D227112710>', '7E8037F2231>', 'NO DATA>', 'CAN ERROR>', 'SEARCHING...\r' + sample + '>',
            sample + '\r' + sample + '>', sample.slice(0, -1) + '>']) {
            const f = fixture();
            f.finishSetup();
            f.respond(invalid);
            f.disconnected();
            f.advance(60000);
            assert.deepStrictEqual(f.commands(), [...setup, read], invalid);
            assert.ok(f.events.some(([event]) => event === 'monitoring-error'), invalid);
            assert.ok(!f.events.some(([event]) => event === 'soc'), invalid);
        }
    });

    it('requires a new start after timeout, write failure, subscription failure or disconnect', function() {
        for (const fail of [f => f.advance(5000), f => f.writes.at(-1).failure(), f => f.subscribeError(), f => f.linkError()]) {
            const f = fixture();
            f.finishSetup();
            fail(f);
            assert.strictEqual(f.car.state, 'stopping');
            f.car.start('paired-adapter');
            f.disconnected();
            f.advance(60000);
            assert.deepStrictEqual(f.commands(), [...setup, read]);
            assert.strictEqual(f.car.state, 'idle');
            f.startSetup();
            assert.strictEqual(f.commands().at(-1), 'ATWS');
        }
    });

    it('leaves the session blocked when Bluetooth teardown fails', function() {
        const f = fixture();
        f.finishSetup();
        f.car.stopPolling();
        f.disconnectError();
        f.car.start('paired-adapter');
        f.advance(60000);
        assert.strictEqual(f.car.state, 'blocked');
        assert.deepStrictEqual(f.commands(), [...setup, read]);
    });

    it('cancels work on pause, visibility loss, stop or destruction and ignores callbacks from the old session', function() {
        for (const stop of [f => f.listeners.get('pause')(), f => {
            f.document.visibilityState = 'hidden';
            f.listeners.get('visibilitychange')();
        }, f => f.car.stopPolling(), f => f.destroy()]) {
            const f = fixture();
            f.finishSetup();
            f.respond(sample + '>');
            const staleResponse = f.subscription();
            stop(f);
            assert.strictEqual(f.bluetoothConnection.state, 'stopping');
            f.disconnected();
            assert.strictEqual(f.bluetoothConnection.state, 'idle');
            f.document.visibilityState = 'visible';
            staleResponse(sample + '>');
            f.advance(60000);
            assert.deepStrictEqual(f.commands(), [...setup, read]);
            assert.strictEqual(f.events.filter(([event]) => event === 'soc').length, 1);
            assert.strictEqual(f.listeners.size, 0);
        }
    });

    it('ignores late permission, connect and buffer-clear callbacks after stopping', function() {
        const permission = fixture();
        permission.car.start('paired-adapter');
        permission.car.stopPolling();
        permission.grant();
        assert.deepStrictEqual(permission.calls, ['permission']);

        const connection = fixture();
        connection.car.start('paired-adapter');
        connection.grant();
        connection.car.stopPolling();
        connection.connect();
        assert.ok(!connection.calls.includes('clear'));

        const buffer = fixture();
        buffer.car.start('paired-adapter');
        buffer.grant();
        buffer.connect();
        buffer.car.stopPolling();
        buffer.clear();
        assert.deepStrictEqual(buffer.writes, []);
    });
});
