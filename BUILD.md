For web/browser:

  cd /home/gplay97/Developing/EVNotify/app
  . "$HOME/.nvm/nvm.sh"
  nvm use 22.5.1
  npm install
  ./node_modules/.bin/rollup -c
  Ensure `app/www/client.js` has the intended `VERSION`, because the Settings page reads `window.VERSION` from that runtime config file.
  ./node_modules/.bin/cordova build browser

  For Android, first make sure these exist:

  - JDK with javac
  - Android SDK at $HOME/Android/Sdk
  - Gradle 8.14.2 available, either system-wide or downloaded locally

  Environment:

  cd /home/gplay97/Developing/EVNotify/app
  . "$HOME/.nvm/nvm.sh"
  nvm use 22.5.1
  npm install
  ./node_modules/.bin/rollup -c
  Ensure `app/www/client.js` has the intended `VERSION`, because the Settings page reads `window.VERSION` from that runtime config file.

  export ANDROID_HOME="$HOME/Android/Sdk"
  export ANDROID_SDK_ROOT="$HOME/Android/Sdk"
  export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

  If you do not have Gradle installed system-wide, use the local temp download flow:

  mkdir -p /tmp/evnotify-gradle
  cd /tmp/evnotify-gradle
  curl -L -o gradle-8.14.2-bin.zip https://services.gradle.org/distributions/gradle-8.14.2-bin.zip
  unzip -q -o gradle-8.14.2-bin.zip

  export PATH="/tmp/evnotify-gradle/gradle-8.14.2/bin:$PATH"

  Then build Android:

  cd /home/gplay97/Developing/EVNotify/app
  npm install
  ./node_modules/.bin/rollup -c
  Ensure `app/www/client.js` has the intended `VERSION`, because the Settings page reads `window.VERSION` from that runtime config file.
  npm run build:android
  
  For release builds, also rebundle first:

  cd /home/gplay97/Developing/EVNotify/app
  npm install
  ./node_modules/.bin/rollup -c
  Ensure `app/www/client.js` has the intended `VERSION`, because the Settings page reads `window.VERSION` from that runtime config file.
  npm run build:android:release -- --buildConfig="$HOME/.config/evnotify/build.json"

  Release outputs:

  - AAB: app/platforms/android/app/build/outputs/bundle/release/app-release.aab
  - APK: app/platforms/android/app/build/outputs/apk/release/app-release-unsigned.apk

  16 KB alignment check on the APK:

  $HOME/Android/Sdk/build-tools/35.0.0/zipalign -c -P 16 -v 4 \
    app/platforms/android/app/build/outputs/apk/release/app-release-unsigned.apk

  Before a real release, verify:

  - `app/google-services.json` belongs to the intended Firebase project and includes `com.evnotify.app`.
  - `app/www/client.js` sets the intended `VERSION` and a Mapbox public access token (`MAPBOX_TOKEN`, starting with `pk.`) for log and charging-station maps. The runtime config is local and ignored by Git.
  - `GOOGLE_API_KEY_FOR_ANDROID` in `app/config.xml` / `app/package.json` is only used for the navigation plugin's Google geocoding. The plugin supports an empty key for coordinate-only navigation; embedded maps use Mapbox instead.

Dashboard OBD debugging:

- `npm run build:android` (or Cordova `--debug`) enables the dashboard bug icon and live OBD debug screen. `npm run build:android:release` disables both; `/debugdata` redirects to the dashboard.
- A `before_compile` hook regenerates `js/build-info.js` in the prepared Android assets on every build or compile. Browser builds and shared source assets default to disabled. The `DEBUG` variable in `client.js` does not override this restriction. Use the Cordova commands above so this hook runs when switching build types.
- The separate hidden debug settings page remains available in release builds.

Android Bluetooth background monitoring:

- The SOC notification is silent by default (no sound or vibration), and SOC updates do not alert repeatedly. Background mode uses one service notification even if the hidden persistent-notification setting is also enabled; its saved legacy notification is canceled. With background mode off, the hidden option can still show a separate silent SOC status notification.
- Swiping EVNotify away from recent apps stops background monitoring and removes its service notification. Pressing Home or locking the screen keeps monitoring active. Reopening preserves the background-mode preference and starts one notification when Bluetooth monitoring resumes.

