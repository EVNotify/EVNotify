#!/usr/bin/env python3
"""Toggle scoped console logging in generated Cordova code for diagnostic APKs."""
import argparse
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
parser.add_argument('--restore', action='store_true')
args = parser.parse_args()
begin = '    // BEGIN EVNOTIFY DIAGNOSTIC CONSOLE\n'
end = '    // END EVNOTIFY DIAGNOSTIC CONSOLE\n'
hook = begin + '''    @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
        if (message.message().startsWith("EVN_BACKGROUND_PROBE")) {
            android.util.Log.i("EVNotifyProbe", message.message());
            return true;
        }
        return super.onConsoleMessage(message);
    }
''' + end
source = args.source.read_text()
if begin in source:
    start = source.index(begin)
    stop = source.index(end, start) + len(end)
    source = source[:start] + source[stop:]
if not args.restore:
    marker = 'public class SystemWebChromeClient extends WebChromeClient'
    position = source.index('{', source.index(marker)) + 1
    source = source[:position] + '\n' + hook + source[position:]
args.source.write_text(source)
print('Diagnostic console ' + ('removed' if args.restore else 'enabled'))
