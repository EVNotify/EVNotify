// Coordinate the saved preference with the lifetime of Bluetooth polling.
export default function createBackgroundMonitor(options) {
    var wanted = false;
    var monitoring = false;
    var generation = 0;
    var checking = false;
    var starting = false;
    var stopping = false;
    var enabled = false;
    var faulted = false;
    var plugin;
    var defaults = {};
    var reportedFailure = false;

    function fail(error) {
        checking = starting = false;
        faulted = true;
        var report = !reportedFailure;
        reportedFailure = true;
        if (enabled && !stopping) {
            stopping = true;
            plugin.disable();
        }
        if (report) options.onFailure(error);
    }

    function reconcile() {
        if (!options.isSupported()) return;
        if (!wanted || !monitoring) {
            if (plugin && enabled && !stopping) {
                stopping = true;
                plugin.disable();
            }
            return;
        }
        if (faulted || checking || starting || stopping || enabled || !options.isVisible()) return;

        var current = options.getPlugin();
        if (!current || typeof current.on !== 'function' || typeof current.enable !== 'function' ||
            typeof current.disable !== 'function' || typeof current.setDefaults !== 'function') {
            fail(new Error('Android background-mode plugin is unavailable; restore Cordova plugins and rebuild.'));
            return;
        }
        if (plugin !== current) {
            plugin = current;
            plugin.on('enable', () => {
                starting = false;
                enabled = true;
                reportedFailure = false;
                reconcile();
            });
            plugin.on('disable', () => {
                enabled = stopping = false;
                reconcile();
            });
            plugin.on('failure', fail);
        }

        var attempt = generation;
        checking = true;
        options.checkPermission(granted => {
            if (attempt !== generation) return;
            checking = false;
            if (!granted) return fail(new Error('Bluetooth permission is required for background monitoring.'));
            if (!wanted || !monitoring || !options.isVisible()) return;
            try {
                plugin.setDefaults(Object.assign({ icon: 'ic_launcher' }, defaults, { silent: false, hidden: false }));
                starting = true;
                plugin.enable();
            } catch (error) {
                fail(error);
            }
        }, error => {
            if (attempt === generation) fail(error);
        });
    }

    function changed() {
        generation++;
        checking = false;
        reportedFailure = false;
        faulted = false;
        reconcile();
    }

    return {
        setEnabled(value, settings) {
            wanted = !!value;
            defaults = settings || defaults;
            changed();
        },
        setMonitoring(value) {
            monitoring = !!value;
            changed();
        },
        refresh() {
            faulted = reportedFailure = false;
            reconcile();
        }
    };
}
