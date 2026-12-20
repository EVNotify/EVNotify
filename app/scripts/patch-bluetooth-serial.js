#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

// Refuse unknown sources instead of silently shipping an unpatched plugin.
function replaceRequired(source, original, replacement) {
  if (source.includes(replacement)) return source;
  if (!source.includes(original)) {
    throw new Error('patch-bluetooth-serial: expected block not found: ' + original.trim().slice(0, 100));
  }
  return source.replace(original, replacement);
}

const original = [
  '            // Always cancel discovery because it will slow down a connection',
  '            mAdapter.cancelDiscovery();'
].join('\n');

const replacement = [
  '            // Always cancel discovery because it will slow down a connection',
  '            try {',
  '                mAdapter.cancelDiscovery();',
  '            } catch (SecurityException e) {',
  '                Log.w(TAG, "Missing Bluetooth scan permission while cancelling discovery. Continuing connection.", e);',
  '            }'
].join('\n');

const previousReplacement = [
  '            // Always cancel discovery because it will slow down a connection',
  '            try {',
  '                mAdapter.cancelDiscovery();',
  '            } catch (SecurityException e) {',
  '                Log.e(TAG, "Missing Bluetooth scan permission while connecting.", e);',
  '                connectionFailed();',
  '                return;',
  '            }'
].join('\n');

const serialPatches = [{
  original: [
    '    // Android 23 requires user to explicitly grant permission for location to discover unpaired',
    '    private static final String ACCESS_COARSE_LOCATION = Manifest.permission.ACCESS_COARSE_LOCATION;',
    '    private static final int CHECK_PERMISSIONS_REQ_CODE = 2;',
    '    private CallbackContext permissionCallback;'
  ].join('\n'),
  replacement: [
    '    // Android 12 requires runtime Bluetooth permissions for paired device access.',
    '    private static final String BLUETOOTH_CONNECT = Manifest.permission.BLUETOOTH_CONNECT;',
    '    private static final String BLUETOOTH_SCAN = Manifest.permission.BLUETOOTH_SCAN;',
    '    private static final int CHECK_BLUETOOTH_CONNECT_REQ_CODE = 3;',
    '    private static final int CHECK_BLUETOOTH_SCAN_REQ_CODE = 4;',
    '    private String permissionAction;',
    '    private CordovaArgs permissionArgs;',
    '    private static final String ACCESS_COARSE_LOCATION = Manifest.permission.ACCESS_COARSE_LOCATION;',
    '    private static final int CHECK_PERMISSIONS_REQ_CODE = 2;',
    '    private CallbackContext permissionCallback;'
  ].join('\n')
}, {
  original: [
    '        boolean validAction = true;',
    '',
    '        if (action.equals(LIST)) {'
  ].join('\n'),
  replacement: [
    '        boolean validAction = true;',
    '',
    '        if (needsAndroidSPermission(BLUETOOTH_CONNECT, callbackContext, action, args, CHECK_BLUETOOTH_CONNECT_REQ_CODE)) {',
    '            return true;',
    '        }',
    '',
    '        if (action.equals(LIST)) {'
  ].join('\n')
}, {
  original: [
    '        } else if (action.equals(DISCOVER_UNPAIRED)) {',
    '',
    '            if (cordova.hasPermission(ACCESS_COARSE_LOCATION)) {'
  ].join('\n'),
  replacement: [
    '        } else if (action.equals(DISCOVER_UNPAIRED)) {',
    '',
    '            if (needsAndroidSPermission(BLUETOOTH_SCAN, callbackContext, action, args, CHECK_BLUETOOTH_SCAN_REQ_CODE)) {',
    '                return true;',
    '            }',
    '            if (cordova.hasPermission(ACCESS_COARSE_LOCATION)) {'
  ].join('\n')
}, {
  original: [
    '        return validAction;',
    '    }',
    '',
    '    @Override',
    '    public void onActivityResult'
  ].join('\n'),
  replacement: [
    '        return validAction;',
    '    }',
    '',
    '    private boolean needsAndroidSPermission(String permission, CallbackContext callbackContext, String action, CordovaArgs args, int requestCode) {',
    '        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.S || cordova.hasPermission(permission)) {',
    '            return false;',
    '        }',
    '',
    '        permissionCallback = callbackContext;',
    '        permissionAction = action;',
    '        permissionArgs = args;',
    '        cordova.requestPermission(this, requestCode, permission);',
    '        return true;',
    '    }',
    '',
    '    @Override',
    '    public void onActivityResult'
  ].join('\n')
}, {
  original: [
    '                LOG.d(TAG, "User *rejected* location permission");',
    '                this.permissionCallback.sendPluginResult(new PluginResult(',
    '                        PluginResult.Status.ERROR,',
    '                        "Location permission is required to discover unpaired devices.")'
  ].join('\n'),
  replacement: [
    '                LOG.d(TAG, "User *rejected* permission");',
    '                this.permissionCallback.sendPluginResult(new PluginResult(',
    '                        PluginResult.Status.ERROR,',
    '                        "Bluetooth permission is required.")'
  ].join('\n')
}, {
  original: [
    '        switch(requestCode) {',
    '            case CHECK_PERMISSIONS_REQ_CODE:'
  ].join('\n'),
  replacement: [
    '        switch(requestCode) {',
    '            case CHECK_BLUETOOTH_CONNECT_REQ_CODE:',
    '            case CHECK_BLUETOOTH_SCAN_REQ_CODE:',
    '                LOG.d(TAG, "User granted bluetooth permission");',
    '                execute(permissionAction, permissionArgs, permissionCallback);',
    '                permissionAction = null;',
    '                permissionArgs = null;',
    '                permissionCallback = null;',
    '                break;',
    '            case CHECK_PERMISSIONS_REQ_CODE:'
  ].join('\n')
}];

