## Contributing guidelines

EVNotify is in an early stage of development. So every feedback and help is very appreciated.

You can contribute to EVNotify even as a non-developer.

#### Contributing with an issue creation

Have you found a bug?

Or something that doesn't work as expected?

Or do you have a feature suggestion?

Feel free to create an issue here!
If possible, try to give as much information as possible, as described within the ISSUE_TEMPLATE.md file.

#### Contributing with code

##### Prerequisites

- A Linux or Unix-based development environment
- Git
- Node.js, a JDK, the Android SDK, and Gradle. See the [build guide](BUILD.md) for toolchain setup. npm installs the project's Cordova CLI.
- An Android 7.0 (API 24) or newer device with Bluetooth for device testing. Use a compatible vehicle and Bluetooth OBD-II dongle to test vehicle features. Account and remote features require an internet connection.

##### First-time setup

Fork the [EVNotify repository](https://github.com/EVNotify/EVNotify) if you plan to submit a pull request, then clone your fork. For a local build, you can clone the project directly.

From the repository root, install dependencies and create the runtime configuration if you don't already have one.

```sh
cd app
npm install
if [ ! -f www/client.js ]; then
  cp www/client.js.example www/client.js
fi
```

Cordova loads `app/www/client.js` at runtime. Use the [tracked example](app/www/client.js.example) to update an existing local configuration. If you have an older `app/client.js`, migrate its settings to `app/www/client.js` before building. Follow the [Android configuration instructions](BUILD.md#android) for Firebase and maps.

##### Build and test

From `app`, rebuild the JavaScript bundle after frontend changes and use the project's Android build command.

```sh
./node_modules/.bin/rollup -c
npm run build:android
```

The debug APK is written to `app/platforms/android/app/build/outputs/apk/debug/app-debug.apk`. To build and launch on a connected device, enable USB debugging and run `npm run launch:android` from `app` after bundling.

#### Contributing rules

You want to extend / improve EVNotify? And want to send a suggestion of your code to be implemented for everyone? Nice!

Here are some small things, you should keep in mind, before contributing.

- Fork your own copy of EVNotify. Do not clone the project directly if you want to contribute!
- You've created something new? Or changed something? Write documentation to it, write good comments!
- Run `npm test` from `app` before submitting a pull request. The Android regression harnesses use `java` and `javac`.
- The app is working, you've documented everything? Cool! Time to publish it. Create a pull request from your Fork to the official version!
- Follow the Pull Request. Changes may be requested from me.
- Keep up the good work and make EVNotify even better!

#### Questions?
You need help? Create issues or contact me via mail (info(at)evnotify.de).
