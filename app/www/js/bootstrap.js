// Cordova's deviceready is sticky, including when a late bundle registers here.
// Browser deployments without Cordova can start immediately.
export default function bootstrap(options) {
    var started = false;
    function start(ready) {
        if (started) return;
        started = true;
        var android = ready && options.window.cordova.platformId === 'android';
        Promise.resolve().then(() => android ? options.recover() : null)
            .then(() => options.start(ready), () => options.start(ready));
    }
    if (options.window.cordova) options.document.addEventListener('deviceready', () => start(true), false);
    else start(false);
}
