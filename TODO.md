# TODO

## Build maintenance

- Review Gradle deprecation warnings in `app/platforms/android/build/reports/problems/problems-report.html` after an Android build.
- Review which `cordova-plugin-firebasex` variables need explicit values in `app/package.json`.
- Decide whether to include Crashlytics in every release. It adds native libraries to the Android artifacts.

## App improvements

- Queue failed telemetry uploads for retry when connectivity returns, handle telemetry download timeouts, and show users when standby fails. See the [dashboard](app/www/components/pages/dashboard-page.vue).
- Improve empty and invalid OBD response detection and complete charging and charge-port decoding for affected [vehicles](app/www/components/cars/).
- Handle log and station request failures, location lookup failures, and photo-loading errors. Review the duplicate map initialization in [log details](app/www/components/pages/log-page.vue) and the error handling in the [station list](app/www/components/pages/stations-page.vue) and [station details](app/www/components/pages/station-page.vue).
- Decide whether to implement the password recovery flow referenced on the [login page](app/www/components/pages/login-page.vue).
