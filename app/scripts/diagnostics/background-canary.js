// Injected into a diagnostic APK only; never imported by the application bundle.
// Requires instrument-webchrome.py in the diagnostic build to observe records.
// EVN_BACKGROUND_PROBE records are measurements, not application errors.
(function () {
    document.addEventListener('deviceready', function () {
        var counts = { interval: 0, timeout: 0 };
        function probe(timer, complete) {
            var seq = ++counts[timer];
            var started = performance.now();
            bluetoothSerial.available(function () {
                console.error('EVN_BACKGROUND_PROBE ' + JSON.stringify({
                    timer: timer, seq: seq, wall: Date.now(), elapsed: Math.round(performance.now()),
                    roundtrip: Math.round(performance.now() - started)
                }));
                if (complete) complete();
            }, function () {
                console.error('EVN_BACKGROUND_PROBE_FAILURE ' + timer + ' ' + seq);
                if (complete) complete();
            });
        }
        setInterval(function () { probe('interval'); }, 2000);
        function timeoutProbe() {
            probe('timeout', function () { setTimeout(timeoutProbe, 2000); });
        }
        setTimeout(timeoutProbe, 2000);
    }, false);
}());
