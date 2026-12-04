# Android background polling lifecycle — 2026-12-04

Implementation and device timer/bridge checks are complete. The user's original
OBD polling stop has **not** been reproduced or conclusively resolved with a
connected car/dongle: neither was available for these tests.

## Implementation

The former activation-only call could run while the Activity was still visible.
Android can hide the WebView after that call when pausing, stopping, or locking
the screen. The native background hook now:

- Resumes the WebView engine and reapplies visible window dispatch 1 second
  after pause/stop or a screen-state broadcast, while the Bluetooth monitoring
  foreground service is enabled and bound.
- Coalesces transitions into one pending task, cancels stale work on resume or
  disable, and removes the screen receiver on disable/destruction.
- Restores actual window visibility when cancelling an applied override.
- Keeps service startup foreground-only and respects the existing monitoring
  preference. It does not create poll timers or synthesize Cordova resume events.
- Cleans up on destruction instead of forcibly killing the app process.

The tracked implementation lives in `app/scripts/native/` and
`app/scripts/patch-android-background-mode.js`; Cordova preparation copies it
into installed/generated plugin code. `KeepRunning=true` is explicit in
`app/config.xml`. App and Settings version are now **2.5.4**, Android code
**205040**.

## Automated and build checks

- 68 tests passed, including 9 JVM scenarios executing the real native
  controller: disabled scope, late binding, pause/stop ordering, screen changes
  while already backgrounded, resume cancellation, disable/re-enable,
  destruction, event coalescing, and repeated transitions.
- JavaScript bundle compiled; Android prepare passed twice; final Android
  release built successfully.
- Final APK signature verified against the existing local signing certificate;
  16 KB alignment verified. The APK is non-debuggable.
- Final APK contains no JS probes or native diagnostic logging hook. Packaged
  `client.js` contains 2.5.4 for the Settings footer.
- The normal release was installed on the phone with app data preserved. The
  Settings footer visibly shows `v.2.5.4`. The normal app's
  process log contained no fatal/native keepalive errors or probe records.

## Device measurements

Moto g56 5G, Android 16/API 36. Non-debuggable diagnostic APK; no Chrome debugger
attached. Each independent two-second timer calls `bluetoothSerial.available()`
and records the callback return time. This exercises the two-way Cordova
Bluetooth bridge without sending anything to a dongle. Background mode was
enabled and the monitoring foreground service remained active in every phase.

Final streamed run:

| Phase | Duration | Interval callbacks | Timeout callbacks | Largest within-phase silence, either timer | Largest bridge RTT |
| --- | ---: | ---: | ---: | ---: | ---: |
| Foreground | 12 s | 6 | 6 | 2,003 ms | 2 ms |
| HOME | 20 s | 10 | 10 | 2,009 ms | 4 ms |
| Foreground resume | 12 s | 6 | 6 | 2,007 ms | 5 ms |
| Screen off from foreground | 30 s | 15 | 14 | 2,130 ms | 6 ms |
| Resume after manual secure unlock | 12 s | 6 | 6 | 2,007 ms | 4 ms |
| HOME again | 8 s | 4 | 4 | 2,007 ms | 4 ms |
| Final foreground resume | 8 s | 4 | 4 | 2,007 ms | 4 ms |

Silence includes each phase's leading/trailing edge. Secure unlock waiting and
transition gaps are outside those phase windows; maximum consecutive-sample
gaps across the full trace were 2,818 ms for interval and 2,723 ms for timeout.
There were zero probe failures, native keepalive errors, or AndroidRuntime fatal
exception entries in the captured stream. The app process survived.

A preliminary 30-second screen-off-from-HOME phase also returned 15 callbacks
per timer (maximum silence 2,033 ms; RTT at most 5 ms). That run's earlier phases
were discarded because the device logcat ring had overwritten them. The final
runner streams logs to disk to avoid that measurement error. Automatic secure
keyguard dismissal was not treated as a successful foreground resume.

Negative control: the same diagnostic build with only the controller's
`driver.keepRunning()` invocation disabled also kept timers running during a
20-second HOME phase. Its chained timeout slowed to 3,001 ms maximum silence
(8 callbacks); the fixed build returned 10 callbacks at up to 2,009 ms. The
control did **not** reproduce complete suspension. These short probes establish
timer/bridge continuity on this phone, not the cause or cure of the reported
OBD stop. They do not measure app polling timers or Bluetooth socket I/O.

Reproduction tools and cleanup instructions are in
[app/scripts/diagnostics/README.md](app/scripts/diagnostics/README.md).
Local traces and phase summaries are under
`/tmp/evnotify-background-validation/`; automated test and final build logs are
`/tmp/evnotify-background-final-tests.json` and
`/tmp/evnotify-background-final-release.log`.

## Remaining real-car acceptance check

Connect the configured OBD dongle with Bluetooth monitoring and background mode
enabled. Confirm fresh requests **and responses** while another app is open,
then while locked, including a lock after already switching apps. Check a longer
locked interval, unlock/resume, a Bluetooth disconnect/reconnect, and stopping
monitoring. Confirm telemetry/upload timestamps continue and no duplicate
polling starts after repeated transitions. Preserve this distinction when
describing the branch as ready: successful service or timer probes alone cannot
establish that real OBD polling works.

The ordinary signed release is
`app/platforms/android/app/build/outputs/apk/release/EVNotify-2.5.4-local-release.apk`.
It uses the previously approved local Android signing key, rather than a store
distribution key. Installation uses `adb install -r` to preserve app data.

## 2.5.5 Settings follow-up

Background Bluetooth monitoring is now an Android-only switch in normal
Settings, beside the Bluetooth options, with explanatory text in English,
German, and Spanish. It still uses the local `debugSettings.backgroundMode`
preference; existing choices are preserved and new installations default to
off. Changes apply immediately without saving to the server. The old hidden
control was removed; saving other hidden settings preserves the current choice.
The separate persistent-notification setting is unchanged and is not required.

The expanded suite passes all 77 tests, including actual Vue rendering and
reactive preference persistence, unsupported platforms, stale hidden-settings
saves, and coordination with the existing service monitor. Bundle and Android
release builds succeeded. This follow-up changes the settings interface; it
does not add real-car evidence to the background polling measurements above.

On the attached Moto g56, the upgrade retained the enabled preference. Turning
the switch off and returning to Dashboard left the foreground service stopped;
turning it on and returning to Dashboard started the service again. The original
enabled choice was restored. The normal signed, non-debuggable 2.5.5 / 205050 APK
was installed with data preserved, and the Settings footer shows `v.2.5.5`.
The new switch and its explanatory text were visually checked on-device.
Test, bundle, and release logs are `/tmp/evnotify-settings-tests.json`,
`/tmp/evnotify-settings-bundle.log`, and `/tmp/evnotify-settings-release.log`.
