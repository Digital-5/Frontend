"""Safety and UI selector contracts; no emulator or service required."""
import unittest
from unittest.mock import Mock, patch
from xml.etree import ElementTree as ET

from journey import bubble, denial, denied_node, message_node, one, watch_denied, APP, Fail, UI
from run import Guest, private_entry, transports, owned_command, reverse_matches


def chat(*descriptions):
    root = ET.Element('hierarchy')
    for desc in descriptions:
        ET.SubElement(root, 'node', {'package': APP, 'content-desc': desc, 'bounds': '[0,0][10,10]'})
    return root


class Guards(unittest.TestCase):
    def test_only_the_designated_pair_on_a_private_server(self):
        pair = ['emulator-5624', 'emulator-5626']
        rows = ['List of devices attached', *(f'{s} device product:sdk transport_id:{i}' for i,s in enumerate(pair, 1))]
        self.assertEqual(transports('\n'.join(rows), pair), ['1', '2'])
        for bad in (rows[:-1], rows + ['usb device transport_id:3'],
                    [*rows[:-1], rows[-1].replace(pair[1], pair[0])],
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

    @patch('run.getpass.getpass')
    @patch('run.sys')
    def test_private_entry_requires_a_terminal_and_explicit_confirmation(self, system, prompt):
        system.stdin.isatty.return_value = False
        with self.assertRaises(Fail): private_entry('Bob')
        prompt.assert_not_called()
        system.stdin.isatty.return_value = system.stderr.isatty.return_value = True
        prompt.side_effect = ['cancel', EOFError(), 'READY']
        with self.assertRaisesRegex(Fail, '^private entry not confirmed$'): private_entry('Bob')
        with self.assertRaises(Fail): private_entry('Alice')
        private_entry('Alice')

    @patch('run.adb')
    def test_signup_hierarchy_is_streamed_and_a_partial_dump_cannot_reuse_it(self, adb):
        adb.side_effect = ['<hierarchy><node/></hierarchy>\r\nUI hierarchy dumped to: /dev/tty',
                           '<hierarchy><node/>', '<hierarchy></hierarchy>unexpected output']
        ui = UI(Guest(['adb'], '1', 'fixture'), 'Bob')
        self.assertEqual(len(ui.tree()), 1)
        for _ in range(2):
            with self.assertRaisesRegex(Fail, '^Bob: invalid hierarchy$'): ui.tree()
        for call in adb.call_args_list:
            self.assertEqual(call.args[0][-2:], ['-tt', owned_command('fixture', ['uiautomator', 'dump', '/dev/tty'])])

    def test_failed_is_not_permission_denied(self):
        self.assertTrue(denial('note, 12:30, failed, Ask this contact to allow delivery: open their profile.', 'note'))
        self.assertFalse(denial('note, 12:30, failed', 'note'))
        self.assertFalse(denial('note, 12:30, delivery uncertain', 'note'))
        self.assertFalse(denial('other, 12:30, failed, Ask this contact to allow delivery', 'note'))

    def test_recipient_not_send_echo(self):
        self.assertTrue(bubble('note', 'received')('note, 03:14'))
        for s in ['note', 'note, 03:14, Sent to server', 'note late, 03:14']:
            self.assertFalse(bubble('note','received')(s))

    def test_sent_copy_cannot_hide_the_original_denial(self):
        root = chat('note, 12:30, failed, Ask this contact to allow delivery', 'note, 12:31, Sent to server')
        with self.assertRaises(Fail): denied_node(root, 'note')
        with self.assertRaises(Fail): message_node(root, 'note', 'sent')

    @patch('journey.time.sleep')
    def test_denial_and_absence_must_persist_until_retry(self, _sleep):
        a, b = Mock(), Mock()
        denied = chat('note, 12:30, failed, Ask this contact to allow delivery')
        empty = chat('View profile for alice', 'No messages yet')
        a.tree.return_value, b.tree.return_value = denied, empty
        self.assertIs(watch_denied(a, b, 'alice', 'note', seconds=0), denied[0])
        for sender, recipient in ((chat('note, 12:30, sending'), empty),
                                  (denied, chat('View profile for alice', 'No messages yet', 'note, 12:30'))):
            a.tree.side_effect = [denied, sender, denied]
            b.tree.side_effect = [empty, recipient, empty]
            with self.assertRaises(Fail): watch_denied(a, b, 'alice', 'note', seconds=0)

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
