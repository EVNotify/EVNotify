// Evaluated by the native reader only after the trusted file asset has loaded.
// Substituted with the bundled native manifest, never with caller supplied code.
(function () {
    var keys = __EVNOTIFY_LEGACY_KEYS__;
    var snapshot = {};
    keys.forEach(function (key) {
        var value = window.localStorage.getItem(key);
        if (value !== null) snapshot[key] = value;
    });
    return JSON.stringify(snapshot);
}());
