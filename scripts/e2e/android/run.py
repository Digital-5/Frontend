#!/usr/bin/env python3
"""Run the native journey on a pair supplied by the disposable fixture owner."""
import argparse
import getpass
import http.client
import json
from pathlib import Path
import re
import shlex
import subprocess
import sys
import warnings

from journey import APP, Fail, journey


def transports(listing, serials):
    if len(set(serials)) != 2 or not all(re.fullmatch(r'emulator-[0-9]+', s) for s in serials):
        raise Fail('require two distinct emulator serials from the owner')
    header, *rows = listing.splitlines()
    if header != 'List of devices attached' or len(rows) != 2:
        raise Fail('private adb inventory must contain exactly the designated pair')
    found = {}
    for row in rows:
        serial, state, *fields = row.split()
        ids = [x.removeprefix('transport_id:') for x in fields if x.startswith('transport_id:')]
        if serial not in serials or state != 'device' or len(ids) != 1 or not re.fullmatch('[1-9][0-9]*', ids[0]):
            raise Fail('missing or unexpected transport on private adb server')
        found[serial] = ids[0]
    if len(set(found.values())) != 2:
        raise Fail('ambiguous adb transport')
    return [found[s] for s in serials]


def owned_command(name, args):
    # Check the launch nonce inside the same shell that would perform the action.
    return f'[ "$(getprop ro.boot.qemu.avd_name)" = {shlex.quote(name)} ] && ' + shlex.join(args)


def reverse_matches(listing, port):
    routes = [r.split()[1:] for r in listing.splitlines() if r.split()[1:2] == ['tcp:18880']]
    return routes == [['tcp:18880', f'tcp:{port}']]


def adb(args):
    p = subprocess.run(args, capture_output=True, stdin=subprocess.DEVNULL, timeout=30)
    if p.returncode: raise Fail('adb command failed (transport lost or ownership check refused)')
    return p.stdout.decode('utf-8').strip()


class Guest:
    def __init__(self, base, tid, name):
        self.adb, self.name = [*base, '-t', tid], name

    def shell(self, *args):
        return adb([*self.adb, 'shell', '-T', owned_command(self.name, args)])

    def hierarchy(self):
        # A fresh PTY streams the hierarchy; never leave a signup form in a dump file.
        return adb([*self.adb, 'shell', '-tt', owned_command(self.name, ['uiautomator', 'dump', '/dev/tty'])])

    def check(self, sha, port):
        if self.shell('getprop', 'sys.boot_completed') != '1': raise Fail('guest not booted')
        path = self.shell('pm', 'path', APP)
        if not re.fullmatch(r'package:/data/app/[^\s]+/base\.apk', path): raise Fail('need standalone installed APK')
        if self.shell('sha256sum', path.removeprefix('package:')).split()[0] != sha: raise Fail('wrong installed APK')
        if not reverse_matches(adb([*self.adb, 'reverse', '--list']), port): raise Fail('wrong reverse mapping')


def relay(directory):
    port = int((directory / 'bound-port').read_text('ascii'))
    proof = (directory / 'lease-proof').read_text('ascii')
    if not 1024 <= port <= 65535 or not re.fullmatch('[0-9a-f]{32}', proof): raise Fail('invalid fixture lease')
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        conn.request('GET', '/api/v1/actuator/health/readiness')
        r = conn.getresponse()
        if r.status != 200 or r.getheader('X-Test-Lease') != proof or json.loads(r.read(4096))['status'] != 'UP':
            raise Fail('readiness did not identify this relay')
    finally:
        conn.close()
    return port


def private_entry(role):
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise Fail('private local terminal required')
    instruction = ('Enter the relay setup code directly on Bob.' if role == 'Bob' else
                   'Create an invitation in Bob’s settings, enter it directly on Alice and return Bob to chats.')
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)
        try:
            ready = getpass.getpass(f'{instruction} Hide the keyboard; do not submit. Type READY here, never a code: ')
        except (EOFError, getpass.GetPassWarning):
            raise Fail('private confirmation unavailable') from None
    if ready != 'READY':
        raise Fail('private entry not confirmed')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--adb', default='adb')
    p.add_argument('--adb-port', type=int, required=True)
    for role in ('alice', 'bob'):
        p.add_argument('--' + role, nargs=2, metavar=('SERIAL', 'LAUNCH_NAME'), required=True)
    p.add_argument('--relay-dir', type=Path, required=True)
    p.add_argument('--sha256', required=True, help='builder digest of the standalone loopback APK')
    a = p.parse_args()
    if not 1024 <= a.adb_port <= 65535 or a.adb_port == 5037: raise Fail('require non-default private adb port')
    if not re.fullmatch('[a-f0-9]{64}', a.sha256): raise Fail('require builder SHA-256')
    for role, (_, name) in zip(('Alice','Bob'), (a.alice, a.bob)):
        if not re.fullmatch('d5' + role + '[0-9a-f]{32}', name): raise Fail('require fresh role-specific launch name')
    port = relay(a.relay_dir)
    base = [a.adb, '-H', '127.0.0.1', '-P', str(a.adb_port)]
    ids = transports(adb([*base, 'devices', '-l']), [a.alice[0], a.bob[0]])
    pair = [Guest(base, tid, name) for tid, (_, name) in zip(ids, (a.alice, a.bob))]
    for guest in pair: guest.check(a.sha256, port)
    for guest in pair:
        if 'Error' in guest.shell('am', 'start', '-W', '-n', APP + '/.MainActivity'): raise Fail('launch failed')
    journey(*pair, private_entry, mark=lambda phase: print('observed', phase, flush=True))
    print('NATIVE_UI_COMPLETE', flush=True)


if __name__ == '__main__':
    try: main()
    except (Fail, OSError, ValueError, IndexError, KeyError, subprocess.SubprocessError, http.client.HTTPException) as exc:
        sys.exit('BLOCK/FAIL: ' + (str(exc) if isinstance(exc, Fail) else type(exc).__name__))
