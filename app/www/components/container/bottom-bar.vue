<template>
    <md-bottom-bar md-type="shift" :md-active-item.sync="currentSelection" class="app-bottom-bar">
        <md-bottom-bar-item id="bottom-bar-item-dashboard" :md-label="translated.DASHBOARD" to="/dashboard">
            <img src="icons/white/dashboard.svg" />
            <span class="md-bottom-bar-label">{{ translated.DASHBOARD }}</span>
        </md-bottom-bar-item>
        <md-bottom-bar-item id="bottom-bar-item-logs" :md-label="translated.LOGS" to="/logs">
            <img src="icons/white/list.svg" />
            <span class="md-bottom-bar-label">{{ translated.LOGS }}</span>
        </md-bottom-bar-item>
        <md-bottom-bar-item id="bottom-bar-item-stations" :md-label="translated.STATIONS" to="/stations">
            <img src="icons/white/ev_station.svg" />
            <span class="md-bottom-bar-label">{{ translated.STATIONS }}</span>
        </md-bottom-bar-item>
        <md-bottom-bar-item id="bottom-bar-item-settings" :md-label="translated.SETTINGS" to="/settings">
            <img src="icons/white/settings.svg" />
            <span class="md-bottom-bar-label">{{ translated.SETTINGS }}</span>
        </md-bottom-bar-item>
    </md-bottom-bar>
</template>

<script>
    import translation from './../modules/translation.vue';
    import eventBus from './../modules/event.vue';

    export default {
        data() {
            return {
                currentSelection: 'dashboard',
                translated: {}
            };
        },
        methods: {
            translatePage() {
                this.translated = translation.translatePage();
            }
        },
        watch: {
            '$route.path': {
                immediate: true,
                handler(page) {
                    var section = page.substr(1).replace(/\/$/, '');
                    if (section === 'station') section = 'stations';
                    else if (section === 'log') section = 'logs';
                    else if (section === 'debugsettings') section = 'settings';
                    else if (section === 'debugdata') section = 'dashboard';
                    this.currentSelection = 'bottom-bar-item-' + section;
                }
            }
        },
        created() {
            eventBus.$on('settings_languageChanged', this.translatePage);
            this.translatePage();
        },
        beforeDestroy() {
            eventBus.$off('settings_languageChanged', this.translatePage);
        }
    }
</script>

<style>
.app-bottom-bar .md-ripple {
    display: block;
    width: 100%;
    text-align: center;
}

.app-bottom-bar .md-bottom-bar-item {
    width: 20%;
    max-width: 20% !important;
}
</style>
