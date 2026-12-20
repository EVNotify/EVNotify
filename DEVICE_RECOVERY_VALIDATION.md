# Android credential recovery device validation

Validated on 2026-12-19 using a Motorola Moto G56 5G, Android 16 (API 36), and Android System WebView 158.0.8127.92.

Users later verified legacy-account upgrades. The sections below document the December 19 test run. [EVNotify 2.8.3 release validation](BUILD.md#evnotify-283-release-validation)

## Test setup

The phone's Google Play installation was EVNotify 2.8.0, version code 208000, with no legacy account. Tests used a separate disposable package, `com.evnotify.app.recoverytest`, built from the recovery implementation. Firebase was excluded and API requests were replaced with a synthetic server; no real accounts or production API requests were used.

The fixtures reproduced the storage transition using a file-mode Cordova activity at `file:///android_asset/www/index.html`, followed by an HTTPS activity at `https://localhost/index.html`. Upgrades preserved the test package's data. This simulates the historical origin change; it is not an installation of the archived Cordova 6 binary.

Synthetic storage included 15 historical keys, a leading-zero AKey, a token longer than JavaScript's safe integer precision, account settings, language, and device preferences. Fixture writes were allowed to reach disk before upgrade setup; immediate process stops were retained for the recovery and account durability checks.

## Results

All 30 device checks passed, including fixture setup and source readback checks:

| Behavior | Result |
| --- | --- |
| HTTPS upgrade hides credentials while the file-origin values remain readable | Passed |
| Direct legacy-origin upgrade and legacy → intermediate HTTPS → recovery upgrade | Passed |
| Exact recovery of credentials and preferences | Passed |
| Process restart immediately after recovery | Passed |
| Existing newer account and its settings take precedence | Passed |
| Durable half-written credential pair resumes after process death | Passed |
| Injected bridge timeout exposes retry without deleting data; retry succeeds | Passed |
| Incorrect Settings password retains the current session | Passed |
| Renewed token survives immediate process restart | Passed |
| Current-session rejection retains credentials/settings and shows login | Passed |
| New login after rejection becomes authoritative | Passed |
| Explicit logout remains logged out after restart despite surviving legacy data | Passed |
| Fresh installation, new login, and restart retain the new account | Passed |
| Process death between accepting login and fetching settings resumes safely | Passed |
| Legacy source values remain byte-for-byte unchanged after recovery/account operations | Passed |

Component actions ran in the actual Android WebView through its debugging interface. Network responses were synthetic. API error, renewal, and login results therefore verify client behavior rather than the live backend.

## Issues found and corrected

- WebView acknowledges localStorage writes before its delayed disk commit. The first device run reproduced a renewed token reverting after an immediate force-stop. Completed migration journals are now retained, and account/token/logout/settings checkpoints are committed to private native storage before browser mutations. Cold startup reconciles that durable state before routing.
- A killed login can have accepted credentials but no settings yet. Startup now finishes retrieving and checkpointing those settings before opening the dashboard.
- Fresh login called a dashboard tour whose template is disabled. The optional tour is now checked before starting it.

All 169 automated tests pass. The tested implementation was subsequently assigned release version 2.8.2 (version code 208020), because the earlier 2.8.1 bundle had already been uploaded. This follow-up changed release metadata only. The signed 2.8.2 bundle includes all corrections; bundle structure, release-mode metadata, matching upload certificate, final JavaScript, 16 KB packaging, and all 10 packaged 64-bit native libraries were verified.

## Cleanup and limits

The disposable app and its synthetic data were removed. The original Google Play app retained its version, installer, and last-update time.

Local execution evidence and test drivers are retained temporarily in `/tmp/evnotify-recovery-device-qfmq0sdi/`, including `results.json`, `release-validation.json`, and the final dashboard screenshot.

Android API 24, an actual archived pre-2.5 installation, a Play-delivered signed upgrade, the live account backend, and vehicle/Bluetooth operation were outside the scope of the December 19 run. Recovery still requires surviving legacy data and cannot recreate data deleted by uninstalling or clearing app storage.
