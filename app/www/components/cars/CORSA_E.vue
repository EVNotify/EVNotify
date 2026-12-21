<template></template>
<script>
    import eventBus from './../modules/event.vue';
    import storage from './../modules/storage.vue';

    // Select fixed CAN protocol 6 without saving it. The single-frame
    // response needs no automatic CAN flow-control transmissions.
    const setupCommands = [
        'ATWS', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATD0', 'ATM0', 'ATTP6',
        'ATAT1', 'ATCAF1', 'ATCFC0', 'ATSH6B4', 'ATCRA694'
    ];
    // The trailing 1 tells the ELM327 to expect one response to DID D410.
    const socCommand = '22D4101';
    const pollInterval = 2000;
    const promptTimeout = 5000;

    export default {
        data() {
            return {
                setupIndex: 0,
                pollingSession: 0,
                pollTimer: null,
                awaitingPrompt: false
            };
        },
        methods: {
            getCurrentCommand() {
                return socCommand;
            },
            init() {
                this.stopPolling();
                this.setupIndex = 0;
                const session = this.pollingSession;

                bluetoothSerial.unsubscribe();
                bluetoothSerial.subscribe('>', data => {
                    if (session === this.pollingSession && this.awaitingPrompt) this.handlePrompt(data);
                }, error => {
                    if (session === this.pollingSession) this.failPolling(error);
                });
                this.sendCommand(setupCommands[0]);
            },
            sendCommand(command) {
                this.awaitingPrompt = true;
                const session = this.pollingSession;
                const timeout = setTimeout(() => {
                    if (session === this.pollingSession) this.failPolling(command + ': ELM327 prompt timeout');
                }, promptTimeout);
                this.pollTimer = timeout;
                bluetoothSerial.write(command + '\r', undefined, error => {
                    if (session === this.pollingSession && this.pollTimer === timeout) this.failPolling(error);
                });
            },
            handlePrompt(data) {
                clearTimeout(this.pollTimer);
                this.pollTimer = null;
                this.awaitingPrompt = false;

                const response = data.replace(/[\s>]/g, '').toUpperCase();
                if (/ERROR|STOPPED|UNABLETOCONNECT|BUFFERFULL|\?/.test(response)) {
                    return this.failPolling(data);
                }

                if (this.setupIndex < setupCommands.length) {
                    // The warm reset returns a version banner. Subsequent AT commands return OK.
                    const acknowledged = this.setupIndex === 0
                        ? /ELM327|OBDLINK|STN\d{4}/.test(response)
                        : /(?:^|[\r\n])\s*OK\s*>?$/.test(data.trim().toUpperCase());
                    if (!acknowledged) return this.failPolling(data);
                    this.setupIndex++;
                    this.sendCommand(setupCommands[this.setupIndex] || socCommand);
                    return;
                }

                if (DEBUG) Vue.http.post(RESTURL + 'debug', {
                    data: socCommand + ': ' + response,
                    akey: storage.getValue('akey')
                });

                const session = this.pollingSession;
                eventBus.$emit('obd2Data', this.parseData(data));
                if (session !== this.pollingSession) return;
                this.pollTimer = setTimeout(() => {
                    if (session === this.pollingSession) this.sendCommand(socCommand);
                }, pollInterval);
            },
            parseData(data) {
                if (typeof data !== 'string') return {};

                for (const line of data.split(/[\r\n>]+/)) {
                    const frame = line.replace(/[ \t]/g, '').toUpperCase();
                    // 694 is the BMS reply ID. 05 gives the ISO-TP payload length,
                    // followed by the positive UDS reply, DID and two SoC bytes.
                    const match = /^6940562D410([0-9A-F]{4})(?:[0-9A-F]{2}){0,2}$/.exec(frame);
                    if (!match) continue;

                    const soc = parseInt(match[1], 16) / 512;
                    return soc <= 100 ? { SOC_DISPLAY: soc.toFixed(2) } : {};
                }
                return {};
            },
            getBaseData() {
                return {};
            },
            failPolling(error) {
                this.stopPolling();
                eventBus.$emit('obd2Error', error);
            },
            stopPolling() {
                this.pollingSession++;
                clearTimeout(this.pollTimer);
                this.pollTimer = null;
                this.awaitingPrompt = false;
            },
            standbyMode() {
                this.stopPolling();
                const session = this.pollingSession;
                bluetoothSerial.unsubscribe();
                const emitStandby = error => {
                    if (session === this.pollingSession) eventBus.$emit('standby', error);
                };
                bluetoothSerial.write('ATLP\r', () => emitStandby(), emitStandby);
            }
        },
        beforeDestroy() {
            this.stopPolling();
        }
    };
</script>
