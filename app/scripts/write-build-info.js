const fs = require('fs');
const path = require('path');

module.exports = function(context) {
    const opts = context.opts;
    const platforms = opts.platforms || (opts.cordova && opts.cordova.platforms) || [];
    if (!platforms.includes('android')) return;

    // Match cordova-android: builds default to debug unless --release is set.
    const debug = !(opts.options && opts.options.release);
    const target = path.join(opts.projectRoot, 'platforms/android/app/src/main/assets/www/js/build-info.js');
    // Write only the prepared Android asset; the shared source stays disabled.
    // A missing/unwritable asset directory must fail compilation, never retain a stale flag.
    fs.writeFileSync(target, 'window.EVNOTIFY_BUILD = ' + JSON.stringify({ debug }) + ';\n');
};