- On Android, enable **Continue Bluetooth monitoring in background** in normal Settings to allow Bluetooth polling and uploads to continue with a foreground-service notification. The local switch applies immediately, defaults to off for new installations, and preserves the former hidden-setting choice on upgrade. The separate hidden persistent-notification setting is not required. Download-only mode does not start this service; remote devices use push notifications.
- Start monitoring while EVNotify is visible and grant Bluetooth permission. Standby, stopping monitoring, and forced download mode stop the service; transient disconnects keep it running for reconnection.
- `cordova-plugin-background-mode` is pinned to `0.7.3`. The Android prepare hooks apply the connected-device service compatibility patch to installed and generated files. Do not edit those generated files manually.
- If prepare reports an incomplete background-mode installation, run `node scripts/cordova-android.js plugin add cordova-plugin-background-mode@0.7.3 --nosave`, then prepare again. A successful build must contain every plugin declared in `package.json`.
- Run `npm test` from `app` for polling recovery, voltage decoding, background lifecycle, live debug routing, and Cordova-hook regression tests. Real-device verification of screen lock and Bluetooth reconnection is still required before release.
- The Bluetooth cleanup tests compile and execute the patched native subscription methods with lightweight platform stubs. Both `javac` and `java` must be available on `PATH` when running the test suite.

The Android background hook also reapplies WebView visibility after pause/stop
and screen changes while Bluetooth monitoring is enabled. Its controller cancels
pending work on resume, disable, and destruction; it does not emit synthetic
Cordova resume events. `KeepRunning` is explicitly enabled in `config.xml`.
See [the diagnostic instructions](app/scripts/diagnostics/README.md) for timer
and Bluetooth bridge measurements, and [the validation record](BACKGROUND_POLLING_VALIDATION.md)
for the measured results and remaining real-car checks.

Credential recovery release verification:

- A simulated legacy-origin upgrade has passed on an Android 16 device. See [the device validation report](DEVICE_RECOVERY_VALIDATION.md) for results, durability fixes, and remaining coverage limits.

- Android's Cordova upgrade changes the WebView origin from `file:///android_asset/www/` to `https://localhost/`. Recovery copies the legacy account and saved preferences into the current origin; it must leave the legacy values intact. Recovery cannot recreate credentials after uninstalling the app, clearing its data, or deleting the original values, and an expired or reset token still requires signing in again.
- Run `npm test` from `app`, rebuild the bundle, and prepare/build Android. Confirm the packaged Cordova plugin list contains `cordova-plugin-legacy-storage` and the APK contains its recovery reader and key manifest. JavaScript and native-stub tests do not establish that a device's historical WebView storage is readable.
- Before release, test on Android API 24 and a current Android/WebView version. Install an archived pre-2.5 build, save an account plus language, settings, Bluetooth and background preferences, then update with the recovery build. Also test pre-2.5 → 2.8 → recovery, authenticated 2.8 → recovery, and a fresh installation. Keep the same application ID and compatible signing lineage; use an in-place update (`adb install -r` with a signed APK), never uninstall or clear data between steps. A Play internal-test upgrade is preferable when the production signing key is managed by Play.
- Record the source app version, Android/WebView versions, signing/installation method and pass/fail for each upgrade. Verify the recovered account and preferences match exactly, the old origin still contains its original values, and no credentials appear in logs. Use synthetic values to cover leading zeros and strings longer than JavaScript's safe integer precision; do not send synthetic credentials to the production API.
- Repeat launch offline, after process death during copying, and after successful recovery. Verify retry is safe, an existing newer account is preserved, values from different accounts are never combined, and the legacy origin is not read again after success. The retained native journal must replay destination values lost before WebView flushes them to disk.
- Immediately force-stop after the success callback for recovery, login/account switch, token reset and logout, then relaunch without allowing a delay for WebView storage to flush. Verify the recovered or newest accepted account/token and settings survive; logout must remain logged out. A `localStorage` readback proves only that the WebView's memory changed. Accepted sessions and logout must be committed to native storage before acknowledging success, and the journal must preserve a completed migration until a newer accepted session supersedes it.
- Native journal regression tests use the real `org.json` implementation from the Android/Gradle cache, or the jar specified by `EVNOTIFY_JSON_JAR`; those cases are skipped if neither is available. The separate native callback lifecycle harness requires only `javac` and `java`.
- Check recovery failure or timeout preserves the legacy values and existing destination values, and permits an interrupted copy to resume safely. A rejected login, an unrelated HTTP 401, and a late response from an earlier account must not erase the active account or saved preferences. A confirmed rejection of the current session must return to login without destroying the recovery source.
- Release recovery claims only after the upgrade matrix passes on devices. Record unavailable archived builds, signing access or devices as outstanding validation, rather than treating a clean installation as an upgrade test.
