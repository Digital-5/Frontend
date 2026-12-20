"""Safety and UI selector contracts; no emulator or service required."""
import unittest
from xml.etree import ElementTree as ET

from journey import bubble, denial, one, APP, Fail
from run import transports, owned_command, reverse_matches


class Guards(unittest.TestCase):
    def test_only_the_designated_pair_on_a_private_server(self):
        pair = ['emulator-5624', 'emulator-5626']
        rows = ['List of devices attached', *(f'{s} device product:sdk transport_id:{i}' for i,s in enumerate(pair, 1))]
        self.assertEqual(transports('\n'.join(rows), pair), ['1', '2'])
        for bad in (rows[:-1], rows + ['usb device transport_id:3'], rows + rows[-1:],
                    [*rows[:-1], rows[-1].replace('id:2','id:1')],
                    [*rows[:-1], rows[-1].replace(' device ', ' offline ')]):
            with self.assertRaises(Fail): transports('\n'.join(bad), pair)
        for bad in ([pair[0]] * 2, ['usb', pair[1]]):
            with self.assertRaises(Fail): transports('\n'.join(rows), bad)

    def test_boot_identity_is_checked_in_the_same_shell_as_the_action(self):
        import subprocess
        from tempfile import TemporaryDirectory
        from pathlib import Path
        name = 'd5Alice' + 'a' * 32
        with TemporaryDirectory() as t:
            dest = Path(t)/'acted'
            command = owned_command(name, ['touch', str(dest)])
            for actual in ('Pixel', '', name):
                rc = subprocess.run(['sh','-c', f'getprop() {{ echo "{actual}"; }}; ' + command]).returncode
                self.assertEqual(rc == 0, actual == name)
                self.assertEqual(dest.exists(), actual == name)

    def test_reverse_is_the_lease_not_just_any_local_service(self):
        self.assertTrue(reverse_matches('emulator-5624 tcp:18880 tcp:40000', 40000))
        for bad in ('', 'usb tcp:18880 tcp:40001', 'usb tcp:40000 tcp:18880'):
            self.assertFalse(reverse_matches(bad, 40000))

    def test_failed_is_not_permission_denied(self):
        self.assertTrue(denial('note, 12:30, failed, Ask this contact to allow delivery: open their profile.', 'note'))
        self.assertFalse(denial('note, 12:30, failed', 'note'))
        self.assertFalse(denial('note, 12:30, delivery uncertain', 'note'))
        self.assertFalse(denial('other, 12:30, failed, Ask this contact to allow delivery', 'note'))

    def test_recipient_not_send_echo(self):
        self.assertTrue(bubble('note', 'received')('note, 03:14'))
        for s in ['note', 'note, 03:14, Sent to server', 'note late, 03:14']:
            self.assertFalse(bubble('note','received')(s))

    def test_ambiguous_or_wrong_package_is_not_actionable(self):
        root=ET.fromstring('<hierarchy/>')
        for pkg in ['com.android.settings',APP,APP]:
            ET.SubElement(root,'node',{'package':pkg,'text':'Accept','bounds':'[0,0][10,10]'})
        with self.assertRaises(Fail): one(root, lambda n:n.get('text')=='Accept')
        root.remove(root[-1]); root.remove(root[-1])
        self.assertIsNone(one(root,lambda n:n.get('text')=='Accept'))

    def test_repeated_label_inside_one_button_is_one_action(self):
        from journey import action
        root=ET.fromstring('<hierarchy/>')
        attrs={'package':APP,'text':'Create account','bounds':'[10,10][110,50]','enabled':'true'}
        button=ET.SubElement(root,'node',dict(attrs,clickable='true'))
        ET.SubElement(button,'node',dict(attrs,clickable='false'))
        self.assertIs(action(root,'Create account'), button)
        ET.SubElement(root,'node',dict(attrs,clickable='true'))
        with self.assertRaises(Fail): action(root,'Create account')

    def test_combined_not_sent_hint_is_specific(self):
        self.assertTrue(denial('note, 12:30, not sent, Ask this contact to allow delivery: open their profile.', 'note'))
        self.assertFalse(denial('note, 12:30, not sent, retry later', 'note'))
