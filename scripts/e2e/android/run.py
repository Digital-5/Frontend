#!/usr/bin/env python3
"""Native protected-inbox acceptance on Linux/WSL. See README.md for build inputs."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess as sp
import sys
import tarfile
import tempfile
import time
from xml.etree import ElementTree as ET
import zipfile

from android_host import artifact, readiness
from journey import Fail

HERE = Path(__file__).resolve().parent
FRONTEND = HERE.parents[2]
STOCK = 'android-36.1/google_apis_playstore/x86_64'
SOURCES = ('pom.xml', 'src/main/java', 'src/main/resources/db/migration',
           'src/test/resources/application.properties')


def stage(out, backend, ref):
    git = ['git', '-C', str(backend)]
    tree = sp.check_output([*git, 'rev-parse', '--verify', '--end-of-options', ref + '^{tree}'],
                           text=True, timeout=10).strip()
    with sp.Popen([*git, 'archive', tree, '--', *SOURCES], stdout=sp.PIPE) as g:
        with tarfile.open(fileobj=g.stdout, mode='r|') as archive:
            for m in archive:
                if m.isdir():
                    continue
                if not m.isfile() or not (m.name in (SOURCES[0], SOURCES[3]) or re.fullmatch(
                    r'src/(?:main/java/(?:\w+/)*\w+\.java|main/resources/db/migration/[\w.-]+\.sql)', m.name
                )):
                    raise Fail('unexpected relay source entry')
                dest = out / m.name
                dest.parent.mkdir(parents=True, exist_ok=True)
                source = archive.extractfile(m)
                if source is None:
                    raise Fail('missing backend input')
                with source, dest.open('xb') as f:
                    shutil.copyfileobj(source, f)
        if g.wait():
            raise Fail('could not stage backend tree')
    dest = out / 'src/test/java/com/digital5/NativeLeaseTest.java'
    dest.parent.mkdir(parents=True)
    shutil.copyfile(HERE / dest.name, dest)
    print('Relay source tree:', tree, flush=True)


@contextmanager
def relay(a):
    java = os.environ.get('JAVA_HOME')
    mvn = shutil.which(os.environ.get('MVN', 'mvn'))
    if not java or not (Path(java) / 'bin/java').is_file() or not mvn:
        raise Fail('need JDK 21 JAVA_HOME and Maven (PATH or MVN)')
    with tempfile.TemporaryDirectory(prefix='native-relay-') as tmp:
        out = Path(tmp)
        stage(out, a.backend, a.backend_ref)
        for d in ('home', 'tmp'):
            (out / d).mkdir()
        repo = out / 'm2'
        if a.m2:
            # Supply a dependencies-only repository, not a Maven home or settings file.
            if not (a.m2 / 'org/apache/maven').is_dir():
                raise Fail('--m2 must be a prewarmed Maven repository')
            shutil.copytree(a.m2, repo, symlinks=True)
            if any(p.is_symlink() for p in repo.rglob('*')):
                raise Fail('linked cache entry; require a self-contained dependency cache')
        settings = out / 'settings.xml'
        settings.write_text('<settings><mirrors><mirror><id>central-only</id><mirrorOf>*</mirrorOf>'
                            '<url>https://repo.maven.apache.org/maven2</url></mirror></mirrors></settings>')
        env = {'HOME': str(out / 'home'), 'JAVA_HOME': java, 'TMPDIR': str(out / 'tmp'),
               'PATH': java + '/bin:/usr/bin:/bin', 'MAVEN_SKIP_RC': '1', 'LANG': 'C.UTF-8',
               'JAVA_TOOL_OPTIONS': f'-Duser.home="{out}/home" -Djava.io.tmpdir="{out}/tmp"'}
        args = [mvn, *(['-o'] if a.m2 else []), '-B', '-ntp', '-s', settings, '-gs', settings,
                f'-Dmaven.repo.local={repo}', '-Dtest=NativeLeaseTest#serveUntilReleased', 'test']
        proof = secrets.token_hex(16)
        (out / 'lease-proof').write_text(proof, encoding='ascii')
        with (out / 'build.log').open('wb') as log:
            proc = sp.Popen(args, cwd=out, env=env, stdin=sp.DEVNULL, stdout=log, stderr=sp.STDOUT,
                            start_new_session=True)
            try:
                lease = out / 'bound-port'
                end = time.monotonic() + (150 if a.m2 else 360)
                while not lease.exists():
                    if proc.poll() is not None or time.monotonic() > end:
                        raise Fail('backend did not publish port; check JDK, dependencies and candidate sources')
                    time.sleep(.35)
                port = int(lease.read_text('ascii'))
                readiness(port, proof)
                print('Owned relay: loopback HTTP readiness 200 UP', flush=True)
                yield (port, proof)
                (out / 'released').touch()
                rc = proc.wait(timeout=40)
                report = ET.parse(out / 'target/surefire-reports/TEST-com.digital5.NativeLeaseTest.xml').getroot()
                if rc or [report.get(k) for k in ('tests', 'errors', 'failures', 'skipped')] != ['1', '0', '0', '0']:
                    raise Fail('relay fixture did not finish cleanly')
            finally:
                if proc.poll() is None:
                    try:
                        os.killpg(proc.pid, signal.SIGTERM)
                        proc.wait(timeout=10)
                    except sp.TimeoutExpired:
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait()


def windows_local_path(path):
    if not re.match(r'^[a-zA-Z]:\\', path):
        raise Fail('Windows guest state must be on a local drive, not UNC')
    return path


def host_path(a, p):
    path = str(p.resolve(strict=True))
    if a.windows_python:
        path = windows_local_path(sp.check_output(['wslpath', '-w', path], text=True, timeout=5).strip())
    return path


def android(a, work, mode):
    for name in ('android_host.py', 'devices.py', 'journey.py'):
        shutil.copyfile(HERE / name, work / name)
    args = [str(a.windows_python or sys.executable), '-E', '-s', '-B', host_path(a, work / 'android_host.py'),
            host_path(a, a.sdk), a.image, mode]
    if mode == 'journey':
        args.append(a.sha256)
    expected = 'NATIVE_UI_COMPLETE' if mode == 'journey' else 'TWO_GUEST_BOOT_ONLY'
    # The worker owns cleanup. On Linux its internal deadline unwinds emulator process groups;
    # on Windows each process tree belongs to a kill-on-close job.
    res = sp.run(args, cwd=work, stdin=sp.DEVNULL, stdout=sp.PIPE, text=True,
                 timeout=1450 if mode == 'journey' else 590)
    print(res.stdout, end='')
    if res.returncode or expected not in res.stdout.splitlines():
        raise Fail(mode + ' did not finish')


@contextmanager
def guest_dir(parent):
    # Windows can retain image-file handles briefly as a terminated job drains.
    root = Path(tempfile.mkdtemp(dir=parent, prefix='native-guests-')).resolve()
    try:
        yield root
    finally:
        for attempt in range(21):
            try:
                shutil.rmtree(root)
                break
            except PermissionError:
                if attempt == 20:
                    raise Fail('guest files still locked; inspect private run ' + root.name)
                time.sleep(.5)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    checks = p.add_mutually_exclusive_group()
    checks.add_argument('--relay-check', action='store_true')
    checks.add_argument('--boot-check', action='store_true')
    p.add_argument('--backend', type=Path, default=FRONTEND.parent / 'Backend')
    p.add_argument('--backend-ref', default='HEAD', help='commit or tree in the backend checkout')
    p.add_argument('--m2', type=Path, help='copy an offline Maven dependency repository; otherwise use Central')
    p.add_argument('--apk', type=Path)
    p.add_argument('--sha256', help='digest from the candidate APK builder')
    p.add_argument('--sdk', type=Path)
    p.add_argument('--windows-python', type=Path, help='WSL path to Windows Python 3.11+ for a Windows SDK')
    p.add_argument('--guest-scratch', type=Path, help='existing private parent; local NTFS required on Windows')
    p.add_argument('--image', default=STOCK)
    a = p.parse_args()
    os.umask(0o077)
    if a.relay_check:
        if any((a.apk, a.sha256, a.sdk, a.windows_python, a.guest_scratch)):
            p.error('--relay-check takes no Android inputs')
        with relay(a):
            pass
        print('Relay fixture only; app NOT RUN')
        return
    if not a.sdk or (a.windows_python and not a.guest_scratch):
        p.error('need --sdk; Windows also requires --guest-scratch on a local drive')
    if a.windows_python:
        host_path(a, a.guest_scratch)
    if a.boot_check and (a.apk or a.sha256):
        p.error('--boot-check takes no APK')
    if not a.boot_check and not (a.apk and a.sha256):
        p.error('need --apk and --sha256 from the candidate build')
    with guest_dir(a.guest_scratch) as work:
        if a.boot_check:
            android(a, work, 'boot')
            print('Boot only; app NOT RUN')
            return
        artifact(a.apk.absolute(), a.sha256)
        shutil.copyfile(a.apk, work / 'candidate.apk')
        artifact(work / 'candidate.apk', a.sha256)
        with relay(a) as lease:
            (work / 'relay.json').write_text(json.dumps(lease), encoding='ascii')
            android(a, work, 'journey')
    print('PASS native protected inbox')


if __name__ == '__main__':
    try:
        main()
    except Fail as e:
        sys.exit('BLOCK/FAIL: ' + str(e))
    except (OSError, ValueError, sp.SubprocessError, zipfile.BadZipFile, ET.ParseError, tarfile.TarError) as e:
        sys.exit('BLOCK/FAIL: runner: ' + type(e).__name__)
