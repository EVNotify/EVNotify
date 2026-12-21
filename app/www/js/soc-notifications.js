// The foreground service owns Android SOC notifications when background mode is selected.
export default function createSocNotifications(options) {
    var generation = 0;
    var stopped = false;
    var legacyReady = false;
    var text = 'SOC: 0%';

    function usesLegacy(settings) {
        return !!settings.persistentNotification && !(options.isAndroid() && settings.backgroundMode);
    }

    function stop() {
        generation++;
        stopped = true;
        legacyReady = false;
        options.native.clearPersistentNotifications();
    }

    return {
        refresh() {
            var attempt = ++generation;
            stopped = false;
            legacyReady = false;
            // Cancel the saved alarm too, so old SOC notifications cannot be restored.
            options.native.clearPersistentNotifications(() => {
                if (attempt !== generation || !usesLegacy(options.getSettings())) return;
                options.native.requestNotificationPermission(granted => {
                    if (!granted || attempt !== generation || !usesLegacy(options.getSettings())) return;
                    options.native.schedulePersistentNotification({
                        id: 42, title: 'EVNotify', text: text,
                        sound: null, androidOnlyAlertOnce: true,
                        androidChannelId: 'evnotify-soc-status-v1',
                        androidChannelName: 'EVNotify SOC status',
                        androidChannelImportance: 2,
                        androidChannelEnableVibration: false,
                        androidOngoing: true, androidAutoCancel: false
                    });
                    legacyReady = true;
                });
            });
        },
        update(soc) {
            text = 'SOC: ' + soc + '%';
            if (stopped) return;
            var settings = options.getSettings();
            if (legacyReady && usesLegacy(settings)) {
                options.native.updatePersistentNotification({ id: 42, text: text });
            }
            if (options.isAndroid() && settings.backgroundMode) {
                options.native.configureBackgroundMode({ title: 'EVNotify', text: text });
            }
        },
        stop: stop
    };
}
