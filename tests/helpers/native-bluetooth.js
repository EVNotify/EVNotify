const fs = require('fs');
const path = require('path');

function member(source, signature) {
    const start = source.indexOf('    ' + signature);
    if (start < 0) throw new Error('Missing native member: ' + signature);
    const end = source.indexOf('\n    }', start);
    if (end < 0) throw new Error('Missing native member end: ' + signature);
    return source.slice(start, end + 6);
}

// Compile actual patched Java against lightweight platform stubs.
module.exports = function nativeHarness(source) {
    const header = 'public class BluetoothSerial extends CordovaPlugin {';
    const fields = source.slice(source.indexOf(header) + header.length, source.indexOf('    @Override'));
    const methods = [
        'public boolean execute(', 'private boolean needsAndroidSPermission(',
        'private void unsubscribe(', 'private void sendRawDataToSubscriber(',
        'private void sendDataToSubscriber(', 'private int available(',
        'private String read()', 'private String readUntil('
    ].map(signature => member(source, signature)).join('\n\n');
    return fs.readFileSync(path.join(__dirname, '../fixtures/BluetoothCleanupHarness.java'), 'utf8')
        .replace('/* ACTUAL_PLUGIN_FIELDS */', fields)
        .replace('/* ACTUAL_PLUGIN_METHODS */', methods);
};

module.exports.connection = function connectionHarness(serial, service) {
    const members = [
        'public synchronized void start()', 'private void connectionFailed()', 'private class ConnectThread extends Thread'
    ].map(signature => member(service, signature)).join('\n\n');
    return fs.readFileSync(path.join(__dirname, '../fixtures/BluetoothConnectHarness.java'), 'utf8')
        .replace('/* ACTUAL_SERVICE_MEMBERS */', () => members)
        .replace('/* ACTUAL_FAILURE_CALLBACK */', () => member(serial, 'private void notifyConnectionLost(String error)'));
};
