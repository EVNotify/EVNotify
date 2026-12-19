const fs = require('fs');
const path = require('path');

// Compile the actual patched execute/subscription methods, not JavaScript mocks.
module.exports = function nativeHarness(source) {
    function method(signature) {
        const start = source.indexOf('    ' + signature);
        if (start < 0) throw new Error('Missing native method: ' + signature);
        const end = source.indexOf('\n    }', start);
        if (end < 0) throw new Error('Missing native method end: ' + signature);
        return source.slice(start, end + 6);
    }
    const header = 'public class BluetoothSerial extends CordovaPlugin {';
    const fields = source.slice(source.indexOf(header) + header.length, source.indexOf('    @Override'));
    const methods = [
        'public boolean execute(', 'private boolean needsAndroidSPermission(',
        'private void unsubscribe(', 'private void sendRawDataToSubscriber(',
        'private void sendDataToSubscriber(', 'private int available(',
        'private String read()', 'private String readUntil('
    ].map(method).join('\n\n');
    return fs.readFileSync(path.join(__dirname, '../fixtures/BluetoothCleanupHarness.java'), 'utf8')
        .replace('/* ACTUAL_PLUGIN_FIELDS */', fields)
        .replace('/* ACTUAL_PLUGIN_METHODS */', methods);
};
