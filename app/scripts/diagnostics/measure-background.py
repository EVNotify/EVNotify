#!/usr/bin/env python3
"""Measure diagnostic timer/bridge callbacks without WebView debugging attached."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('label')
parser.add_argument('--serial', required=True)
parser.add_argument('--output', type=Path, required=True)
parser.add_argument('--no-lock', action='store_true', help='Use for the lifecycle negative control')
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)


def adb(*arguments):
    return subprocess.run(['adb', '-s', args.serial, *arguments], check=True,
                          capture_output=True, text=True, timeout=30).stdout.strip()


def now():
    return int(adb('shell', 'date +%s%3N'))


def active():
    return 'isForeground=true' in adb('shell', 'dumpsys', 'activity', 'services', 'com.evnotify.app')


def wait_unlocked():
    deadline = time.monotonic() + 300
    while 'mIsShowing=true' in adb('shell', 'dumpsys', 'window', 'policy'):
        assert time.monotonic() < deadline, 'Manual unlock required; resume measurement aborted'
        time.sleep(2)


log_path = args.output / (args.label + '.log')
phases = []
with log_path.open('w') as log:
    # Stream to disk: a busy device's logcat ring can discard earlier phases.
    stream = subprocess.Popen(['adb', '-s', args.serial, 'logcat', '-T', '1', '-v', 'brief',
                               'EVNotifyProbe:I', 'EVNotifyBackground:E', 'AndroidRuntime:E',
                               'chromium:E', '*:S'], stdout=log, stderr=subprocess.STDOUT)
    try:
        adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
        adb('shell', 'wm', 'dismiss-keyguard')
        wait_unlocked()
        adb('shell', 'am', 'force-stop', 'com.evnotify.app')
        started = now()
        adb('shell', 'am', 'start', '-W', '-n', 'com.evnotify.app/.MainActivity')
        pid = adb('shell', 'pidof', 'com.evnotify.app')
        time.sleep(6)
        assert 'EVN_BACKGROUND_PROBE ' in log_path.read_text(), 'No foreground probes: invalid setup'
        assert active(), 'Monitoring service absent: invalid setup'

        def phase(name, duration):
            print(name + ': ' + str(duration) + 's', flush=True)
            begin = now()
            time.sleep(duration)
            phases.append(dict(name=name, start=begin, end=now(), serviceActive=active()))

        def resume():
            adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
            adb('shell', 'wm', 'dismiss-keyguard')
            print('Waiting for manual unlock if the keyguard is secure', flush=True)
            wait_unlocked()
            adb('shell', 'am', 'start', '-W', '-n', 'com.evnotify.app/.MainActivity')

        phase('foreground', 12)
        adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
        phase('home', 20)
        resume()
        phase('resumed', 12)
        if not args.no_lock:
            adb('shell', 'input', 'keyevent', 'KEYCODE_SLEEP')
            phase('locked_from_foreground', 30)
            resume()
            phase('resumed_after_lock', 12)
        adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
        phase('home_again', 8)
        resume()
        phase('final_resume', 8)
    finally:
        stream.terminate()
        stream.wait(timeout=10)

trace = log_path.read_text()
records = [json.loads(match[1]) for match in re.finditer(r'EVN_BACKGROUND_PROBE (\{[^\n]+\})', trace)]
records = [record for record in records if record['wall'] >= started]
summary = []
for phase_data in phases:
    data = dict(phase_data)
    for timer in ('interval', 'timeout'):
        samples = [r for r in records if r['timer'] == timer and phase_data['start'] <= r['wall'] <= phase_data['end']]
        times = [phase_data['start']] + [r['wall'] for r in samples] + [phase_data['end']]
        data[timer] = dict(samples=len(samples), maxSilenceMs=max(b-a for a, b in zip(times, times[1:])),
                           maxRoundtripMs=max((r['roundtrip'] for r in samples), default=0))
    summary.append(data)
result = dict(label=args.label, pid=pid, phases=summary,
              probeFailures=trace.count('EVN_BACKGROUND_PROBE_FAILURE'),
              processStillRunning=adb('shell', 'pidof', 'com.evnotify.app') == pid)
(args.output / (args.label + '.json')).write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result, indent=2))