const subscriptionActions = `        } else if (action.equals(SUBSCRIBE)) {

            delimiter = args.getString(0);
            dataAvailableCallback = callbackContext;

            PluginResult result = new PluginResult(PluginResult.Status.NO_RESULT);
            result.setKeepCallback(true);
            callbackContext.sendPluginResult(result);

        } else if (action.equals(UNSUBSCRIBE)) {

            delimiter = null;

            // send no result, so Cordova won't hold onto the data available callback anymore
            PluginResult result = new PluginResult(PluginResult.Status.NO_RESULT);
            dataAvailableCallback.sendPluginResult(result);
            dataAvailableCallback = null;

            callbackContext.success();

        } else if (action.equals(SUBSCRIBE_RAW)) {

            rawDataAvailableCallback = callbackContext;

            PluginResult result = new PluginResult(PluginResult.Status.NO_RESULT);
            result.setKeepCallback(true);
            callbackContext.sendPluginResult(result);

        } else if (action.equals(UNSUBSCRIBE_RAW)) {

            rawDataAvailableCallback = null;

            callbackContext.success();

`;

const lockedSubscriptions = `        } else if (action.equals(SUBSCRIBE)) {

            synchronized (subscriptionLock) {
                delimiter = args.getString(0);
                dataAvailableCallback = callbackContext;
                PluginResult result = new PluginResult(PluginResult.Status.NO_RESULT);
                result.setKeepCallback(true);
                callbackContext.sendPluginResult(result);
            }

        } else if (action.equals(SUBSCRIBE_RAW)) {

            synchronized (subscriptionLock) {
                rawDataAvailableCallback = callbackContext;
                PluginResult result = new PluginResult(PluginResult.Status.NO_RESULT);
                result.setKeepCallback(true);
                callbackContext.sendPluginResult(result);
            }

`;

const rawDelivery = `    private void sendRawDataToSubscriber(byte[] data) {
        if (data != null && data.length > 0) {
            PluginResult result = new PluginResult(PluginResult.Status.OK, data);
            result.setKeepCallback(true);
            rawDataAvailableCallback.sendPluginResult(result);
        }
    }`;

const formattedDelivery = `    private void sendDataToSubscriber() {
        String data = readUntil(delimiter);
        if (data != null && data.length() > 0) {
            PluginResult result = new PluginResult(PluginResult.Status.OK, data);
            result.setKeepCallback(true);
            dataAvailableCallback.sendPluginResult(result);

            sendDataToSubscriber();
        }
    }`;

function patchBluetoothSerialService(source) {
  if (source.includes(previousReplacement)) source = source.replace(previousReplacement, replacement);
  source = replaceRequired(source, original, replacement);
  const connectSocket = `                mmSocket.connect();
                Log.i(TAG,"Connected");`;
  return replaceRequired(source, `${connectSocket}
            } catch (IOException e) {`, `${connectSocket}
            } catch (SecurityException e) {
                Log.e(TAG, "Bluetooth socket connection denied.", e);
                connectionFailed();
                return;
            } catch (IOException e) {`);
}

