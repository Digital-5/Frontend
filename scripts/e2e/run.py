"""Run two headless Messenger clients against the Backend's disposable loopback relay."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import tempfile
from xml.etree import ElementTree as ET

from frozen import export, git

HERE = Path(__file__).resolve().parent
FRONTEND = HERE.parents[1]
PASS = 'PASS app-e2e'
METHOD = 'twoLibraryClientsExchangeEncryptedMessagesOverHttp'
FIXTURE = ('journey.mjs', 'device.mjs', 'host.mjs')


class GateError(ValueError):
    """Only fixed or allowlisted messages may reach the console."""


def check(condition, reason):
    if not condition:
        raise GateError(reason)


def file_hash(path):
    return sha256(path.read_bytes()).hexdigest()


def tree(root, files):
    entries = sorted([p.relative_to(root).as_posix(), file_hash(p)] for p in files)
    check(entries, 'empty input tree')
    return sha256(json.dumps(entries, separators=(',', ':')).encode()).hexdigest()


def require_pass(verdict, code, report, method):
    if re.fullmatch(r'FAIL (setup|register|grant|response-loss|decrypt-ack|cold-retry|continued-decryption|revoke|drain)( line=\d+)?( HTTP=\d{1,3})?', verdict):
        raise GateError(verdict)
    check(code == 0 and verdict == PASS, 'build, startup, or missing app verdict')
    suite = ET.parse(report).getroot()
    cases = suite.findall('testcase')
    counts = {k: int(suite.attrib[k]) for k in ('tests', 'failures', 'errors', 'skipped')}
    check(counts == dict(tests=1, failures=0, errors=0, skipped=0) and len(cases) == 1 and cases[0].get('name') == method
          and cases[0].get('classname') == 'com.digital5.ProtocolInteropTest' and
          all(cases[0].find(tag) is None for tag in ('failure', 'error', 'skipped')), 'method missing, skipped or failed')
    return counts


def observations(report):
    # Never pass through arbitrary client strings, numeric IDs or newly added fields.
    data = json.loads(report.read_bytes())
    expected = dict(first_post=201, first_ack=204, replay=201, same_envelope_id=True, same_request=True,
                    recipient_page_sizes=[1, 0, 0, 1, 0], recipient_bubbles_after_retry=1,
                    continued_post_type='RATCHET', denied_post=403, drain_ack=204)
    if isinstance(data, dict) and data.get('replay') == 200:
        expected['replay'] = 200
    check(json.dumps(data, sort_keys=True) == json.dumps(expected, sort_keys=True), 'invalid app observations')
    return expected


def modules(staged, installed):
    # npm's install lock can omit platform-specific optional packages.
    lock = json.loads((staged / 'package-lock.json').read_bytes())['packages']
    inventory = installed / '.package-lock.json'
    actual = json.loads(inventory.read_bytes())['packages']
    required = {k for k, v in lock.items() if k and not v.get('optional')}
    check(required <= actual.keys() <= lock.keys() and all(
        actual[k].get(field) == lock[k].get(field) for k in actual
        for field in ('version', 'resolved', 'integrity', 'link')), 'npm install does not match selected lock')
    (staged / 'node_modules').symlink_to(installed, target_is_directory=True)
    return file_hash(inventory)


def version(command, pattern, env, stage):
    text = sp.check_output(command, cwd=stage, env=env, stderr=sp.STDOUT, timeout=15, text=True)
    match = re.search(pattern, text, re.MULTILINE)
    if not match:
        raise GateError('unsupported tool version')
    return match[1]


def run(args):
    frontend = args.frontend.resolve(strict=True)
    backend = (args.backend or frontend.parent / 'Backend').resolve(strict=True)
    library = (args.library or frontend.parent / 'SignalProtocolReactLib').resolve(strict=True)
    ft = args.frontend_tree or git(frontend, 'rev-parse', 'HEAD^{tree}').decode().strip()
    bt = args.backend_tree or git(backend, 'rev-parse', 'HEAD^{tree}').decode().strip()
    lc = args.library_commit or git(library, 'rev-parse', 'HEAD^{commit}').decode().strip()
    node, mvn = shutil.which('node'), shutil.which('mvn')
    if not node or not mvn:
        raise GateError('need Node and Maven on PATH')
    check(args.maven_repo and args.maven_repo.is_dir(), 'supply a primed test-only --maven-repo')
    start = datetime.now(timezone.utc).isoformat()
    with tempfile.TemporaryDirectory(prefix='.run-', dir=HERE) as scratch:
        stage = Path(scratch)
        client, relay, lib = stage / 'frontend', stage / 'relay-src', stage / 'library-src'
        front_files = export(frontend, ft, 'frontend', client)
        back_files = export(backend, bt, 'backend', relay)
        qa_files = export(backend, bt, 'qa', relay)
        lib_files = export(library, lc, 'library', lib)
        fe_install = modules(client, (args.frontend_modules or frontend / 'node_modules').resolve(strict=True))
        lib_install = modules(lib, (library / 'node_modules').resolve(strict=True))
        check(file_hash(library / 'package.json') == file_hash(lib / 'package.json'), 'runtime library metadata mismatch')

        # Load the QA staging helper *from the same backend tree*, never a neighboring QA lane.
        qa_file = relay / 'scripts/run-delivery-smoke.py'
        spec = importlib.util.spec_from_file_location('qa_stage', qa_file)
        if spec is None or spec.loader is None:
            raise GateError('missing QA staging helper')
        qa = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(qa)
        check(qa.METHOD == METHOD, 'unexpected QA method')
        qa.stage_sources(relay, stage)
        back_hash = tree(stage, [stage / p.relative_to(relay) for p in back_files])
        check(back_hash == tree(relay, back_files), 'relay staging mismatch')
        scripts = stage / 'scripts'
        for name in FIXTURE:
            shutil.copyfile(HERE / name, scripts / name)
        # Keep QA's random-port JUnit harness, replace only its temporary Node entry.
        (scripts / 'test-protocol-http.mjs').write_text("import { main } from './journey.mjs'; await main();\n")
        home, tmp = stage / 'home', stage / 'tmp'
        home.mkdir()
        tmp.mkdir()
        env = dict(HOME=str(home), USER='fixture', LOGNAME='fixture', LANG='C', PATH=os.environ['PATH'],
                   TMPDIR=str(tmp), MAVEN_SKIP_RC='1', JAVA_TOOL_OPTIONS=f'-Duser.home="{home}" -Djava.io.tmpdir="{tmp}"',
                   SIGNAL_LIB_DIR=str(library), APP_VERDICT=str(stage / 'verdict'))
        java = 'java'
        if os.environ.get('JAVA_HOME'):
            env['JAVA_HOME'] = os.environ['JAVA_HOME']
            java = Path(env['JAVA_HOME']) / 'bin/java'
        versions = dict(java=version([java, '-version'], r'^\w+ version "(21(?:[.0-9+_-]+)?)"', env, stage),
                        node=version([node, '--version'], r'^v([0-9]+\.[0-9]+\.[0-9]+)$', env, stage),
                        maven=version([mvn, '-B', '-v'], r'^Apache Maven ([0-9]+\.[0-9]+\.[0-9]+)\b', env, stage),
                        python=sys.version.split()[0])
        # Check the built JS actually resolved by each worker, not just the source pin.
        sp.run([node, lib / 'node_modules/typescript/bin/tsc', '-p', lib], cwd=lib, env=env,
               stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL, check=True, timeout=90)
        dist_id = tree(library, (library / 'dist').rglob('*.js'))
        check(dist_id == tree(lib, (lib / 'dist').rglob('*.js')), 'runtime library differs from rebuild')

        # Maven is offline but may write metadata. Never use a host repo or settings implicitly.
        check(not any(p.is_symlink() for p in args.maven_repo.rglob('*')), 'test Maven cache contains symlinks')
        shutil.copytree(args.maven_repo, stage / 'm2')
        settings = stage / 'settings.xml'
        settings.write_text('<settings/>')
        if args.maven_mirror_id:
            check(re.fullmatch(r'[A-Za-z0-9_.-]{1,100}', args.maven_mirror_id), 'invalid test cache mirror ID')
            settings.write_text(f'<settings><mirrors><mirror><id>{args.maven_mirror_id}</id><mirrorOf>*</mirrorOf>'
                                '<url>https://repo.maven.apache.org/maven2</url></mirror></mirrors></settings>')
        inputs = dict(frontend=dict(tree=ft, devices=2, file_count=len(front_files), staged_sha256=tree(client, front_files),
                                    lock_sha256=file_hash(client / 'package-lock.json'), install_lock_sha256=fe_install),
                      backend=dict(tree=bt, file_count=len(back_files), staged_sha256=back_hash),
                      library=dict(commit=lc, staged_sha256=tree(lib, lib_files), rebuilt_dist_js_sha256=dist_id,
                                   lock_sha256=file_hash(lib / 'package-lock.json'), install_lock_sha256=lib_install),
                      qa=dict(sources_sha256=tree(relay, qa_files), harness=file_hash(stage / qa.HARNESS),
                              properties=file_hash(stage / 'src/test/resources/application.properties'), settings=file_hash(settings)),
                      fixture={n: file_hash(HERE / n) for n in ['run.py', 'frozen.py', *FIXTURE]})
        result = sp.run([mvn, '-B', '-o', '-ntp', '-s', settings, '-gs', settings,
                         # Spring's graceful shutdown can consume Surefire's default 30s exit budget.
                         '-Dsurefire.exitTimeout=90', f'-Dmaven.repo.local={stage}/m2',
                         f'-Dtest=ProtocolInteropTest#{qa.METHOD}', 'test'],
                        cwd=stage, env=env, stdout=sp.DEVNULL, stderr=sp.DEVNULL, stdin=sp.DEVNULL, timeout=300)
        verdict = stage / 'verdict'
        counts = require_pass(verdict.read_text('ascii') if verdict.is_file() else '', result.returncode,
                              stage / 'target/surefire-reports/TEST-com.digital5.ProtocolInteropTest.xml', qa.METHOD)
        return dict(verdict=PASS, started_utc=start, finished_utc=datetime.now(timezone.utc).isoformat(),
                    method='com.digital5.ProtocolInteropTest#' + qa.METHOD, surefire=counts, maven_exit=result.returncode,
                    observations=observations(stage / 'verdict.json'), versions=versions, inputs=inputs)


class Parser(argparse.ArgumentParser):
    def error(self, message):  # argparse normally echoes invalid input verbatim
        self.exit(2, 'Invalid E2E arguments; use --help.\n')


if __name__ == '__main__':
    parser = Parser(description=__doc__)
    parser.add_argument('--frontend', type=Path, default=FRONTEND)
    parser.add_argument('--backend', type=Path, help='default: sibling Backend')
    parser.add_argument('--library', type=Path, help='default: sibling SignalProtocolReactLib')
    parser.add_argument('--frontend-tree', help='full Git tree ID (default: frontend HEAD tree)')
    parser.add_argument('--backend-tree', help='full Git tree ID (default: backend HEAD tree)')
    parser.add_argument('--library-commit', help='full Git commit ID (default: library HEAD)')
    parser.add_argument('--frontend-modules', type=Path, help='alternative matching frontend node_modules')
    parser.add_argument('--maven-repo', type=Path, default=os.getenv('E2E_MAVEN_REPO'), help='test-only offline dependency cache')
    parser.add_argument('--maven-mirror-id', help='repository ID for a mirror-tagged test cache')
    try:
        print(json.dumps(run(parser.parse_args()), indent=2))
    except GateError as e:
        raise SystemExit(f'App E2E failed: {e}')
    except KeyboardInterrupt:
        raise SystemExit('App E2E interrupted') from None
    except Exception:
        # Tool output, assertion operands and exception text can contain paths or secrets.
        raise SystemExit('App E2E failed: setup, build or report (check inputs and prerequisites)') from None
