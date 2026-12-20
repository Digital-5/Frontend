"""Private Android host worker, staged by run.py. Never attach to an existing device."""
import hashlib
import http.client
import json
from pathlib import Path
import re
import os
import signal
import subprocess
import sys
import zipfile

from devices import devices
from journey import Fail, journey


def artifact(path, sha):
    if not re.fullmatch('[a-f0-9]{64}', sha):
        raise Fail('require build-provenance SHA-256 for candidate APK')
    if path.suffix != '.apk' or not path.is_file() or path.resolve() != path.absolute():
        raise Fail('need a regular non-linked APK')
    with path.open('rb') as f:
        actual = hashlib.file_digest(f, 'sha256').hexdigest()
    if actual != sha:
        raise Fail('candidate APK digest mismatch')
    with zipfile.ZipFile(path) as z:
        if not any(x.filename == 'assets/index.android.bundle' and x.file_size for x in z.infolist()) or not any(
            x.filename.startswith('lib/x86_64/') and x.filename.endswith('.so') and x.file_size
            for x in z.infolist()
        ):
            raise Fail('need standalone x86_64 app, not a Metro shell')
    return actual


def readiness(port, proof):
    if type(port) is not int or not 1024 <= port <= 65535 or not re.fullmatch('[a-f0-9]{32}', proof):
        raise Fail('invalid private relay lease')
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        conn.request('GET', '/api/v1/actuator/health/readiness')
        response = conn.getresponse()
        if (response.status != 200 or response.getheader('X-Test-Lease') != proof
                or json.loads(response.read(4096)).get('status') != 'UP'):
            raise Fail('cannot confirm this run’s relay on loopback')
    finally:
        conn.close()


def work(root, sdk, image, mode, sha=None):
    apk = root / 'candidate.apk'
    port = None
    if mode == 'journey':
        artifact(apk, sha)
        port, proof = json.loads((root / 'relay.json').read_text('ascii'))
        try:
            readiness(port, proof)  # Windows localhost must forward to this exact relay.
        except OSError:
            raise Fail('Android host cannot reach the private relay over loopback') from None
    elif mode != 'boot':
        raise Fail('unknown worker mode')
    state = root / 'state'
    state.mkdir(mode=0o700)  # Never reuse AVDs, adb keys or device logs.
    with devices(state, sdk, image, ['Alice', 'Bob']) as pair:
        if not all(d.cmd('shell', 'getprop', 'sys.boot_completed') == '1' for d in pair):
            raise Fail('two concurrent ready guests required')
        if port is not None:
            for d in pair:
                d.install(apk, port)
            journey(*pair, mark=lambda phase: print('observed', phase, flush=True))
    print('NATIVE_UI_COMPLETE' if mode == 'journey' else 'TWO_GUEST_BOOT_ONLY', flush=True)


if __name__ == '__main__':
    try:
        sdk, image, mode, *rest = sys.argv[1:]
        if os.name == 'posix':
            def stop(signum, frame):
                raise Fail('Android worker interrupted or exceeded deadline')
            signal.signal(signal.SIGTERM, stop)
            signal.signal(signal.SIGALRM, stop)
            signal.alarm(1380 if mode == 'journey' else 535)
        work(Path(__file__).resolve().parent, Path(sdk), image, mode, *rest)
    except Fail as e:
        sys.exit('BLOCK/FAIL: ' + str(e))
    except (OSError, ValueError, TypeError, zipfile.BadZipFile, subprocess.SubprocessError) as e:
        sys.exit('BLOCK/FAIL: Android worker: ' + type(e).__name__)
