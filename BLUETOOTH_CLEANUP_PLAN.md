# Bluetooth cleanup repair

Implemented and locally verified on 2026-12-04. Automated tests, the Android release build, and the available phone checks passed. Users later verified the real-car Bluetooth and background polling checks. [EVNotify 2.8.3 release validation](BUILD.md#evnotify-283-release-validation)

## Problem and goal

The installed EVNotify 2.5.3 app logged two caught `NullPointerException`s in `BluetoothSerial.execute()`, at `dataAvailableCallback.sendPluginResult(result)`. The app remained running, but native cleanup failed.

Dashboard cleanup and car destruction can both call `unsubscribe()`. Initialization also unsubscribes before creating a subscription. The native plugin assumes its subscription callback still exists, so cleanup fails when no subscription exists or when cleanup runs twice.

Make cleanup safe before subscription, after disconnection, and when repeated. Preserve the existing P1/P2 fixes, including IONIQ polling recovery, voltage decoding, background monitoring, and live debug routing.

## Implementation

### Reproducible native patch

- Extend `app/scripts/patch-bluetooth-serial.js`; do not rely on manual edits to ignored plugin or generated Android files.
- Convert the script into an exported Cordova hook using `context.opts.projectRoot`. Return normally when Android is not targeted.
- Export pure patch functions for `BluetoothSerial.java` and `BluetoothSerialService.java`, so importing the script in tests does not modify the working project.
- Preserve the existing discovery and Android permission patches. Apply the repair to both installed plugin sources and generated Android sources during `after_prepare`.
- Accept original and already-patched sources idempotently. Reject missing or incompatible required repair targets with an actionable error instead of silently reporting success.

### Subscription cleanup and delivery

- Make formatted and raw unsubscribe operations idempotent. Capture and clear the stored callback, release it only when non-null, and always complete the unsubscribe request successfully.
- Release an existing subscription callback with a `NO_RESULT` result whose `keepCallback` is false. Repeated cleanup must not release the same callback again.
- Clear the formatted delimiter together with its callback.
- Use one private subscription lock around subscription changes and native data delivery. Delivery must check that its callback—and the formatted delimiter—still exists before accessing it. Once cleanup completes, late data must not invoke the released callback.
- Exclude `UNSUBSCRIBE` and `UNSUBSCRIBE_RAW` from the Android Bluetooth permission-request gate. Releasing callbacks must work without radio permission and must not display a permission dialog.
- Keep defensive cleanup calls in the dashboard and car components. Callers should not need to predict native subscription state.
- Preserve the JavaScript plugin API, normal formatted/raw delivery, and the ability to subscribe again after cleanup. Do not mask failures with a blanket exception handler.

## Regression tests

Add `tests/bluetooth-serial-patch.js`, following the existing Mocha and temporary-fixture conventions.

Execute the actual patched native subscription methods through a Java harness with lightweight Cordova stubs. The existing JavaScript mocks treat unsubscribe as harmless and did not expose this native failure.

Cover:

- Unsubscribe before subscribing, twice after subscribing, and after disconnection.
- Formatted and raw callbacks released exactly once, with every cleanup request completing successfully.
- Late data after cleanup and concurrent delivery/cleanup, without null dereferences or delivery to released callbacks.
- Cleanup without Bluetooth permission, with no permission request.
- Successful subscription and delivery after cleanup.
- Patch idempotence, fresh-source patching, both installed/generated targets, and rejection of incompatible sources.
- Browser-only preparation returning normally without modifying Android files.

Run the full existing regression suite, including polling recovery, dashboard/background lifecycle, and debug routing tests. Prepare Android twice and confirm both generated native files retain the repair. Compile the complete Android project to catch issues beyond the native unit harness.

## 2.5.3 build and device acceptance procedure

Use the toolchain documented in `BUILD.md`. From `app`, rebuild JavaScript, prepare Android, and generate a release APK:

```bash
npm test
./node_modules/.bin/rollup -c
npm run prepare:android
npm run prepare:android
npm run build:android:release -- -- --packageType=apk
```

- Check 16 KB alignment, sign the local test release with the previously approved matching local Android key, and verify its signature before installation.
- If the test phone is available, select its explicit ADB serial and update with `adb install -r`, preserving app data. Do not uninstall or clear app data to overcome a signing mismatch.
- Reproduce dashboard → Settings, repeated navigation, debug navigation, and ordinary cleanup when no Bluetooth subscription exists.
- Exercise standby/wakeup and reconnection where an adapter is available. Verify that monitoring resumes and that formatted/raw subscriptions still deliver data.
- Inspect logs from a fresh test interval for `PluginManager` exceptions, `BluetoothSerial` null dereferences, and fatal app crashes. Historical log entries must not be mistaken for failures of the new build.
- Confirm the Settings footer still displays the intended version. Report unavailable real-car or screen-lock tests explicitly.

## Original defaults and completion criteria

- Preserve all existing uncommitted changes. Do not reset the branch or remove previous fixes.
- Keep version 2.5.3 and Android version code 205030 for this source repair. A subsequent version bump, production signing, or publishing is a separate task.
- The repair is complete when the native regression harness and existing suite pass, repeated prepare retains the patch, Android builds successfully, and available device reproduction produces no cleanup exceptions.
- If hardware acceptance cannot be performed, report it as pending; do not claim that every Bluetooth/background flow has been verified.

## Execution record — 2026-12-04

- Implemented the exported, platform-scoped Bluetooth hook, atomic target validation, permission-free idempotent cleanup, and synchronized formatted/raw subscription delivery.
- Added a JVM harness executing the actual patched native methods. A negative-control run using the original `execute()` reproduced the empty-cleanup `NullPointerException`.
- All 59 regression tests passed, including repeated/concurrent cleanup, late delivery, permission denial, resubscription, patch idempotence, and existing P1/P2 scenarios.
- Repeated Android prepare retained the native patches. The complete release APK built successfully; signature, release mode, version 2.5.3 / 205030, packaged footer version, and 16 KB alignment were verified.
- The first phone check exposed a separate background-notification failure: missing small-icon resources during notification updates. Fixed this by setting a valid default icon and adding native application/system icon fallbacks, with JVM regression coverage.
- Installed the final locally signed release on the Moto g56 5G without uninstalling or clearing data. The installed APK's hash matched the final build exactly.
- Exercised three dashboard/Settings cycles, debug navigation, and background/resume. The foreground service stayed active in the debug view and while backgrounded, and stopped when leaving monitoring for Settings.
- Fresh logs for the final build contained zero plugin exceptions, null dereferences, invalid-notification errors, uncaught/JavaScript errors, or fatal crashes during those checks. The Settings footer was visually confirmed as `v.2.5.3`.
- This local run covered native subscription behavior in the JVM harness. Real OBD adapter reconnection, standby/wakeup, and screen-locked polling were outside its scope.
- Local artifact: `app/platforms/android/app/build/outputs/apk/release/EVNotify-2.5.3-local-release-bluetooth-cleanup.apk`.
