# Android background timer measurements

These probes are development tools. They are not imported by the application.
They exercise independent two-second `setInterval` and chained `setTimeout`
callbacks, each round-tripping through `bluetoothSerial.available()`. This
read-only call needs no connected dongle. It does **not** prove OBD writes,
responses, reconnects, or uploads work in the background.

Use a non-debuggable release APK, without Chrome inspection attached. Preserve
the phone's data with `adb install -r`, using its existing signing certificate.

1. Build the ordinary release and retain it separately.
2. From `app`, enable the diagnostic-only native log forwarding:

   ```sh
   python3 scripts/diagnostics/instrument-webchrome.py platforms/android/CordovaLib/src/org/apache/cordova/engine/SystemWebChromeClient.java
   ```

3. Build the generated Android project using `./gradlew assembleRelease` from
   `app/platforms/android`. This intentionally bypasses Cordova regeneration.
4. Inject the JS probes into a separate APK, from `app`:

   ```sh
   python3 scripts/build-background-canary.py platforms/android/app/build/outputs/apk/release/app-release-unsigned.apk /tmp/evnotify-canary-unsigned.apk
   ```

5. Align the diagnostic APK with `zipalign -P 16`, sign it with the same local
   key as the installed app, and install with `adb install -r`.
6. Unlock the phone, enable Bluetooth monitoring/background mode, and run:

   ```sh
   python3 scripts/diagnostics/measure-background.py fixed --serial SERIAL --output /tmp/evnotify-background-validation
   ```

   The runner streams only diagnostic and error tags to disk; reading the
   logcat ring at the end can lose earlier samples. It measures foreground,
   HOME, actual foreground resume, screen off from foreground, manual unlock,
   and another HOME/resume cycle. Unlock manually when requested after the
   screen-off phase; `wm dismiss-keyguard` cannot bypass a secure PIN. An absent
   service or foreground probe invalidates setup. Check both timer sample
   counts, maximum silence including phase edges, bridge RTT, and failures.

For a negative control, disable only `driver.keepRunning()` in the **generated**
`BackgroundWebViewController.java`, rebuild the diagnostic APK, and run with
`--no-lock`. This tests whether the probes reproduce suspension without the
lifecycle workaround. Continued control callbacks mean the original failure
was not reproduced; they do not prove the fix solves real OBD suspension.
Restore the generated controller afterward by preparing Android again.

Finally, remove the diagnostic native forwarding:

```sh
python3 scripts/diagnostics/instrument-webchrome.py platforms/android/CordovaLib/src/org/apache/cordova/engine/SystemWebChromeClient.java --restore
```

Rebuild and install the normal release. Verify `EVN_BACKGROUND_PROBE` is absent
from its bundle, `EVNotifyProbe` is absent from every DEX, its version matches
`assets/www/client.js`, and `aapt dump badging` has no `application-debuggable`.
Never ship the diagnostic APK or enable the app's unrelated global DEBUG mode
for this test.
