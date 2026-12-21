<template>
    <md-toolbar class="md-primary" :class="{ 'status-toolbar': dashboardPage || debugDataPage }">
        <span class="md-title">EVNotify</span>
        <div class="md-toolbar-section-end" v-if="dashboardPage || debugDataPage">
            <md-button class="md-icon-button" v-if="inStandbyMode" @click="disableStandbyMode()">
                <img src="icons/white/power_off.svg" />
            </md-button>
            <md-button class="md-icon-button" :disabled="!forceSyncModes" @click="switchSyncMode()">
                <img :src="syncModeIcon" />
            </md-button>
            <md-button class="md-icon-button" :disabled="true">
                <img :src="bluetoothIcon" />
            </md-button>
            <md-button class="md-icon-button" :disabled="true">
                <img :src="syncIcon" />
            </md-button>
            <md-button v-if="dashboardPage && debugBuild" class="md-icon-button" @click="openDebugData()">
                <img :src="debugIcon" />
            </md-button>
            <md-button class="md-icon-button" :aria-label="supportLabel" @click="$router.push('/support')">
                <img src="icons/white/gift.svg" alt="" />
            </md-button>
        </div>
        <div class="md-toolbar-section-end" v-if="settingsPage || logPage || debugSettingsPage">
            <md-button class="md-icon-button" @click="emitSave()">
                <img src="icons/white/save.svg" />
            </md-button>
        </div>
        <div class="md-toolbar-section-end" v-if="stationPage">
            <md-button class="md-icon-button">
                <img src="icons/white/favorite_border.svg" />
            </md-button>
            <md-button class="md-icon-button" @click="openInNew()">
                <img src="icons/white/open_in_new.svg" />
            </md-button>
            <md-button class="md-icon-button" @click="navigate()">
                <img src="icons/white/directions.svg" />
            </md-button>
        </div>
    </md-toolbar>
</template>

<script>
import eventBus from './../modules/event.vue';
import storage from './../modules/storage.vue';
    import translation from './../modules/translation.vue';
import isDebugBuild from './../../js/build-mode.js';

export default {
    data() {
        return {
            forceSyncModes: false,
            inStandbyMode: false,
            debugBuild: isDebugBuild(),
                supportLabel: translation.translate('SUPPORT_TITLE'),
            debugIcon: 'icons/white/bug_report.svg',
            bluetoothIcon: 'icons/white/bluetooth_disabled.svg',
            syncIcon: 'icons/white/sync_disabled.svg',
            syncModeIcon: 'icons/white/cloud_off.svg'
        };
    },
    computed: {
        dashboardPage() { return this.$route.meta.monitoringView === 'dashboard'; },
        debugDataPage() { return this.$route.meta.monitoringView === 'debugdata'; },
        settingsPage() { return this.$route.path === '/settings'; },
        debugSettingsPage() { return this.$route.path === '/debugsettings'; },
        stationPage() { return this.$route.path === '/station'; },
        logPage() { return this.$route.path === '/log'; }
    },
    methods: {
            translateSupportLabel() { this.supportLabel = translation.translate('SUPPORT_TITLE'); },
        onBluetoothChanged(state) { this.bluetoothIcon = 'icons/white/bluetooth_' + state + '.svg'; },
        onSyncChanged(state) { this.syncIcon = 'icons/white/sync_' + state + '.svg'; },
        onSyncModeChanged(state) { this.syncModeIcon = 'icons/white/cloud_' + state + '.svg'; },
        onStandby() { this.inStandbyMode = true; },
        onWakeup() { this.inStandbyMode = false; },
        openDebugData() {
            if (!this.debugBuild) return;
            this.$router.push('/debugdata');
        },
        openInNew() {
            eventBus.$emit('station_openInNew');
        },
        navigate() {
            eventBus.$emit('station_navigate');
        },
        emitSave() {
            if (this.settingsPage) eventBus.$emit('settings_save');
            else if (this.logPage) eventBus.$emit('log_save');
            else if (this.debugSettingsPage) eventBus.$emit('debugsettings_save');
        },
        switchSyncMode() {
            if (this.syncModeIcon.indexOf('upload') !== -1) {
                this.syncModeIcon = 'icons/white/cloud_download.svg';
                eventBus.$emit('forcedSyncMode', storage.setValue('lstSyncMode', 'download'));
            } else {
                this.syncModeIcon = 'icons/white/cloud_upload.svg';
                eventBus.$emit('forcedSyncMode', storage.setValue('lstSyncMode', 'upload'));
            }
        },
        disableStandbyMode() {
            this.inStandbyMode = false;
            eventBus.$emit('wakeup');
        }
    },
    created() {
        this.forceSyncModes = storage.getValue('debugSettings', {}).forceSyncModes;
        eventBus.$on('bluetoothChanged', this.onBluetoothChanged);
        eventBus.$on('syncChanged', this.onSyncChanged);
        eventBus.$on('syncModeChanged', this.onSyncModeChanged);
        eventBus.$on('standby', this.onStandby);
        eventBus.$on('wakeup', this.onWakeup);
            eventBus.$on('settings_languageChanged', this.translateSupportLabel);
    },
    beforeDestroy() {
        eventBus.$off('bluetoothChanged', this.onBluetoothChanged);
        eventBus.$off('syncChanged', this.onSyncChanged);
        eventBus.$off('syncModeChanged', this.onSyncModeChanged);
        eventBus.$off('standby', this.onStandby);
        eventBus.$off('wakeup', this.onWakeup);
            eventBus.$off('settings_languageChanged', this.translateSupportLabel);
    }
}
</script>
<style scoped>
    .status-toolbar .md-title {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    @media (max-width: 380px) {
        .status-toolbar .md-icon-button {
            margin: 0;
        }
    }
</style>
