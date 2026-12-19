#!/usr/bin/env python3
"""Create an unsigned diagnostic APK without modifying the normal APK or sources."""
import argparse
from pathlib import Path
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('input_apk', type=Path)
parser.add_argument('output_apk', type=Path)
args = parser.parse_args()
if args.input_apk.resolve() == args.output_apk.resolve():
    parser.error('Input and diagnostic output must be different files')
canary = (Path(__file__).parent / 'diagnostics/background-canary.js').read_bytes()
bundle = 'assets/www/js/bundle.js'
with zipfile.ZipFile(args.input_apk) as source:
    if bundle not in source.namelist():
        parser.error('Input APK does not contain the application bundle')
    with zipfile.ZipFile(args.output_apk, 'w') as target:
        for info in source.infolist():
            if info.filename.startswith('META-INF/') and info.filename.upper().endswith(('.RSA', '.DSA', '.EC', '.SF', '.MF')):
                continue
            data = source.read(info)
            if info.filename == bundle:
                data += b'\n;' + canary
            target.writestr(info, data)
print('Diagnostic APK created; align and sign it before installing. Normal release unchanged.')
