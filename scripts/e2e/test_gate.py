"""A successful client or Maven exit alone must not make a skip green."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from run import HERE, SUITE, require_pass


class GateTest(unittest.TestCase):
    def test_skipped_interop_is_not_a_pass(self):
        with TemporaryDirectory(dir=HERE, prefix='.run-') as tmp:
            stage = Path(tmp)
            (stage / 'verdict').write_text('PASS')
            reports = stage / 'target/surefire-reports'
            reports.mkdir(parents=True)
            for count, tag in [('1', ''), ('0', '<skipped/>')]:
                with self.subTest(count=count, tag=tag):
                    (reports / f'TEST-{SUITE}.xml').write_text(
                        f'<testsuite tests="1" failures="0" errors="0" skipped="{count}">'
                        f'<testcase classname="{SUITE}" name="interop">{tag}</testcase></testsuite>')
                    with self.assertRaisesRegex(SystemExit, 'unskipped'):
                        require_pass(stage, 'interop')
