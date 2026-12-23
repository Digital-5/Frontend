"""Run the Messenger retry journey on the Backend's disposable H2 relay."""
import argparse
import os
import re
from pathlib import Path
import runpy
import shutil
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
FRONTEND = HERE.parents[1]
SUITE = 'com.digital5.ProtocolInteropTest'


def require_pass(stage, method):
    verdict = stage / 'verdict'
    if not verdict.is_file() or verdict.read_text() != 'PASS':
        raise SystemExit('FAIL: missing client PASS')
    suite = ET.parse(stage / f'target/surefire-reports/TEST-{SUITE}.xml').getroot()
    cases = suite.findall('testcase')
    if ([suite.get(k) for k in ('tests', 'failures', 'errors', 'skipped')] != ['1', '0', '0', '0']
            or len(cases) != 1 or cases[0].get('classname') != SUITE or cases[0].get('name') != method
            or any(cases[0].find(tag) is not None for tag in ('error', 'failure', 'skipped'))):
        raise SystemExit('FAIL: expected one passing, unskipped relay test')


def run(args):
    backend = args.backend.resolve()
    mvn = shutil.which('mvn')
    if not mvn:
        raise SystemExit('FAIL: Maven 3.9 is required on PATH')
    qa = runpy.run_path(str(backend / 'scripts/run-delivery-smoke.py'))
    with TemporaryDirectory(dir=HERE, prefix='.run-') as tmp:
        stage = Path(tmp)
        qa['stage_sources'](backend, stage)
        # Resolve the invitation helper from the same staged Backend as ProtocolInteropTest.
        for name in ('journey.mjs', 'device.mjs', 'host.mjs'):
            shutil.copyfile(HERE / name, stage / 'scripts' / name)
        (stage / 'scripts/test-protocol-http.mjs').write_text("import './journey.mjs';\n", encoding='utf-8')
        settings = stage / 'settings.xml'
        settings.write_text('<settings><mirrors><mirror><id>' + escape(args.maven_mirror_id) + '</id>'
                            '<mirrorOf>*</mirrorOf><url>https://repo.maven.apache.org/maven2</url>'
                            '</mirror></mirrors></settings>' if args.maven_mirror_id else '<settings/>')
        frontend = args.frontend.resolve(strict=True)
        env = {k: os.environ[k] for k in ('PATH', 'JAVA_HOME', 'SystemRoot', 'ComSpec', 'PATHEXT') if k in os.environ}
        env.update(HOME=tmp, USERPROFILE=tmp, TMPDIR=tmp, TMP=tmp, TEMP=tmp, MAVEN_SKIP_RC='1', APP_FRONTEND=str(frontend),
                   SIGNAL_LIB_DIR=str((frontend / 'node_modules/signal-protocol-react-lib').resolve(strict=True)),
                   JAVA_TOOL_OPTIONS=f'-Duser.home="{tmp}" -Djava.io.tmpdir="{tmp}"')
        # Maven writes only to the fresh local repo; the primed test cache is a read-only tail.
        method = qa['METHOD']
        proc = subprocess.run([mvn, '-B', '-o', '-ntp', '-s', settings, '-gs', settings,
                               f'-Dmaven.repo.local={stage}/m2', f'-Dmaven.repo.local.tail={args.maven_repo.resolve(strict=True)}',
                               '-Dsurefire.exitTimeout=90', f'-Dtest=ProtocolInteropTest#{method}', 'test'],
                              cwd=stage, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, timeout=300)
        if proc.returncode:
            verdict = stage / 'verdict'
            if verdict.exists() and re.fullmatch(r'FAIL journey line (\d+|unknown)', label := verdict.read_text()):
                raise SystemExit(label)
            raise SystemExit('FAIL: Maven or relay startup (check prerequisites)')
        require_pass(stage, method)
    print('PASS: cold Messenger retry, one recipient copy, encrypted phone move and cold restore (1 relay test, 0 skipped)')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend', type=Path, default=FRONTEND.parent / 'Backend')
    parser.add_argument('--frontend', type=Path, default=FRONTEND)
    parser.add_argument('--maven-repo', type=Path, required=True, help='primed offline test cache')
    parser.add_argument('--maven-mirror-id', help='only for a mirror-tagged cache')
    run(parser.parse_args())
