const assert = require('assert');
const load = require('./helpers/load-script');

const setup = [
    'ATWS', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATD0', 'ATM0', 'ATTP6',
    'ATAT1', 'ATCAF1', 'ATCFC0', 'ATSH6B4', 'ATCRA694'
];

// Owner capture: https://www.goingelectric.de/forum/viewtopic.php?p=1514148#p1514148
// 2020 Corsa-e capture samples: https://github.com/OBDb/VauxhallOpel-Corsa-e/commit/361c8038247726d5e66dc94e6bc65b6d127917dd
const captures = [
    ['6940562D4106E3D', '55.12'],
    ['6940562D41028D0', '20.41'],
    ['6940562D410297D', '20.74'],
    ['6940562D4102A6F', '21.22']
];

function fixture() {
    let response, subscribeError;
    let now = 0, nextTimer = 0;
    const timers = new Map();
    const writes = [];
    const events = [];
    const definition = load('app/www/components/cars/CORSA_E.vue', {
        DEBUG: false,
        eventBus: {
            $emit: (name, data) => events.push([name, name === 'obd2Data' ? { ...data } : data])
        },
        setTimeout: (callback, delay) => {
            const id = ++nextTimer;
            timers.set(id, { callback, due: now + delay });
            return id;
        },
        clearTimeout: id => timers.delete(id),
        bluetoothSerial: {
            unsubscribe() {},
            subscribe(delimiter, onResponse, onError) {
                assert.strictEqual(delimiter, '>');
                response = onResponse;
                subscribeError = onError;
            },
            write: (command, success, failure) => writes.push({ command, success, failure })
        }
    });
    const car = Object.assign(definition.data(), definition.methods);
    return {
        car, events, writes,
        commands: () => writes.map(({ command }) => command.trim()),
        respond: data => response(data),
        subscription: () => response,
        subscribeError: () => subscribeError,
        destroy: () => definition.beforeDestroy.call(car),
        advance(ms) {
            const target = now + ms;
            while (true) {
                const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
                if (!next || next[1].due > target) break;
                const [id, timer] = next;
                timers.delete(id);
                now = timer.due;
                timer.callback();
            }
            now = target;
        },
        handshake() {
            car.init();
            response('ATWS\r\rELM327 v1.5\r\r>');
            response('ATE0\rOK\r>');
            for (const command of setup.slice(2)) {
                assert.strictEqual(writes[writes.length - 1].command, command + '\r');
                response('OK\r>');
            }
        }
    };
}

describe('Opel Corsa-e OBD polling', function() {
    it('waits for ELM prompts and transmits only the fixed read-only SoC request to the car', function() {
        const f = fixture();
        f.handshake();
        assert.deepStrictEqual(f.commands(), [...setup, '22D4101']);
        assert.deepStrictEqual(f.events, []);
        for (const [response, soc] of captures) {
            f.respond(response + '\r>');
            assert.deepStrictEqual(f.events.at(-1), ['obd2Data', { SOC_DISPLAY: soc }]);
            const count = f.writes.length;
            f.advance(1999);
            assert.strictEqual(f.writes.length, count);
            f.advance(1);
            assert.strictEqual(f.writes.length, count + 1);
        }
        f.car.standbyMode();
        assert.deepStrictEqual(f.commands(), [...setup, ...captures.map(() => '22D4101'), '22D4101', 'ATLP']);
        assert.ok(f.writes.every(({ command }) => command.endsWith('\r')));
    });

    it('accepts spaced lowercase frames, padding and both ends of the SoC range', function() {
        const f = fixture();
        for (const [response, soc] of [
            ['SEARCHING...\r694 05 62 d4 10 6e 3d 00 ff\r>', '55.12'],
            ['6940562D4100000>', '0.00'],
            ['6940562D410C800>', '100.00']
        ]) {
            assert.deepStrictEqual({ ...f.car.parseData(response) }, { SOC_DISPLAY: soc });
        }
    });

    it('rejects malformed, truncated, out-of-range and unrelated frames', function() {
        const f = fixture();
        for (const response of [
            'OK>', 'NO DATA>', '694037F2231>', '6940562D8106E3D>', '6950562D4106E3D>',
            '6940462D4106E3D>', '6940562D4106E\r3D>', '6940562D4106E3>',
            '6940562D4106E3Dx>', '6940562D410C801>', '6940562D4106E3D000>', '6940562D4106E3D000000>'
        ]) {
            assert.deepStrictEqual({ ...f.car.parseData(response) }, {}, response);
        }
    });

    it('keeps polling after an ECU has no response and resumes when the ECU replies', function() {
        const f = fixture();
        f.handshake();
        f.respond('NO DATA\r>');
        assert.deepStrictEqual(f.events, [['obd2Data', {}]]);
        f.advance(2000);
        f.respond(captures[0][0] + '>');
        assert.deepStrictEqual(f.events[1], ['obd2Data', { SOC_DISPLAY: '55.12' }]);
    });

    it('stops on rejected setup, a missing prompt or an adapter error', function() {
        const f = fixture();
        f.car.init();
        f.respond('ELM327 v2.2\r>');
        f.respond('?\r>');
        assert.strictEqual(f.events[0][0], 'obd2Error');
        assert.deepStrictEqual(f.commands(), setup.slice(0, 2));
        f.advance(10000);
        assert.strictEqual(f.writes.length, 2);

        f.handshake();
        f.advance(5000);
        assert.deepStrictEqual(f.events[1], ['obd2Error', '22D4101: ELM327 prompt timeout']);
        f.respond(captures[0][0] + '>');
        assert.strictEqual(f.events.length, 2);

        f.handshake();
        f.respond('CAN ERROR>');
        assert.deepStrictEqual(f.events[2], ['obd2Error', 'CAN ERROR>']);
        f.advance(10000);
        assert.strictEqual(f.commands().at(-1), '22D4101');
    });

    it('cancels delayed writes and ignores old callbacks on reconnect and standby', function() {
        const f = fixture();
        f.handshake();
        const oldPrompt = f.subscription();
        const oldSubscribeError = f.subscribeError();
        const oldWriteError = f.writes.at(-1).failure;
        f.respond(captures[0][0] + '>');
        f.car.init();
        oldPrompt('OK>');
        oldWriteError('disconnected');
        oldSubscribeError('disconnected');
        f.advance(2000);
        assert.strictEqual(f.commands().at(-1), 'ATWS');
        assert.strictEqual(f.events.length, 1);

        f.respond('ELM327 v1.5>');
        f.car.standbyMode();
        const standbyWrite = f.writes.at(-1);
        f.advance(6000);
        assert.strictEqual(f.commands().at(-1), 'ATLP');
        f.car.init();
        standbyWrite.success();
        assert.strictEqual(f.events.length, 1);
    });

    it('cancels a scheduled poll when destroyed', function() {
        const f = fixture();
        f.handshake();
        f.respond(captures[0][0] + '>');
        const count = f.writes.length;
        f.destroy();
        f.advance(10000);
        assert.strictEqual(f.writes.length, count);
    });
});
