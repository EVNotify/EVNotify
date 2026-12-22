<template></template>
<script>
    import native from './../modules/native.vue';
    import audiEtronApproval from './../../js/audi-etron-approval.js';

    const setupCommands = [
        'ATWS', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATD0', 'ATM0', 'ATTP6',
        'ATDPN', 'ATAT1', 'ATCAF1', 'ATCFC0', 'ATSH7E0', 'ATCRA7E8'
    ];
    const socCommand = '2208D21';
    const commandTimeout = 5000;
    const pollInterval = 10000;
    // Keep ownership until the native disconnect finishes, even across dashboard instances.
    const bluetoothConnection = { state: 'idle' };

    export default {
        bluetoothConnection,
        data() {
            return {
                state: 'idle',
                session: 0,
                timer: null,
                setupIndex: 0,
                awaitingPrompt: false,
                connecting: false,
                connected: false
            };
        },
        methods: {
            start(device) {
                if (!audiEtronApproval || !audiEtronApproval.adapterBanner || !device ||
                    this.state !== 'idle' || document.visibilityState === 'hidden') return;
                if (bluetoothConnection.state === 'blocked') {
                    this.setState('blocked');
                    return this.$emit('monitoring-error', 'AUDI_ETRON_RESTART_APP');
                }
                if (bluetoothConnection.state !== 'idle') return;

                const session = ++this.session;
                this.setupIndex = 0;
                this.setState('active');
                document.addEventListener('pause', this.stopPolling);
                document.addEventListener('visibilitychange', this.onVisibilityChange);

                native.requestBluetoothPermissions(() => {
                    if (session !== this.session) return;
                    if (document.visibilityState === 'hidden') return this.stopPolling();
                    if (bluetoothConnection.state !== 'idle') return this.fail(session, 'AUDI_ETRON_RESTART_APP');
                    bluetoothConnection.state = 'active';
                    this.connecting = true;
                    this.timer = setTimeout(() => this.fail(session, 'BLUETOOTH_CONNECT_ERROR'), 10000);
                    bluetoothSerial.connect(device, () => {
                        if (session !== this.session || this.connected) return;
                        this.connected = true;
                        bluetoothSerial.clear(() => {
                            if (session !== this.session) return;
                            bluetoothSerial.subscribe('>', data => this.handlePrompt(session, data),
                                () => this.fail(session, 'AUDI_ETRON_READ_ERROR'));
                            this.sendNext(session);
                        }, () => this.fail(session, 'AUDI_ETRON_READ_ERROR'));
                    }, () => this.fail(session, 'BLUETOOTH_CONNECT_ERROR'));
                }, () => this.fail(session, 'BLUETOOTH_PERMISSION_REQUIRED'));
            },
            sendNext(session) {
                if (session !== this.session) return;
                if (document.visibilityState === 'hidden') return this.stopPolling();

                clearTimeout(this.timer);
                this.awaitingPrompt = true;
                this.timer = setTimeout(() => this.fail(session, 'AUDI_ETRON_READ_ERROR'), commandTimeout);
                const command = setupCommands[this.setupIndex] || socCommand;
                bluetoothSerial.write(command + '\r', undefined, () => this.fail(session, 'AUDI_ETRON_READ_ERROR'));
            },
            handlePrompt(session, data) {
                if (session !== this.session) return;
                if (document.visibilityState === 'hidden') return this.stopPolling();
                if (!this.awaitingPrompt || typeof data !== 'string') return this.fail(session, 'AUDI_ETRON_READ_ERROR');

                clearTimeout(this.timer);
                this.timer = null;
                this.awaitingPrompt = false;

                const command = setupCommands[this.setupIndex];
                if (command) {
                    const lines = data.replace(/>\s*$/, '').split(/[\r\n]+/).map(line => line.trim()).filter(Boolean);
                    if ((command === 'ATWS' || command === 'ATE0') && lines[0] === command) lines.shift();
                    const expected = command === 'ATWS' ? audiEtronApproval.adapterBanner : command === 'ATDPN' ? '6' : 'OK';
                    if (lines.length !== 1 || lines[0] !== expected) return this.fail(session, 'AUDI_ETRON_READ_ERROR');
                    this.setupIndex++;
                    this.sendNext(session);
                    return;
                }

                const parsed = this.parseData(data);
                if (parsed.SOC_DISPLAY == null) return this.fail(session, 'AUDI_ETRON_READ_ERROR');
                this.$emit('soc', parsed.SOC_DISPLAY);
                if (session === this.session) this.timer = setTimeout(() => this.sendNext(session), pollInterval);
            },
            parseData(data) {
                if (typeof data !== 'string') return {};
                // One 8-byte ISO-TP single frame. The first 16-bit value is dashboard SoC.
                const match = /^7E8076208D2([0-9A-F]{4})[0-9A-F]{4}$/.exec(
                    data.replace(/>\s*$/, '').trim().replace(/[ \t]/g, '').toUpperCase());
                if (!match) return {};
                const soc = parseInt(match[1], 16) / 100;
                return soc <= 100 ? { SOC_DISPLAY: soc.toFixed(2) } : {};
            },
            getCurrentCommand() {
                return socCommand;
            },
            onVisibilityChange() {
                if (document.visibilityState === 'hidden') this.stopPolling();
            },
            setState(state) {
                this.state = state;
                this.$emit('state', state);
            },
            fail(session, message) {
                if (session !== this.session) return;
                this.stopPolling();
                this.$emit('monitoring-error', message);
            },
            stopPolling() {
                if (this.state !== 'active') return;
                const session = ++this.session;
                clearTimeout(this.timer);
                this.timer = null;
                this.awaitingPrompt = false;
                document.removeEventListener('pause', this.stopPolling);
                document.removeEventListener('visibilitychange', this.onVisibilityChange);

                if (!this.connecting) return this.setState('idle');
                this.connecting = this.connected = false;
                bluetoothConnection.state = 'stopping';
                this.setState('stopping');
                bluetoothSerial.unsubscribe();
                bluetoothSerial.disconnect(() => {
                    bluetoothConnection.state = 'idle';
                    if (session === this.session) this.setState('idle');
                }, () => {
                    bluetoothConnection.state = 'blocked';
                    if (session !== this.session) return;
                    this.setState('blocked');
                    this.$emit('monitoring-error', 'AUDI_ETRON_RESTART_APP');
                });
            }
        },
        beforeDestroy() {
            this.stopPolling();
            this.session++;
        }
    };
</script>
