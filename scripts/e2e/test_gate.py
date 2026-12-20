"""Tests of result accounting only, not substitutes for run.py's HTTP journey."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from run import HERE, PASS, require_pass, observations


class GateTest(unittest.TestCase):
    def test_unexpected_client_data_is_not_printable_evidence(self):
        with TemporaryDirectory(dir=HERE, prefix='.run-') as tmp:
            report = Path(tmp) / 'verdict.json'
            for data in ({'debug': 'private'}, {'first_post': 'private'}):
                report.write_text(json.dumps(data))
                with self.assertRaisesRegex(ValueError, '^invalid app observations$'):
                    observations(report)

    def test_zero_exit_alone_is_not_evidence(self):
        method = 'twoLibraryClientsExchangeEncryptedMessagesOverHttp'
        with TemporaryDirectory(dir=HERE, prefix='.run-') as tmp:
            report = Path(tmp) / 'report.xml'

            def write(skipped, name):
                report.write_text(f'<testsuite tests="1" failures="0" errors="0" skipped="{skipped}">'
                                  f'<testcase classname="com.digital5.ProtocolInteropTest" name="{name}"/></testsuite>')

            for verdict, status, skipped, name in [('', 0, 0, method), (PASS, 1, 0, method),
                                                   (PASS, 0, 1, method), (PASS, 0, 0, 'otherMethod')]:
                with self.subTest(verdict=verdict, status=status, skipped=skipped, name=name):
                    write(skipped, name)
                    with self.assertRaises(ValueError):
                        require_pass(verdict, status, report, method)
            write(0, method)
            require_pass(PASS, 0, report, method)


if __name__ == '__main__':
    unittest.main()
