const assert = require('assert');
const load = require('./helpers/load-script');

function fixture() {
    let response;
    let nextTimer = 0;
    const timers = new Map();
    const writes = [];
    const writeCallbacks = [];
    const events = [];
    const definition = load('app/www/components/cars/IONIQ_BEV.vue', {
        DEBUG: false,
        eventBus: { $emit: (...args) => events.push(args), $off() { throw new Error('Removed shared listeners'); } },
        helper: { parseSigned: (value, radix) => parseInt(value, radix) },
        setTimeout: fn => { timers.set(++nextTimer, fn); return nextTimer; },
        clearTimeout: id => timers.delete(id),
        bluetoothSerial: {
            unsubscribe() {},
            subscribe: (_, fn) => { response = fn; },
            write: (command, success) => { writes.push(command.trim()); if (success) writeCallbacks.push(success); }
        }
    });
    const car = Object.assign(definition.data(), definition.methods);
    return {
        car, writes, timers, events, writeCallbacks,
        respond: data => response(data),
        subscription: () => response,
        handshake() {
            car.init();
            for (let i = 0; i < car.initCMD.length; i++) response('OK>');
        },
        flush() {
            while (writeCallbacks.length || timers.size) {
                while (writeCallbacks.length) writeCallbacks.shift()();
                if (timers.size) {
                    const [id, fn] = timers.entries().next().value;
                    timers.delete(id);
                    fn();
                }
            }
        },
        destroy: () => definition.beforeDestroy.call(car)
    };
}

function batteryReply(max = 'C8', min = 'C7') {
    // PID 2101: X = max voltage, Y = max cell number, Z = min voltage,
    // AA = min cell number. Deliberately use distinct cell-number bytes.
    return ['7EC2164000000000000', '7EC22000FA014140000',
        '7EC230000000014' + max + '01', '7EC24' + min + '020003780000',
        '7EC2500000000000001', '7EC2600000100000001'].join('');
}

describe('IONIQ BEV polling recovery', function() {
    it('initializes from ATD and polls SOC, battery data and odometer', function() {
        const f = fixture();
        f.handshake();
        f.flush();
        assert.deepStrictEqual(f.writes.slice(0, 10), Array.from(f.car.initCMD));
        assert.deepStrictEqual(f.writes.slice(10), ['ATSH7E4', 'ATCRA7EC', '2105']);
        f.respond('OK>'); f.respond('OK>');
        f.respond('7EC2403E800000000647EC2500000000000000>');
        f.flush();
        assert.strictEqual(f.writes[f.writes.length - 1], '2101');
        f.respond('OK>'); f.respond('OK>'); f.respond(batteryReply());
        f.flush();
        assert.deepStrictEqual(f.writes.slice(-3), ['ATSH7C6', 'ATCRA7CE', '22B002']);
    });

    it('restarts from ATD after an adapter error, including during setup', function() {
        const f = fixture();
        f.handshake();
        f.respond('CANERROR>');
        assert.strictEqual(f.events[0][0], 'obd2Error');
        assert.strictEqual(f.car.offset, 0);
        f.car.init();
        assert.strictEqual(f.writes[f.writes.length - 1], 'ATD');
        assert.ok(!f.writes.includes('undefined'));
    });

    it('discards setup state, old subscription responses and delayed write callbacks on reconnect', function() {
        const f = fixture();
        f.handshake();
        const oldResponse = f.subscription();
        assert.strictEqual(f.car.pendingSetupResponses, 2);
        f.car.init();
        const count = f.writes.length;
        oldResponse('OK>');
        f.flush();
        assert.strictEqual(f.writes.length, count);
        assert.strictEqual(f.car.pendingSetupResponses, 0);
        assert.strictEqual(f.car.initFinished, false);
        f.respond('OK>');
        assert.strictEqual(f.writes[f.writes.length - 1], 'ATZ');
    });

    it('cancels a scheduled data request on reconnect', function() {
        const f = fixture();
        f.handshake();
        // Advance the two setup callbacks, leaving the data request timer pending.
        for (let i = 0; i < 2; i++) {
            f.writeCallbacks.shift()();
            const [id, fn] = f.timers.entries().next().value;
            f.timers.delete(id); fn();
        }
        assert.strictEqual(f.timers.size, 1);
        f.car.init();
        f.flush();
        assert.strictEqual(f.writes[f.writes.length - 1], 'ATD');
    });

    it('cancels polling in standby and starts cleanly on wakeup initialization', function() {
        const f = fixture();
        f.handshake();
        f.car.standbyMode();
        f.flush();
        assert.strictEqual(f.writes[f.writes.length - 1], 'ATLP');
        f.car.init();
        assert.strictEqual(f.car.inStandbyMode, false);
        assert.strictEqual(f.writes[f.writes.length - 1], 'ATD');
    });

    it('cancels pending work on destruction', function() {
        const f = fixture();
        f.handshake();
        const count = f.writes.length;
        f.destroy(); f.flush();
        assert.strictEqual(f.writes.length, count);
    });
});

describe('IONIQ BEV cell voltages', function() {
    it('decodes voltage bytes rather than cell numbers', function() {
        const f = fixture();
        f.car.currentCommand = 1;
        const parsed = f.car.parseData(batteryReply());
        assert.strictEqual(parsed.BATTERY_CELL_VOLTAGE_MAX, 4);
        assert.strictEqual(parsed.BATTERY_CELL_VOLTAGE_MIN, 3.98);
        assert.ok(Math.abs(parsed.BATTERY_CELL_VOLTAGE_DELTA - 0.02) < 1e-10);
        assert.strictEqual(parsed.BATTERY_FAN_SPEED, 3);
    });

    it('reports zero delta for equal cell voltages', function() {
        const f = fixture();
        f.car.currentCommand = 1;
        assert.strictEqual(f.car.parseData(batteryReply('C8', 'C8')).BATTERY_CELL_VOLTAGE_DELTA, 0);
    });
});