function patchBluetoothSerial(source) {
  for (const patch of serialPatches) source = replaceRequired(source, patch.original, patch.replacement);
  source = replaceRequired(source,
    '    private CallbackContext dataAvailableCallback;',
    '    private final Object subscriptionLock = new Object();\n    private CallbackContext dataAvailableCallback;');
  source = replaceRequired(source, '        LOG.d(TAG, "action = " + action);', `        LOG.d(TAG, "action = " + action);

        // Cleanup touches callbacks only, even without an adapter or permission.
        if (action.equals(UNSUBSCRIBE) || action.equals(UNSUBSCRIBE_RAW)) {
            unsubscribe(action.equals(UNSUBSCRIBE_RAW), callbackContext);
            return true;
        }`);
  source = replaceRequired(source, subscriptionActions, lockedSubscriptions);
  source = replaceRequired(source, '    private void notifyConnectionLost(String error) {', `    private void unsubscribe(boolean raw, CallbackContext callbackContext) {
        synchronized (subscriptionLock) {
            CallbackContext subscription = raw ? rawDataAvailableCallback : dataAvailableCallback;
            if (raw) {
                rawDataAvailableCallback = null;
            } else {
                dataAvailableCallback = null;
                delimiter = null;
            }
            if (subscription != null) {
                PluginResult result = new PluginResult(PluginResult.Status.NO_RESULT);
                result.setKeepCallback(false);
                subscription.sendPluginResult(result);
            }
        }
        callbackContext.success();
    }

    private void notifyConnectionLost(String error) {`);
  source = replaceRequired(source, `                    if (dataAvailableCallback != null) {
                        sendDataToSubscriber();
                    }`, `                    // The delivery method checks callback state under subscriptionLock.
                    sendDataToSubscriber();`);
  source = replaceRequired(source, `                    if (rawDataAvailableCallback != null) {
                        byte[] bytes = (byte[]) msg.obj;
                        sendRawDataToSubscriber(bytes);
                    }`, `                    // The delivery method checks callback state under subscriptionLock.
                    byte[] bytes = (byte[]) msg.obj;
                    sendRawDataToSubscriber(bytes);`);
  source = replaceRequired(source, rawDelivery, `    private void sendRawDataToSubscriber(byte[] data) {
        synchronized (subscriptionLock) {
            if (rawDataAvailableCallback != null && data != null && data.length > 0) {
                PluginResult result = new PluginResult(PluginResult.Status.OK, data);
                result.setKeepCallback(true);
                rawDataAvailableCallback.sendPluginResult(result);
            }
        }
    }`);
  source = replaceRequired(source, formattedDelivery, `    private void sendDataToSubscriber() {
        synchronized (subscriptionLock) {
            while (dataAvailableCallback != null && delimiter != null) {
                String data = readUntil(delimiter);
                if (data == null || data.length() == 0) return;
                PluginResult result = new PluginResult(PluginResult.Status.OK, data);
                result.setKeepCallback(true);
                dataAvailableCallback.sendPluginResult(result);
            }
        }
    }`);
  return source;
}

function hook(context) {
  if (!context.opts.platforms || !context.opts.platforms.includes('android')) return;
  const root = context.opts.projectRoot;
  const files = [];
  for (const [file, transform] of [
    ['BluetoothSerial.java', patchBluetoothSerial],
    ['BluetoothSerialService.java', patchBluetoothSerialService]
  ]) {
    for (const directory of [
      'plugins/cordova-plugin-bluetooth-serial/src/android/com/megster/cordova',
      'platforms/android/app/src/main/java/com/megster/cordova'
    ]) {
      const target = path.join(root, directory, file);
      if (!fs.existsSync(target)) {
        throw new Error('patch-bluetooth-serial: missing Android plugin file ' + target + '. Restore the plugin and prepare again.');
      }
      const source = fs.readFileSync(target, 'utf8');
      const patched = transform(source);
      if (source !== patched) files.push({ target, patched });
    }
  }

  const manifestFile = path.join(root, 'platforms/android/app/src/main/AndroidManifest.xml');
  const manifest = require('cordova-common').xmlHelpers.parseElementtreeSync(manifestFile);
  const [legacyBluetooth, ...duplicates] = manifest.findall('uses-permission').filter(permission =>
    permission.get('android:name') === 'android.permission.BLUETOOTH');
  if (!legacyBluetooth) throw new Error('patch-bluetooth-serial: legacy BLUETOOTH permission missing from AndroidManifest.xml. Restore the plugin.');

  // MIUI on Android 12 checks this legacy permission when connecting an RFCOMM socket (issue #323).
  // Cordova can reinsert the plugin's original declaration on each prepare.
  if (duplicates.length || legacyBluetooth.get('android:maxSdkVersion') !== '32') {
    for (const duplicate of duplicates) {
      for (const [name, value] of Object.entries(duplicate.attrib)) legacyBluetooth.set(name, value);
      manifest.getroot().remove(duplicate);
    }
    legacyBluetooth.set('android:maxSdkVersion', '32');
    files.push({ target: manifestFile, patched: manifest.write({ indent: 4 }) + '\n' });
  }

  // Validate every target before changing any installed/generated file.
  for (const { target, patched } of files) fs.writeFileSync(target, patched);
}

module.exports = hook;
module.exports.patchBluetoothSerial = patchBluetoothSerial;
module.exports.patchBluetoothSerialService = patchBluetoothSerialService;
