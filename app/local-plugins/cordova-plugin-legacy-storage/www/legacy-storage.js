var exec = require('cordova/exec');

module.exports = {
    keys: require('./keys'),
    getState: function(success, error) { exec(success, error, 'EVNotifyLegacyStorage', 'getState', []); },
    read: function(success, error) { exec(success, error, 'EVNotifyLegacyStorage', 'read', []); },
    stage: function(snapshot, success, error) { exec(success, error, 'EVNotifyLegacyStorage', 'stage', [snapshot]); },
    complete: function(success, error) { exec(success, error, 'EVNotifyLegacyStorage', 'complete', []); },
    suppress: function(options, success, error) {
        // The original suppress(success, error) call remains available to migration.
        if (typeof options === 'function' || options == null) {
            error = success;
            success = options;
            options = null;
        }
        exec(success, error, 'EVNotifyLegacyStorage', 'suppress', options == null ? [] : [options]);
    }
};
